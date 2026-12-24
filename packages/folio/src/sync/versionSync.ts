import type { Block } from "../model/types";
import type { VersionEvent } from "../versions/integration/controller";
import { manifestEntries } from "../versions/manifest";
import type { KVStore } from "../versions/store/kv";
import {
	StoredVersionStore,
	type VersionInfo,
} from "../versions/store/versionStore";
import { BlockList } from "./blockList";
import { createHttpSync } from "./http";
import { kvIn, type SyncState, stateOf } from "./library";
import type { ServerOptions } from "./request";
import { type BlockCodec, createVaultCodec, type VaultKeys } from "./vault";

export interface VersionSyncOptions extends ServerOptions {
	keys: VaultKeys;
	/** What versions are kept in, as for the editor's `versions` option. */
	store: KVStore;
	/** May be the same as for the library. */
	state: SyncState;
	/**
	 * The document as it is now. Its pictures are most likely those of its
	 * versions too, and are not fetched again then.
	 */
	read?(docId: string): Promise<Block[] | null>;
	/** A version came, was changed or went: for `versions.changes` of the editor. */
	onChange?(docId: string, event: VersionEvent): void;
}

export interface VersionSync {
	/**
	 * Bring the versions of one document in step, both ways: after some were
	 * saved or removed here, and before they are looked at.
	 */
	sync(docId: string): Promise<void>;
	/** The document is gone for good, and its versions here are too: the server's follow. */
	erase(docId: string): Promise<void>;
	destroy(): void;
}

/** What is said about a version: this can change, its content never does. */
type About = Omit<VersionInfo, "id" | "docId" | "root" | "frontier">;

const aboutOf = ({ props }: Block) =>
	(props as unknown as { about: About }).about;

const blockOf = (id: string, about: About, more?: object) =>
	({
		id,
		type: "version",
		// As it comes back from the server: without what is not set.
		props: JSON.parse(JSON.stringify({ about, ...more })),
	}) as Block;

function light({
	id,
	docId: _,
	root: _r,
	frontier: _f,
	...about
}: VersionInfo) {
	return blockOf(id, about);
}

/** Field by field, the side that changed it. */
function together(mine: Block, base: Block | undefined, theirs: Block): Block {
	const my = aboutOf(mine);
	const old = base && aboutOf(base);
	const out: About = { ...aboutOf(theirs) };
	for (const field of ["name", "note", "pinned"] as const) {
		if (my[field] === old?.[field]) continue;
		if (my[field] === undefined) delete out[field];
		else Object.assign(out, { [field]: my[field] });
	}
	return blockOf(mine.id, out);
}

/**
 * Sync the versions of documents, sealed, one document at a time: those nobody
 * looks at are not fetched. On the server they are the document
 * `versions.<docId>`, a block for each version; what versions share, and share
 * with the document, is there once.
 */
export function createVersionSync(options: VersionSyncOptions): VersionSync {
	const { store, onChange = () => {} } = options;
	const state = stateOf(options.state, "versions");
	const versions = new StoredVersionStore(store, {
		capture: () => ({ blocks: [] }),
	});
	const running = new Map<string, Promise<void>>();
	let destroyed = false;

	/** One after another for each document. */
	const queue = (docId: string, run: () => Promise<void>) => {
		const before = running.get(docId)?.catch(() => {});
		const now = Promise.resolve(before).then(() => {
			if (!destroyed) return run();
		});
		running.set(docId, now);
		const done = () => {
			if (running.get(docId) === now) running.delete(docId);
		};
		now.then(done, done);
		return now;
	};

	const contentOf = async (id: string): Promise<Block[]> => {
		const { roots, store: nodes } = await versions.loadManifests([id]);
		const entries = [...manifestEntries(nodes, roots[0])];
		const contents = await versions.blocks(entries.map((e) => e.hash));
		return entries.map(({ id, hash }) => {
			const content = contents.get(hash);
			if (!content) throw new Error(`A block of version ${id} is missing`);
			return { ...content, id } as Block;
		});
	};

	async function exchange(docId: string, erase: boolean) {
		/** What came with versions that are new here. */
		const contents = new Map<string, Block[]>();
		const files = createVaultCodec({ ...options, files: new Map() });
		let near: Promise<Block | undefined> | null = null;
		const now = async () => {
			const blocks = await options.read?.(docId);
			return blocks ? blockOf("now", {} as About, { blocks }) : undefined;
		};
		const codec: BlockCodec = {
			async seal(block, doc) {
				const blocks = await contentOf(block.id);
				return files.seal(blockOf(block.id, aboutOf(block), { blocks }), doc);
			},
			async open(block, doc) {
				near ??= now();
				const opened = await files.open(block, doc, await near);
				const { blocks } = opened.props as unknown as { blocks: Block[] };
				contents.set(block.id, blocks);
				return blockOf(block.id, aboutOf(opened));
			},
		};

		let known = new Map(
			(erase ? [] : await versions.list(docId)).map((v) => [v.id, light(v)]),
		);
		const list = new BlockList([...known.values()]);
		const persist = async () => {
			if (erase) return;
			const next = new Map(list.state.blocks.map((b) => [b.id, b]));
			for (const [id, block] of next) {
				const old = known.get(id);
				if (old === block) continue;
				const about = aboutOf(block);
				if (old) {
					const { name = "", note = "", pinned = false } = about;
					const version = await versions.update(id, { name, note, pinned });
					if (version) onChange(docId, { type: "updated", version });
					continue;
				}
				const blocks = contents.get(id);
				if (!blocks) throw new Error(`The content of version ${id} is missing`);
				const frontier = new Uint8Array(0);
				await versions.add({ ...about, id, docId, root: "", frontier }, blocks);
				const version = await versions.get(id);
				if (version) onChange(docId, { type: "created", version });
			}
			let removed = false;
			for (const id of known.keys()) {
				if (next.has(id)) continue;
				await versions.remove(id);
				onChange(docId, { type: "removed", id });
				removed = true;
			}
			known = next;
			contents.clear();
			if (removed) await versions.collectGarbage();
		};

		const { url, headers, fetch } = options;
		const session = createHttpSync({
			url,
			headers,
			fetch,
			codec,
			docId: `versions.${docId}`,
			kv: kvIn(state, docId),
			keepBase: true,
			initial: "merge",
			pullInterval: 0,
			persist,
			resolve({ kind, server }, { mine, base }) {
				if (erase) return "mine";
				if (kind === "edit-delete") return "mine";
				if (kind === "delete-edit" || !mine || "deleted" in server)
					return "theirs";
				return together(mine, base, server.block);
			},
		}).connect(list);
		sessions.add(session);
		try {
			await session.flush();
			while (erase && list.state.blocks.length && !destroyed) {
				list.edit([]);
				await session.flush();
			}
		} finally {
			session.destroy();
			sessions.delete(session);
		}
		if (erase && !destroyed) await state.delete(docId);
	}

	const sessions = new Set<{ destroy(): void }>();
	return {
		sync: (docId) => queue(docId, () => exchange(docId, false)),
		erase: (docId) => queue(docId, () => exchange(docId, true)),
		destroy() {
			destroyed = true;
			for (const session of sessions) session.destroy();
		},
	};
}
