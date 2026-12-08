import type { Block, ViewMode } from "../model/types";
import {
	IndexedDBKV,
	type KVStore,
	type KVTransaction,
} from "../versions/store/kv";
import type { Settings } from "./store";

type Theme = "light" | "dark" | "auto";

export interface DocumentSaveHint {
	/** The snapshot immediately before the changes described by `positions`. */
	previous: Block[];
	/** Current positions of all changed or moved ids. Removed ids map to -1. */
	positions: ReadonlyMap<string, number>;
}

export interface Storage {
	loadDoc(): Promise<Block[] | null>;
	saveDoc(blocks: Block[], hint?: DocumentSaveHint): Promise<boolean>;
	loadSettings(): Partial<Settings>;
	saveSettings(settings: Settings): void;
	loadMode(): ViewMode | null;
	saveMode(mode: ViewMode): void;
	loadTheme(): Theme | null;
	saveTheme(theme: Theme): void;
}

function read<T>(key: string): T | null {
	try {
		const raw = window.localStorage.getItem(key);
		return raw ? (JSON.parse(raw) as T) : null;
	} catch {
		return null;
	}
}

function write(key: string, value: unknown): void {
	try {
		window.localStorage.setItem(key, JSON.stringify(value));
	} catch {
		// Storage may be disabled or full.
	}
}

const MODES = ["wysiwyg", "split", "source", "preview"];
const THEMES = ["light", "dark", "auto"];

const STORES = ["catalog", "blocks"] as const;
const ORDER = "order";
const BATCH_SIZE = 512;

type OpenDatabase = (name: string) => Promise<KVStore & { close?(): void }>;

interface Snapshot {
	blocks: Block[];
	byId: Map<string, Block>;
}

interface SavePlan {
	snapshot: Snapshot;
	changed: Block[];
	removed: string[];
	order?: string[];
}

async function inBatches<T>(
	items: readonly T[],
	run: (item: T, index: number) => Promise<void>,
) {
	for (let start = 0; start < items.length; start += BATCH_SIZE) {
		const batch: Promise<void>[] = [];
		const end = Math.min(start + BATCH_SIZE, items.length);
		for (let i = start; i < end; i++) batch.push(run(items[i], i));
		await Promise.all(batch);
	}
}

async function readDocument(tx: KVTransaction): Promise<Snapshot | null> {
	const order = await tx.get<string[]>("catalog", ORDER);
	if (!order) {
		if ((await tx.keys("blocks")).length)
			throw new Error("Missing document order");
		return null;
	}
	const blocks = new Array<Block>(order.length);
	const byId = new Map<string, Block>();
	await inBatches(order, async (id, index) => {
		const block = await tx.get<Block>("blocks", id);
		if (block?.id !== id) throw new Error(`Missing document block ${id}`);
		blocks[index] = block;
		byId.set(id, block);
	});
	return { blocks, byId };
}

function planSave(
	blocks: Block[],
	before: Snapshot | null,
	hint?: DocumentSaveHint,
): SavePlan {
	const changed: Block[] = [];
	const removed: string[] = [];
	if (before?.blocks === blocks) return { snapshot: before, changed, removed };

	if (
		before &&
		hint?.previous === before.blocks &&
		blocks.length === before.blocks.length
	) {
		let sameOrder = true;
		for (const [id, index] of hint.positions) {
			const block = blocks[index];
			if (block?.id !== id || before.blocks[index]?.id !== id) {
				sameOrder = false;
				break;
			}
			if (block !== before.blocks[index]) changed.push(block);
		}
		if (sameOrder) {
			return { snapshot: { blocks, byId: before.byId }, changed, removed };
		}
		changed.length = 0;
	}

	const byId = new Map<string, Block>();
	let orderChanged = before?.blocks.length !== blocks.length;
	for (let i = 0; i < blocks.length; i++) {
		const block = blocks[i];
		if (byId.has(block.id))
			throw new Error(`Duplicate document block ${block.id}`);
		byId.set(block.id, block);
		if (before?.byId.get(block.id) !== block) changed.push(block);
		if (!orderChanged && before?.blocks[i].id !== block.id) orderChanged = true;
	}
	if (before && orderChanged) {
		for (const id of before.byId.keys()) if (!byId.has(id)) removed.push(id);
	}
	return {
		snapshot: { blocks, byId },
		changed,
		removed,
		order: orderChanged ? blocks.map((block) => block.id) : undefined,
	};
}

