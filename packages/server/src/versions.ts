import {
	type AutoVersionTrigger,
	type Block,
	type KVStore,
	type ManifestEntry,
	type ManifestNode,
	type ManifestRef,
	StoredVersionStore,
	type VersionInfo,
	type VersionPatch,
} from "@yumg/yueditor/versions";
import { badRequest } from "./errors.js";

/** A version as JSON: `frontier` (the commit cursor it was taken at) is a string. */
export type VersionRecord = Omit<VersionInfo, "frontier"> & { cursor: string };

export interface VersionsOptions {
	/**
	 * Key-value storage for one document's versions. Return the same store
	 * for the same document; documents must not share a store (block and
	 * manifest reads are not checked against the document otherwise).
	 */
	kv(docId: string): KVStore | Promise<KVStore>;
	/** Delete a document's versions; called when the document is deleted. */
	remove?(docId: string): Promise<void>;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function toRecord(info: VersionInfo): VersionRecord {
	const { frontier, ...rest } = info;
	return { ...rest, cursor: decoder.decode(frontier) };
}

const MAX_TEXT = 500;

function text(value: unknown, what: string): string | undefined {
	if (value === undefined) return undefined;
	if (typeof value !== "string" || value.length > MAX_TEXT) {
		badRequest(`${what} must be a string of at most ${MAX_TEXT} characters`);
	}
	return value;
}

export function parsePatch(body: unknown): VersionPatch {
	if (typeof body !== "object" || body === null)
		badRequest("The body must be an object");
	const value = body as Record<string, unknown>;
	const patch: VersionPatch = {};
	const name = text(value.name, "name");
	const note = text(value.note, "note");
	if (name !== undefined) patch.name = name;
	if (note !== undefined) patch.note = note;
	if (value.pinned !== undefined) {
		if (typeof value.pinned !== "boolean")
			badRequest("pinned must be a boolean");
		patch.pinned = value.pinned;
	}
	return patch;
}

const CLIENT_TRIGGERS = new Set<AutoVersionTrigger>([
	"idle",
	"interval",
	"before-import",
	"before-restore",
	"before-bulk",
	"session-end",
]);

/**
 * `{ name?, note? }` saves a manual version; with `trigger` it is an
 * automatic one (a client's idle save or safe point), pruned like the rest.
 */
export function parseCreate(body: unknown): {
	name?: string;
	note?: string;
	trigger?: AutoVersionTrigger;
} {
	if (body === undefined || body === null) return {};
	if (typeof body !== "object") badRequest("The body must be an object");
	const value = body as Record<string, unknown>;
	const out: { name?: string; note?: string; trigger?: AutoVersionTrigger } =
		{};
	if (value.trigger !== undefined) {
		if (!CLIENT_TRIGGERS.has(value.trigger as AutoVersionTrigger)) {
			badRequest("Unknown trigger");
		}
		out.trigger = value.trigger as AutoVersionTrigger;
	}
	const name = text(value.name, "name");
	const note = text(value.note, "note");
	if (name !== undefined) out.name = name;
	if (note !== undefined) out.note = note;
	return out;
}

/** Per-document version stores over the host's key-value storage. */
export class VersionService {
	constructor(
		private readonly options: VersionsOptions,
		private readonly now: () => number,
	) {}

	private async store(
		docId: string,
		blocks: readonly Block[] = [],
	): Promise<StoredVersionStore> {
		const kv = await this.options.kv(docId);
		return new StoredVersionStore(kv, {
			capture: () => ({ blocks }),
			now: this.now,
		});
	}

	async list(
		docId: string,
		options: { before?: string; limit?: number },
	): Promise<VersionRecord[]> {
		const store = await this.store(docId);
		return (await store.list(docId, options)).map(toRecord);
	}

	async get(
		docId: string,
		versionId: string,
	): Promise<VersionRecord | undefined> {
		const store = await this.store(docId);
		const info = await store.get(versionId);
		return info && info.docId === docId ? toRecord(info) : undefined;
	}

	async latest(docId: string): Promise<VersionRecord | undefined> {
		return (await this.list(docId, { limit: 1 }))[0];
	}

	async create(
		docId: string,
		snapshot: { cursor: string; blocks: readonly Block[] },
		info: {
			kind: "manual" | "auto";
			name?: string;
			note?: string;
			trigger?: AutoVersionTrigger;
			contributors?: string[];
		},
	): Promise<VersionRecord> {
		const store = await this.store(docId, snapshot.blocks);
		const { contributors, ...createInfo } = info;
		const created = await store.create(docId, createInfo, {
			blocks: snapshot.blocks,
			frontier: encoder.encode(snapshot.cursor),
			contributors,
		});
		if (info.kind === "auto") await store.prune(docId);
		return toRecord(created);
	}

	async update(
		docId: string,
		versionId: string,
		patch: VersionPatch,
	): Promise<VersionRecord | undefined> {
		const store = await this.store(docId);
		const updated = await store.update(versionId, patch);
		return updated && updated.docId === docId ? toRecord(updated) : undefined;
	}

	async remove(docId: string, versionId: string): Promise<void> {
		const store = await this.store(docId);
		await store.remove(versionId);
	}

	/** Version roots and every manifest node reachable from them. */
	async manifests(
		docId: string,
		versionIds: readonly string[],
	): Promise<{ roots: ManifestRef[]; nodes: Record<string, ManifestNode> }> {
		const store = await this.store(docId);
		const { roots, store: nodeStore } = await store.loadManifests(versionIds);
		const nodes: Record<string, ManifestNode> = {};
		const stack = roots.map((root) => root.hash);
		while (stack.length) {
			const hash = stack.pop() as string;
			if (nodes[hash]) continue;
			const node = nodeStore.get(hash);
			if (!node) continue;
			nodes[hash] = node;
			if ("children" in node)
				for (const child of node.children) stack.push(child.hash);
		}
		return { roots, nodes };
	}

	async blocks(
		docId: string,
		hashes: readonly string[],
	): Promise<Record<string, unknown>> {
		const store = await this.store(docId);
		return Object.fromEntries(await store.blocks(hashes));
	}

	/** The blocks of a version, in order. */
	async content(docId: string, versionId: string): Promise<Block[]> {
		const store = await this.store(docId);
		const { roots, store: nodes } = await store.loadManifests([versionId]);
		const entries: ManifestEntry[] = [];
		const visit = (hash: string) => {
			const node = nodes.get(hash);
			if (!node) throw new Error(`Missing manifest node ${hash}`);
			if ("entries" in node) entries.push(...node.entries);
			else for (const child of node.children) visit(child.hash);
		};
		visit(roots[0].hash);
		const blocks = await store.blocks(entries.map((entry) => entry.hash));
		return entries.map((entry) => {
			const content = blocks.get(entry.hash);
			if (!content) throw new Error(`Missing block ${entry.hash}`);
			return { ...content, id: entry.id } as Block;
		});
	}

	async collectGarbage(docId: string): Promise<void> {
		const store = await this.store(docId);
		await store.prune(docId);
		await store.collectGarbage();
	}
}
