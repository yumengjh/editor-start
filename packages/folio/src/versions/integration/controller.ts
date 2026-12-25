import { serializeMarkdown } from "../../markdown";
import type { Block } from "../../model/types";
import { makeChanges, type ReviewChange } from "../../review/changes";
import type { EditorChange, EditorStore } from "../../store/store";
import type { BlockChange } from "../diff";
import { createRestorePlan } from "../restore";
import {
	type AutoVersionClock,
	type AutoVersionRunner,
	createAutoVersionRunner,
} from "../store/autoRunner";
import type { KVStore } from "../store/kv";
import {
	StoredVersionStore,
	type VersionBackend,
	type VersionCreateInfo,
	type VersionInfo,
	type VersionPatch,
	type VersionSnapshot,
} from "../store/versionStore";
import { applyPlan } from "./apply";
import { type Comparison, invertChange, VersionComparer } from "./compare";
import {
	dangerousOperation,
	isBlank,
	type SafePointOperation,
} from "./safePoints";

export type VersionEvent =
	| { type: "created"; version: VersionInfo }
	| { type: "updated"; version: VersionInfo }
	| { type: "removed"; id: string };

/** Calls the listener for each; returns what ends it. */
export type VersionChanges = (
	listener: (event: VersionEvent) => void,
) => () => void;

export interface VersionControllerOptions {
	store: EditorStore;
	/** Separates documents that share a version database. */
	docId: string;
	/** The browser's version database; ignored with `backend`. */
	kv?: KVStore;
	/** Keep versions elsewhere, such as on a sync server. */
	backend?: VersionBackend;
	/** Automatic versions and safe points. Default true. */
	auto?: boolean;
	/** Tells of versions that something else added, changed or removed. */
	changes?: VersionChanges;
	/** Timers and time, for tests. */
	clock?: AutoVersionClock;
}

export interface VersionController {
	readonly docId: string;
	readonly versions: VersionBackend;
	readonly comparer: VersionComparer;
	/** Newest first. `before` is the id of the last version of the previous page. */
	list(options?: { before?: string; limit?: number }): Promise<VersionInfo[]>;
	get(id: string): Promise<VersionInfo | undefined>;
	/** Save the current document as a manual version. */
	save(name?: string): Promise<VersionInfo>;
	/**
	 * Change a version's name, note or pin (empty text clears a field). An
	 * automatic version stays automatic; named or pinned, retention keeps it.
	 */
	update(id: string, patch: VersionPatch): Promise<VersionInfo | undefined>;
	/** Remove versions, automatic or manual. */
	remove(...ids: string[]): Promise<void>;
	/** A version's blocks, in order. */
	blocksOf(id: string): Promise<Block[]>;
	/** A version as Markdown. */
	exportMarkdown(id: string): Promise<string>;
	/** The version saved before `id`, if any. */
	previous(id: string): Promise<VersionInfo | undefined>;
	/**
	 * Compare a version with the live document (`target` null) or another
	 * version; a null `base` compares with an empty document.
	 */
	compare(base: string | null, target: string | null): Promise<Comparison>;
	/**
	 * Restore the whole document to a version, as one undo step, after a safe
	 * point. Resolves false when the document already matches it.
	 */
	restore(id: string): Promise<boolean>;
	/**
	 * Undo one change of a comparison with the live document (one undo step):
	 * put a removed block back, revert a modified or moved block, or remove an
	 * added one. Resolves false when the comparison is out of date.
	 */
	restoreChange(comparison: Comparison, change: BlockChange): Promise<boolean>;
	/** What would restore a version, to accept one by one; empty when nothing would. */
	changesTo(id: string): Promise<ReviewChange[]>;
	/** Save edits not in a version yet; call when the page is hidden. */
	pageHidden(): Promise<void>;
	subscribe(listener: (event: VersionEvent) => void): () => void;
	dispose(): void;
}

const GC_DELAY_MS = 20_000;
const RESTORE_ATTEMPTS = 3;

const systemClock: AutoVersionClock = {
	now: () => Date.now(),
	setTimer(callback, delay) {
		const timer = setTimeout(callback, delay);
		return () => clearTimeout(timer);
	},
};

/**
 * Versions for one editor store: automatic versions (with safe points before
 * whole-document replacements and bulk changes), manual versions,
 * comparisons and restores.
 */
