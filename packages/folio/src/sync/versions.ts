import type { Block } from "../model/types";
import { type CanonicalBlock, hashBlock } from "../versions/canonical";
import {
	type ManifestEntry,
	type ManifestNode,
	type ManifestRef,
	MemoryNodeStore,
} from "../versions/manifest";
import type {
	VersionBackend,
	VersionCreateInfo,
	VersionInfo,
	VersionPatch,
	VersionSnapshot,
} from "../versions/store/versionStore";
import type { HttpSyncOptions } from "./http";
import { HttpError, requestJson } from "./request";

/** A version as the server sends it: the commit cursor instead of frontier bytes. */
type VersionRecord = Omit<VersionInfo, "frontier"> & { cursor: string };

const BLOCKS_PER_REQUEST = 2000;
const encoder = new TextEncoder();

function toInfo({ cursor, ...rest }: VersionRecord): VersionInfo {
	return { ...rest, frontier: encoder.encode(cursor) };
}

/**
 * Versions kept by the server core. Saving first pushes pending edits, so a
 * version holds what the server has; the server also saves automatic
 * versions as pushes arrive and prunes them.
 */
export class RemoteVersionStore implements VersionBackend {
	private readonly hashes = new WeakMap<Block, string>();

	constructor(
		private readonly options: Pick<
			HttpSyncOptions,
			"url" | "docId" | "headers" | "fetch"
		>,
		/** Push pending edits; set by the sync session while it is connected. */
		public flush: () => Promise<void> = async () => {},
	) {}

	private call<T>(
		method: "GET" | "POST" | "PATCH" | "DELETE",
		path: string,
		body?: unknown,
	): Promise<T> {
		const fetcher =
			this.options.fetch ?? ((...args) => globalThis.fetch(...args));
		return requestJson<T>(
			this.options,
			fetcher,
			method,
			`versions${path}`,
			body,
		);
	}

	async list(
		_docId: string,
		options: { before?: string; limit?: number } = {},
	): Promise<VersionInfo[]> {
		const query = new URLSearchParams();
		if (options.before) query.set("before", options.before);
		if (options.limit) query.set("limit", String(options.limit));
		const search = query.size ? `?${query}` : "";
		const { versions } = await this.call<{ versions: VersionRecord[] }>(
			"GET",
			search,
		);
		return versions.map(toInfo);
	}

	async get(versionId: string): Promise<VersionInfo | undefined> {
		try {
			return toInfo(
				await this.call<VersionRecord>(
					"GET",
					`/${encodeURIComponent(versionId)}`,
				),
			);
		} catch (error) {
			if (error instanceof HttpError && error.status === 404) return undefined;
			throw error;
		}
	}

	async create(
		_docId: string,
		info: VersionCreateInfo,
		_snapshot: VersionSnapshot,
	): Promise<VersionInfo> {
		await this.flush();
		const body: Record<string, string> = {};
		if (info.name) body.name = info.name;
		if (info.note) body.note = info.note;
		if (info.kind === "auto") body.trigger = info.trigger ?? "idle";
		return toInfo(await this.call<VersionRecord>("POST", "", body));
	}

	async update(
		versionId: string,
		patch: VersionPatch,
	): Promise<VersionInfo | undefined> {
		try {
			return toInfo(
				await this.call<VersionRecord>(
					"PATCH",
					`/${encodeURIComponent(versionId)}`,
					patch,
				),
			);
		} catch (error) {
			if (error instanceof HttpError && error.status === 404) return undefined;
			throw error;
		}
	}

	async remove(versionId: string): Promise<void> {
		await this.call("DELETE", `/${encodeURIComponent(versionId)}`);
	}

	/** The server prunes automatic versions itself. */
	async prune(): Promise<string[]> {
		return [];
	}

	async collectGarbage(): Promise<void> {}

	async loadManifests(
		versionIds: readonly string[],
	): Promise<{ roots: ManifestRef[]; store: MemoryNodeStore }> {
		const { roots, nodes } = await this.call<{
			roots: ManifestRef[];
			nodes: Record<string, ManifestNode>;
		}>("POST", "/manifests", { ids: versionIds });
		const store = new MemoryNodeStore();
		for (const [hash, node] of Object.entries(nodes)) store.put(hash, node);
		return { roots, store };
	}

	async blocks(
		hashes: readonly string[],
	): Promise<Map<string, CanonicalBlock>> {
		const unique = Array.from(new Set(hashes));
		const result = new Map<string, CanonicalBlock>();
		for (let i = 0; i < unique.length; i += BLOCKS_PER_REQUEST) {
			const { blocks } = await this.call<{
				blocks: Record<string, CanonicalBlock>;
			}>("POST", "/blocks", {
				hashes: unique.slice(i, i + BLOCKS_PER_REQUEST),
			});
			for (const [hash, block] of Object.entries(blocks))
				result.set(hash, block);
		}
		return result;
	}

	async entries(blocks: readonly Block[]): Promise<ManifestEntry[]> {
		return Promise.all(
			blocks.map(async (block) => {
				let hash = this.hashes.get(block);
				if (!hash) {
					hash = await hashBlock(block);
					this.hashes.set(block, hash);
				}
				return { id: block.id, hash };
			}),
		);
	}
}