async function writeDocument(tx: KVTransaction, plan: SavePlan) {
	await inBatches(plan.changed, (block) => tx.put("blocks", block.id, block));
	await inBatches(plan.removed, (id) => tx.delete("blocks", id));
	if (plan.order) await tx.put("catalog", ORDER, plan.order);
}

// Serialize work for a key across editor mounts. Keep snapshots on the active
// adapters, so the queue retains only a promise and a revision for each key.
const queues = new Map<string, { tail: Promise<void>; revision: number }>();

/** Documents use IndexedDB. Settings, mode and theme retain their localStorage keys. */
export function createStorage(
	prefix: string,
	open: OpenDatabase = IndexedDBKV.open,
): Storage {
	const k = (name: string) => `${prefix}:${name}:v1`;
	const docKey = k("doc");
	let knownRevision = -1;
	let saved: Snapshot | null = null;

	function withDocument<T>(
		run: (kv: KVStore, writes: { revision: number }) => Promise<T>,
	): Promise<T> {
		const writes = queues.get(docKey) ?? {
			tail: Promise.resolve(),
			revision: 0,
		};
		queues.set(docKey, writes);
		const result = writes.tail.then(async () => {
			const kv = await open(docKey);
			try {
				return await run(kv, writes);
			} finally {
				kv.close?.();
			}
		});
		writes.tail = result.then(
			() => undefined,
			() => undefined,
		);
		return result;
	}
	return {
		loadDoc: () =>
			withDocument(async (kv, writes) => {
				const { snapshot, migrated } = await kv.transaction(
					STORES,
					"readwrite",
					async (tx) => {
						const snapshot = await readDocument(tx);
						if (snapshot) return { snapshot, migrated: false };
						const doc = read<{ blocks?: Block[] }>(docKey);
						if (!Array.isArray(doc?.blocks)) {
							return { snapshot: null, migrated: false };
						}
						const plan = planSave(doc.blocks, null);
						await writeDocument(tx, plan);
						return { snapshot: plan.snapshot, migrated: true };
					},
				);
				if (migrated) writes.revision++;
				knownRevision = writes.revision;
				saved = snapshot;
				return saved?.blocks ?? null;
			}),
		saveDoc: (blocks, hint) =>
			withDocument(async (kv, writes) => {
				const plan = await kv.transaction(STORES, "readwrite", async (tx) => {
					const before =
						knownRevision === writes.revision ? saved : await readDocument(tx);
					const plan = planSave(blocks, before, hint);
					await writeDocument(tx, plan);
					return plan;
				});
				if (plan.order || plan.changed.length || plan.removed.length) {
					writes.revision++;
				}
				knownRevision = writes.revision;
				if (saved?.byId === plan.snapshot.byId) {
					for (const block of plan.changed) saved.byId.set(block.id, block);
				}
				saved = plan.snapshot;
				return true;
			}).catch(() => false),
		loadSettings: () => read<Partial<Settings>>(k("settings")) ?? {},
		saveSettings: (settings) => write(k("settings"), settings),
		loadMode() {
			const mode = read<string>(k("mode"));
			return mode && MODES.includes(mode) ? (mode as ViewMode) : null;
		},
		saveMode: (mode) => write(k("mode"), mode),
		loadTheme() {
			const theme = read<string>(k("theme"));
			return theme && THEMES.includes(theme) ? (theme as Theme) : null;
		},
		saveTheme: (theme) => write(k("theme"), theme),
	};
}