export function createVersionController({
	store,
	docId,
	kv,
	backend,
	auto = true,
	changes,
	clock = systemClock,
}: VersionControllerOptions): VersionController {
	const listeners = new Set<(event: VersionEvent) => void>();
	const emit = (event: VersionEvent) => {
		for (const listener of [...listeners]) listener(event);
	};
	let versions: VersionBackend;
	if (backend) versions = backend;
	else if (kv) {
		versions = new StoredVersionStore(kv, {
			capture: () => ({ blocks: store.state.blocks }),
			now: () => clock.now(),
		});
	} else throw new Error("Folio: a version controller needs kv or backend");
	const getVersion = async (id: string) => {
		const version = await versions.get(id);
		if (!version) throw new Error(`Folio: no version ${id}`);
		return version;
	};
	const comparer = new VersionComparer(versions, getVersion);
	let disposed = false;
	let cancelGc: (() => void) | null = null;
	const offOthers = changes?.((event) => {
		if (event.type === "removed") comparer.forget(event.id);
		emit(event);
	});

	function collectLater() {
		cancelGc?.();
		cancelGc = clock.setTimer(() => {
			cancelGc = null;
			if (!disposed) void versions.collectGarbage().catch(() => undefined);
		}, GC_DELAY_MS);
	}

	async function create(
		info: VersionCreateInfo,
		snapshot: VersionSnapshot,
	): Promise<VersionInfo> {
		const version = await versions.create(docId, info, snapshot);
		emit({ type: "created", version });
		if (info.kind === "auto") {
			// Thin out old automatic versions; reclaim their blocks later.
			void versions
				.prune(docId)
				.then((removed) => {
					for (const id of removed) {
						comparer.forget(id);
						emit({ type: "removed", id });
					}
					if (removed.length) collectLater();
				})
				.catch(() => undefined);
		}
		return version;
	}

	/* ------------------------- automatic versions ------------------------- */

	// A safe point versions the state before a change, after the fact: the
	// store keeps snapshots immutable, so the previous block array is exactly
	// that state. While it saves, `pinned` is that state and the change (with
	// any edit after it) is held back from the runner, so the runner versions
	// the old state and still sees the new one as unsaved afterwards. Dangerous
	// changes made meanwhile queue their own safe points.
	interface QueuedSafePoint {
		operation: SafePointOperation;
		before: readonly Block[];
		/** Held edits that come before this change. */
		edits: number;
	}
	let pinned: readonly Block[] | null = null;
	let held = 0;
	const queued: QueuedSafePoint[] = [];
	let drained: Promise<void> = Promise.resolve();
	let finishDrain: (() => void) | null = null;
	let notifyRunner: (() => void) | null = null;
	let restoring = false;
	let previous = store.state.blocks;

	const runner: AutoVersionRunner | null = auto
		? createAutoVersionRunner({
				docId,
				clock,
				store: {
					create: (_docId, info, snapshot) =>
						create(info, snapshot ?? { blocks: store.state.blocks }),
				},
				source: {
					snapshot: () => ({ blocks: pinned ?? store.state.blocks }),
					subscribe(onEdit) {
						notifyRunner = onEdit;
						return () => {
							notifyRunner = null;
						};
					},
				},
			})
		: null;

	const replay = (edits: number) => {
		for (let i = 0; i < edits; i++) notifyRunner?.();
	};

	function runSafePoint(operation: SafePointOperation) {
		if (!runner) return;
		void runner
			.beforeOperation(operation)
			.catch(() => undefined)
			.finally(() => {
				const point = disposed ? undefined : queued.shift();
				if (point) {
					replay(point.edits);
					pinned = point.before;
					runSafePoint(point.operation);
					return;
				}
				pinned = null;
				const edits = held;
				held = 0;
				replay(edits);
				finishDrain?.();
				finishDrain = null;
			});
	}

	const offChanges = store.subscribeChanges((change: EditorChange) => {
		const before = previous;
		previous = store.state.blocks;
		if (disposed || !runner) return;
		const operation: SafePointOperation | undefined = restoring
			? { kind: "restore" }
			: dangerousOperation(change, before, previous);
		const safe = operation && !isBlank(before);
		if (pinned) {
			if (safe) {
				queued.push({ operation, before, edits: held });
				held = 1;
			} else held++;
		} else if (safe) {
			drained = new Promise((resolve) => {
				finishDrain = resolve;
			});
			pinned = before;
			held = 1;
			runSafePoint(operation);
		} else notifyRunner?.();
	});

	/* ------------------------------ restore ------------------------------- */

	/** id → index in `blocks`, using the store's index while it is current. */
	function indexer(blocks: readonly Block[]): (id: string) => number {
		let map: Map<string, number> | null = null;
		return (id) => {
			if (store.state.blocks === blocks) return store.indexOf(id);
			if (!map) {
				map = new Map();
				for (let i = 0; i < blocks.length; i++) map.set(blocks[i].id, i);
			}
			return map.get(id) ?? -1;
		};
	}

	function commit(next: Block[], kind: "version" | "change") {
		restoring = kind === "version";
		try {
			store.commit(next, { focus: null });
		} finally {
			restoring = false;
		}
	}

	async function restore(id: string): Promise<boolean> {
		for (let attempt = 0; attempt < RESTORE_ATTEMPTS; attempt++) {
			const current = store.state.blocks;
			const { target, changes } = await comparer.restoreTarget(
				id,
				current,
				indexer(current),
			);
			// The document changed while the version loaded: plan again.
			if (store.state.blocks !== current) continue;
			if (!changes.length) return false;
			const plan = createRestorePlan(current, target, changes);
			commit(applyPlan(current, plan), "version");
			return true;
		}
		throw new Error("Folio: the document kept changing during the restore");
	}

	async function changesTo(id: string): Promise<ReviewChange[]> {
		const current = store.state.blocks;
		const { target } = await comparer.restoreTarget(
			id,
			current,
			indexer(current),
		);
		return makeChanges(current, target);
	}

	async function restoreChange(
		comparison: Comparison,
		change: BlockChange,
	): Promise<boolean> {
		const current = comparison.target.blocks;
		if (!current || store.state.blocks !== current) return false;
		// The comparison goes from the version to the live document; the
		// restore goes back, so it uses the inverted changes.
		const changes = comparison.changes.map(invertChange);
		const selected = changes[comparison.changes.indexOf(change)];
		if (!selected) return false;
		// The version's side of the block (reinserted under its own id when a
		// moved or modified block was paired across ids).
		if (change.kind !== "added")
			await comparer.content.load([change.before.hash]);
		if (store.state.blocks !== current) return false;
		const target = await comparer.materialize(
			comparison.base.entries,
			comparison.target,
			indexer(current),
			false,
		);
		const plan = createRestorePlan(
			current,
			target,
			changes,
			(candidate) => candidate === selected,
		);
		if (!plan.length) return false;
		commit(applyPlan(current, plan), "change");
		return true;
	}

	/* ------------------------------- public ------------------------------- */

	return {
		docId,
		versions,
		comparer,
		list: (options) => versions.list(docId, options),
		get: (id) => versions.get(id),
		save: (name) => {
			const trimmed = name?.trim();
			return create(
				trimmed ? { kind: "manual", name: trimmed } : { kind: "manual" },
				{ blocks: store.state.blocks },
			);
		},
		async update(id, patch) {
			const version = await versions.update(id, patch);
			if (version) {
				comparer.forget(id);
				emit({ type: "updated", version });
			}
			return version;
		},
		async remove(...ids) {
			for (const id of ids) {
				await versions.remove(id);
				comparer.forget(id);
				emit({ type: "removed", id });
			}
			if (ids.length) collectLater();
		},
		blocksOf: (id) => comparer.blocksOf(id),
		exportMarkdown: async (id) =>
			serializeMarkdown(await comparer.blocksOf(id)),
		previous: async (id) =>
			(await versions.list(docId, { before: id, limit: 1 }))[0],
		compare(base, target) {
			if (target === null) {
				if (base === null) throw new Error("Folio: nothing to compare");
				return comparer.compareWithLive(base, store.state.blocks);
			}
			return base === null
				? comparer.compareWithEmpty(target)
				: comparer.compareVersions(base, target);
		},
		restore,
		changesTo,
		restoreChange,
		async pageHidden() {
			if (!runner) return;
			// Let pending safe points finish, so the runner sees every edit.
			await drained;
			await runner.pageHidden();
		},
		subscribe(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		dispose() {
			if (disposed) return;
			disposed = true;
			offChanges();
			offOthers?.();
			runner?.dispose();
			queued.length = 0;
			finishDrain?.();
			cancelGc?.();
			listeners.clear();
		},
	};
}
