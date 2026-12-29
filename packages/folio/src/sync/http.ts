import { newId } from "../model/schema";
import type { Block } from "../model/types";
import type { EditorStorage } from "../storage/storage";
import type { RemoteBlockChange } from "../store/remote";
import type { EditorChange, EditorStore } from "../store/store";
import { hashBlock } from "../versions/canonical";
import { IndexedDBKV, type KVStore, MemoryKV } from "../versions/store/kv";
import type { VersionBackend } from "../versions/store/versionStore";
import type {
	Conflict,
	InfoResponse,
	PullResponse,
	PushChange,
	PushResponse,
	RemoteChange,
} from "./protocol";
import {
	DroppedRequest,
	dropFromBefore,
	HttpError,
	requestJson,
} from "./request";
import type { BlockCodec } from "./vault";
import { RemoteVersionStore } from "./versions";

export type SyncStatus =
	| "connecting"
	| "syncing"
	| "synced"
	| "offline"
	| "error";

/** How a conflict was settled: both versions kept, or one side won. */
export type ConflictResolution = "both" | "mine" | "theirs";

export interface SyncConflict extends Conflict {
	resolution: ConflictResolution | "merged";
}

/** The local side of a conflict. */
export interface ConflictSides {
	/** The block as it is here; missing when it was deleted here. */
	mine?: Block;
	/** The block both sides started from, with the `keepBase` option. */
	base?: Block;
}

/** What a session reads and changes: the editor's store, or a document that is
 * not open in one. */
export type SyncTarget = Pick<
	EditorStore,
	"subscribeChanges" | "applyRemote" | "load"
> & { readonly state: { readonly blocks: Block[] } };

export interface SyncSession {
	readonly status: SyncStatus;
	/** The last error, while `status` is `"error"` or `"offline"`. */
	readonly error: unknown;
	/** `false` when the server lets this user read but not write. */
	readonly canWrite: boolean;
	/** Opaque: another one whenever the server's document is another. */
	readonly cursor: string;
	/** Not in step: something is still to be sent or fetched, or is on its way. */
	readonly pending: boolean;
	subscribe(listener: (status: SyncStatus) => void): () => void;
	/** Fetch changes from the server now. */
	pull(): Promise<void>;
	/** Push pending changes now and wait until the server has them. */
	flush(): Promise<void>;
	destroy(): void;
}

export interface SyncEnvironment {
	/** The editor's `storageKey`: the sync base is kept in IndexedDB under it. */
	storageKey?: string;
	/** Where that is, if not in this browser. */
	storage?: Pick<EditorStorage, "database">;
}

/** What the editor's `sync` option takes. `createHttpSync` makes one. */
export interface SyncProvider {
	connect(store: SyncTarget, environment?: SyncEnvironment): SyncSession;
	/** The document id on the server. */
	readonly docId?: string;
	/** Version history on the server; the editor's history panel uses it instead of the browser. */
	readonly versions?: VersionBackend;
}

export interface HttpSyncOptions {
	/** Where the server core is mounted, e.g. `/api/yueditor`. */
	url: string;
	docId: string;
	/** Extra request headers, e.g. authorization; a function is called per request. */
	headers?:
		| Record<string, string>
		| (() => Record<string, string> | Promise<Record<string, string>>);
	fetch?: typeof fetch;
	/** Push this long after the last edit. Default 1000 ms. */
	pushDelay?: number;
	/** Pull this often while the page is visible. Default 30000 ms; 0 turns polling off. */
	pullInterval?: number;
	/**
	 * Settle a conflict. Default: keep both versions when both sides edited a
	 * block (the local one is inserted after the server's as a new block), and
	 * keep whichever side still has the block when the other deleted it, so no
	 * text is lost. Returning a block puts that one in the place of both.
	 */
	resolve?: (
		conflict: Conflict,
		sides: ConflictSides,
	) => ConflictResolution | Block;
	/**
	 * Keep the last synced blocks too, not only their hashes, so that `resolve`
	 * can merge three ways. For small documents.
	 */
	keepBase?: boolean;
	/**
	 * Save the document, when the editor does not do so itself. Awaited before
	 * the sync base is stored: a base that is ahead of the saved document would
	 * make the server's changes look like they were undone here.
	 */
	persist?: () => Promise<void>;
	/**
	 * Awaited before changes from the server are applied; throwing leaves the
	 * document as it is, and the session offline. `reset`: `changes` are the
	 * whole document. `exists`: `false` when the server does not have it (any
	 * more). `cursor`: where the session is after them.
	 */
	accept?: (
		changes: readonly RemoteChange[],
		state: { reset: boolean; exists: boolean; cursor: string },
	) => void | Promise<void>;
	/**
	 * What the server gets in the place of the blocks, such as sealed ones: see
	 * `createVaultCodec`. Everything else here deals with the blocks as they are.
	 */
	codec?: BlockCodec;
	/**
	 * Awaited before conflicts are settled, with the document as it is here: to
	 * keep it elsewhere, when `resolve` gives it up.
	 */
	beforeSettle?: (
		conflicts: readonly Conflict[],
		blocks: readonly Block[],
	) => void | Promise<void>;
	/** Called after conflicts were settled. */
	onConflict?: (conflicts: SyncConflict[]) => void;
	/**
	 * On the first sync of a document the server already has: `"server"`
	 * replaces the local document (default), `"merge"` keeps local blocks too,
	 * and settles blocks that differ as conflicts.
	 */
	initial?: "server" | "merge";
	/** Where the sync base is stored. Default: IndexedDB when the editor has a `storageKey`, otherwise memory. */
	kv?: KVStore | Promise<KVStore>;
	/**
	 * Keep version history on the server (it must have the `versions` option
	 * on). Default false: versions stay in the browser.
	 */
	versions?: boolean;
}

interface BaseEntry {
	hash: string;
	key: string;
	/** With a `codec`: the hash of what the server has. `hash` is of the block. */
	wire?: string;
	block?: Block;
}

/** A change from the server, with the block as it is here. */
type Received = RemoteChange & { wire?: string };
/** Blocks sealed at the same time. */
const SEAL_AT_ONCE = 16;

const PROTOCOL = { v: 1, model: "blocks/v1" } as const;
const META = "catalog";
const BASE = "blocks";
const CURSOR = "cursor";
const MAX_BACKOFF = 60_000;
/** For a block that both sides have, without a base: no block has this hash. */
const UNKNOWN_HASH = "0".repeat(32);
/** The server's own defaults, until it said what it takes. */
const LIMITS = { maxPushBytes: 4 << 20, maxChangesPerPush: 5000 };

/** What an error means for the status. */
function told(error: unknown): ["offline" | "error", unknown] {
	const permanent = (error as { permanent?: boolean })?.permanent === true;
	return [error instanceof HttpError || permanent ? "error" : "offline", error];
}

function defaultResolve(conflict: Conflict): ConflictResolution {
	if (conflict.kind === "edit-edit") return "both";
	return conflict.kind === "edit-delete" ? "mine" : "theirs";
}

function compareKeys(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

/** Indices of a longest increasing subsequence of `values`. */
function longestIncreasing(values: readonly number[]): Set<number> {
	const tails: number[] = [];
	const prev = new Array<number>(values.length).fill(-1);
	for (let i = 0; i < values.length; i++) {
		let lo = 0;
		let hi = tails.length;
		while (lo < hi) {
			const mid = (lo + hi) >>> 1;
			if (values[tails[mid]] < values[i]) lo = mid + 1;
			else hi = mid;
		}
		if (lo > 0) prev[i] = tails[lo - 1];
		tails[lo] = i;
	}
	const keep = new Set<number>();
	for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = prev[i])
		keep.add(i);
	return keep;
}

/**
 * Sync the editor with a document server core over HTTP: push the blocks
 * changed since the last sync, pull blocks changed elsewhere, settle
 * conflicts. See docs/design/2026-12-10-server-core.md.
 */
export function createHttpSync(options: HttpSyncOptions): SyncProvider {
	const versions = options.versions
		? new RemoteVersionStore(options)
		: undefined;
	return {
		docId: options.docId,
		versions,
		connect(store, environment = {}) {
			const session = new HttpSyncSession(store, options, environment);
			if (versions) {
				// Saving a version first pushes this session's pending edits.
				const flush = () => session.flush();
				versions.flush = flush;
				const destroy = session.destroy.bind(session);
				session.destroy = () => {
					if (versions.flush === flush) versions.flush = async () => {};
					destroy();
				};
			}
			return session;
		},
	};
}

class HttpSyncSession implements SyncSession {
	status: SyncStatus = "connecting";
	error: unknown = null;
	canWrite = true;

	private readonly listeners = new Set<(status: SyncStatus) => void>();
	private readonly hashes = new WeakMap<Block, string>();
	private base = new Map<string, BaseEntry>();
	private sortedBase: string[] | null = null;
	cursor = "";
	private limits = LIMITS;
	private kv: Promise<KVStore>;
	private dirtyBase = new Set<string>();
	private ready: Promise<void>;
	private running: Promise<void> | null = null;
	private wantPush = false;
	private wantPull = false;
	private destroyed = false;
	private pushTimer: ReturnType<typeof setTimeout> | null = null;
	private retryTimer: ReturnType<typeof setTimeout> | null = null;
	private pullTimer: ReturnType<typeof setInterval> | null = null;
	private backoff = 0;
	/** Why the last push failed, until one succeeds: a pull alone is not "synced". */
	private unsent: unknown = null;
	private readonly cleanups: (() => void)[] = [];

	constructor(
		private readonly store: SyncTarget,
		private readonly options: HttpSyncOptions,
		environment: SyncEnvironment,
	) {
		this.kv = Promise.resolve(
			options.kv ??
				(environment.storageKey &&
				(environment.storage || typeof indexedDB !== "undefined")
					? (environment.storage?.database ?? IndexedDBKV.open)(
							`${environment.storageKey}:sync:${options.docId}`,
						)
					: new MemoryKV()),
		);
		this.cleanups.push(
			store.subscribeChanges((change) => this.onChange(change)),
		);
		this.ready = this.start();
	}

	/* ------------------------------- public -------------------------------- */

	get pending(): boolean {
		return this.pushTimer !== null || this.wantPush || this.status !== "synced";
	}

	subscribe(listener: (status: SyncStatus) => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	async pull(): Promise<void> {
		await this.ready;
		this.wantPull = true;
		await this.run();
	}

	async flush(): Promise<void> {
		await this.ready;
		if (this.pushTimer) clearTimeout(this.pushTimer);
		this.pushTimer = null;
		this.wantPush = true;
		await this.run();
		if (this.status === "error" || this.status === "offline") throw this.error;
	}

	destroy(): void {
		this.destroyed = true;
		for (const cleanup of this.cleanups) cleanup();
		if (this.pushTimer) clearTimeout(this.pushTimer);
		if (this.retryTimer) clearTimeout(this.retryTimer);
		if (this.pullTimer) clearInterval(this.pullTimer);
		this.listeners.clear();
	}

	/* ------------------------------ lifecycle ------------------------------ */

	private setStatus(status: SyncStatus, error: unknown = null) {
		this.error = error;
		if (this.status === status) return;
		this.status = status;
		for (const listener of this.listeners) listener(status);
	}

	private async start(): Promise<void> {
		try {
			await this.loadBase();
			const info = await this.request<InfoResponse>("GET", "info");
			this.canWrite = info.can.write && (info.exists || info.can.create);
			this.limits = { ...LIMITS, ...info.limits };
		} catch (error) {
			this.fail(error);
		}
		if (this.destroyed) return;
		this.wantPull = true;
		this.wantPush = true;
		this.watchPage();
		void this.run();
	}

	private watchPage() {
		const interval = this.options.pullInterval ?? 30_000;
		if (interval > 0) {
			this.pullTimer = setInterval(() => {
				if (
					typeof document === "undefined" ||
					document.visibilityState === "visible"
				) {
					this.wantPull = true;
					void this.run();
				}
			}, interval);
		}
		if (typeof window === "undefined") return;
		const wake = () => {
			this.wantPull = true;
			this.wantPush = true;
			this.backoff = 0;
			void this.run();
		};
		const back = () => {
			dropFromBefore();
			wake();
		};
		const visibility = () => {
			if (document.visibilityState === "visible") back();
			else this.flushOnHide();
		};
		window.addEventListener("online", back);
		window.addEventListener("focus", wake);
		document.addEventListener("visibilitychange", visibility);
		this.cleanups.push(() => {
			window.removeEventListener("online", back);
			window.removeEventListener("focus", wake);
			document.removeEventListener("visibilitychange", visibility);
		});
	}

	private flushOnHide() {
		if (this.pushTimer) clearTimeout(this.pushTimer);
		this.pushTimer = null;
		this.wantPush = true;
		void this.run();
	}

	private onChange(change: EditorChange) {
		if (change.origin === "remote" || this.destroyed) return;
		if (this.pushTimer) clearTimeout(this.pushTimer);
		this.pushTimer = setTimeout(() => {
			this.pushTimer = null;
			this.wantPush = true;
			void this.run();
		}, this.options.pushDelay ?? 1000);
	}

	/** Run pulls and pushes one at a time until nothing is wanted. */
	private run(): Promise<void> {
		if (this.running) return this.running;
		this.running = (async () => {
			// Not over before `running` is set.
			await null;
			try {
				while (!this.destroyed && (this.wantPull || this.wantPush)) {
					this.setStatus("syncing");
					if (this.wantPull) {
						this.wantPull = false;
						await this.pullAll().catch((error) => {
							// A push with nothing to send would say all is well.
							this.wantPull = true;
							throw error;
						});
					} else {
						this.wantPush = false;
						this.unsent = null;
						const more =
							this.canWrite &&
							(await this.pushOnce().catch((error) => {
								this.unsent = error;
								throw error;
							}));
						if (more) this.wantPush = true;
					}
				}
			} catch (error) {
				this.running = null;
				if (error instanceof DroppedRequest) {
					this.unsent = null;
					this.wantPull = true;
					this.wantPush = true;
					return this.run();
				}
				this.fail(error);
				return;
			}
			// First, as a listener may ask for more.
			this.running = null;
			this.backoff = 0;
			if (this.destroyed) return;
			if (this.unsent) this.setStatus(...told(this.unsent));
			else this.setStatus("synced");
		})();
		return this.running;
	}

	private fail(error: unknown) {
		if (this.destroyed) return;
		const [status] = told(error);
		const retryable =
			status === "offline" ||
			(error instanceof HttpError &&
				(error.status >= 500 || error.status === 409));
		this.setStatus(status, error);
		if (!retryable) return;
		this.backoff = Math.min(
			MAX_BACKOFF,
			this.backoff ? this.backoff * 2 : 2000,
		);
		if (this.retryTimer) clearTimeout(this.retryTimer);
		this.retryTimer = setTimeout(
			() => {
				this.retryTimer = null;
				this.wantPull = true;
				this.wantPush = true;
				void this.run();
			},
			this.backoff * (0.75 + Math.random() / 2),
		);
	}

	/* ------------------------------- network ------------------------------- */

	private request<T>(
		method: "GET" | "POST",
		path: string,
		body?: unknown,
	): Promise<T> {
		return requestJson<T>(this.options, method, path, body);
	}

	/** What the server sent, with the blocks as they are here. */
	private async received(
		changes: readonly RemoteChange[],
	): Promise<Received[]> {
		const { codec, docId } = this.options;
		if (!codec) return [...changes];
		const local = new Map(this.store.state.blocks.map((b) => [b.id, b]));
		return Promise.all(
			changes.map(async (change) => {
				if ("deleted" in change) return change;
				const near = local.get(change.id);
				const block = await codec.open(change.block, docId, near);
				const hash = await hashBlock(block);
				return { ...change, block, hash, wire: change.hash };
			}),
		);
	}

	/* --------------------------------- base -------------------------------- */

	private async loadBase() {
		const kv = await this.kv;
		await kv.transaction([META, BASE], "readonly", async (tx) => {
			const cursor = await tx.get<string>(META, CURSOR);
			const ids = await tx.keys(BASE);
			const entries = await Promise.all(
				ids.map((id) => tx.get<BaseEntry>(BASE, id)),
			);
			this.cursor = cursor ?? "";
			this.base = new Map();
			ids.forEach((id, i) => {
				const entry = entries[i];
				if (entry) this.base.set(id, entry);
			});
		});
		this.sortedBase = null;
	}

	private setBase(id: string, entry: BaseEntry | null) {
		if (entry && !this.options.keepBase) delete entry.block;
		if (entry) this.base.set(id, entry);
		else this.base.delete(id);
		this.dirtyBase.add(id);
		this.sortedBase = null;
	}

	private async saveBase() {
		await this.options.persist?.();
		this.checkConnected();
		const dirty = [...this.dirtyBase];
		this.dirtyBase.clear();
		const kv = await this.kv;
		await kv.transaction([META, BASE], "readwrite", async (tx) => {
			for (const id of dirty) {
				const entry = this.base.get(id);
				if (entry) await tx.put(BASE, id, entry);
				else await tx.delete(BASE, id);
			}
			await tx.put(META, CURSOR, this.cursor);
		});
	}

	private baseOrder(): string[] {
		this.sortedBase ??= [...this.base.entries()]
			.sort(([, a], [, b]) => compareKeys(a.key, b.key))
			.map(([id]) => id);
		return this.sortedBase;
	}

	private async hashOf(block: Block): Promise<string> {
		let hash = this.hashes.get(block);
		if (hash === undefined) {
			hash = await hashBlock(block);
			this.hashes.set(block, hash);
		}
		return hash;
	}

	/**
	 * Wait until every block has its hash. In a loop, because the document may
	 * be edited meanwhile: when it ends, `hashes` has all of them, and nothing
	 * else ran since.
	 */
	private hashMissing(): Promise<unknown> | null {
		const missing = this.store.state.blocks.filter((b) => !this.hashes.has(b));
		if (missing.length === 0) return null;
		return Promise.all(missing.map((block) => this.hashOf(block)));
	}

	/** Ids whose local state differs from the base: edited, new, or deleted locally. */
	private pendingIds(): Set<string> {
		const pending = new Set<string>();
		const local = new Set<string>();
		for (const block of this.store.state.blocks) {
			local.add(block.id);
			const entry = this.base.get(block.id);
			if (!entry || entry.hash !== this.hashes.get(block))
				pending.add(block.id);
		}
		for (const id of this.base.keys()) if (!local.has(id)) pending.add(id);
		return pending;
	}

	/* --------------------------------- push -------------------------------- */

	private async diff(): Promise<{
		changes: PushChange[];
		sent: Map<string, string>;
	}> {
		const blocks = this.store.state.blocks;
		const changes: PushChange[] = [];
		const sent = new Map<string, string>();
		const local = new Set(blocks.map((b) => b.id));
		const commonBase = this.baseOrder().filter((id) => local.has(id));
		const basePrev = new Map(
			commonBase.map((id, i) => [id, commonBase[i - 1] ?? null]),
		);
		const commonLocal = blocks
			.filter((b) => this.base.has(b.id))
			.map((b) => b.id);
		const localPrev = new Map(
			commonLocal.map((id, i) => [id, commonLocal[i - 1] ?? null]),
		);
		for (let i = 0; i < blocks.length; i++) {
			const block = blocks[i];
			const after = blocks[i - 1]?.id ?? null;
			const entry = this.base.get(block.id);
			const hash = await this.hashOf(block);
			const moved =
				entry !== undefined &&
				basePrev.get(block.id) !== localPrev.get(block.id);
			if (!entry) {
				changes.push({ op: "put", id: block.id, block, baseHash: null, after });
				sent.set(block.id, hash);
			} else if (hash !== entry.hash) {
				const baseHash = entry.wire ?? entry.hash;
				changes.push(
					moved
						? { op: "put", id: block.id, block, baseHash, after }
						: { op: "put", id: block.id, block, baseHash },
				);
				sent.set(block.id, hash);
			} else if (moved) {
				changes.push({ op: "move", id: block.id, after });
			}
		}
		for (const [id, entry] of this.base) {
			if (!local.has(id))
				changes.push({
					op: "delete",
					id,
					baseHash: entry.wire ?? entry.hash,
				});
		}
		return { changes, sent };
	}

	/** As many changes as the server takes at once, at least one, as it gets them. */
	private async batch(changes: PushChange[]): Promise<PushChange[]> {
		const { codec, docId } = this.options;
		const { maxPushBytes, maxChangesPerPush } = this.limits;
		// Leave room for what is around them.
		let room = maxPushBytes - 1024;
		const out: PushChange[] = [];
		const most = Math.min(changes.length, maxChangesPerPush);
		for (let at = 0; at < most; at += SEAL_AT_ONCE) {
			const some = changes.slice(at, Math.min(at + SEAL_AT_ONCE, most));
			const sealed = !codec
				? some
				: await Promise.all(
						some.map(async (change) =>
							change.op === "put"
								? { ...change, block: await codec.seal(change.block, docId) }
								: change,
						),
					);
			for (const change of sealed) {
				room -= new Blob([JSON.stringify(change)]).size + 1;
				if (room < 0 && out.length > 0) return out;
				out.push(change);
			}
		}
		return out;
	}

	/** Push once; returns `true` when another round is needed. */
	private async pushOnce(): Promise<boolean> {
		const { changes: all, sent } = await this.diff();
		if (all.length === 0) return false;
		const sealed = await this.batch(all);
		const changes = all.slice(0, sealed.length);
		const response = await this.request<PushResponse>("POST", "push", {
			...PROTOCOL,
			pushId: crypto.randomUUID?.() ?? `${newId()}${newId()}`,
			base: this.cursor,
			changes: sealed,
		});
		if (this.destroyed) return false;
		if (response.status === "conflict" && response.pull) {
			await this.pullAll();
			return true;
		}
		const others = await this.received(response.changes);
		if (response.status === "ok") {
			const wires = await Promise.all(
				sealed.map((change, i) =>
					change === changes[i] || change.op !== "put"
						? undefined
						: hashBlock(change.block),
				),
			);
			for (const [i, change] of changes.entries()) {
				const entry = this.base.get(change.id);
				// No key for what the server had already, as when the answer to the
				// same push was lost.
				const key = response.keys[change.id] ?? entry?.key;
				if (change.op === "delete") this.setBase(change.id, null);
				else if (change.op === "put" && key !== undefined) {
					const hash = sent.get(change.id) as string;
					const { block } = change;
					this.setBase(change.id, { hash, key, block, wire: wires[i] });
				} else if (change.op === "move" && key !== undefined && entry) {
					this.setBase(change.id, { ...entry, key });
				}
			}
			await this.accept(others, response.cursor);
			await this.applyServerChanges(others);
			// From the cursor before: what others changed did not fit in here.
			if (response.pull) await this.pullAll();
			else this.cursor = response.cursor;
			// Blocks moved here that are still to be sent have their old keys.
			if (changes.length === all.length) this.reconcileOrder();
			await this.saveBase();
			return true;
		}
		const servers = await this.received(
			response.conflicts.map((c) => c.server),
		);
		const conflicts = response.conflicts
			.map((conflict, i) => ({ ...conflict, server: servers[i] }))
			.filter((conflict) => !this.alike(conflict.server, sent));
		const before = this.store.state.blocks;
		if (conflicts.length) await this.options.beforeSettle?.(conflicts, before);
		await this.accept(others, response.cursor);
		await this.applyServerChanges(others);
		this.cursor = response.cursor;
		this.settle(conflicts, before);
		await this.saveBase();
		return true;
	}

	/**
	 * Both sides have the same after all, and only sealed it on their own: as
	 * when the answer to a push was lost. The server's is the base then.
	 */
	private alike(server: Received, sent: ReadonlyMap<string, string>) {
		if ("deleted" in server || sent.get(server.id) !== server.hash)
			return false;
		const { hash, key, block, wire } = server;
		this.setBase(server.id, { hash, key, block, wire });
		return true;
	}

	/** Keep the local order of synced blocks in line with their server keys. */
	private reconcileOrder() {
		const blocks = this.store.state.blocks;
		const synced = blocks.filter((b) => this.base.has(b.id));
		const byKey = [...synced].sort((a, b) =>
			compareKeys(
				this.base.get(a.id)?.key as string,
				this.base.get(b.id)?.key as string,
			),
		);
		const rank = new Map(byKey.map((b, i) => [b.id, i]));
		const keep = longestIncreasing(synced.map((b) => rank.get(b.id) as number));
		if (keep.size === synced.length) return;
		const moving = new Set(
			synced.filter((_, i) => !keep.has(i)).map((b) => b.id),
		);
		const changes: RemoteBlockChange[] = [];
		byKey.forEach((block, i) => {
			if (moving.has(block.id))
				changes.push({ id: block.id, block, after: byKey[i - 1]?.id ?? null });
		});
		this.store.applyRemote(changes);
	}

	/* --------------------------------- pull -------------------------------- */

	private async pullAll(): Promise<void> {
		const received: Received[] = [];
		let reset = false;
		let page: string | undefined;
		let cursor: string | undefined;
		let exists = true;
		for (;;) {
			const query = page
				? `page=${encodeURIComponent(page)}`
				: `since=${encodeURIComponent(this.cursor)}`;
			const response = await this.request<PullResponse>(
				"GET",
				`changes?${query}`,
			);
			if (this.destroyed) return;
			reset ||= response.reset === true;
			received.push(...(await this.received(response.changes)));
			if (response.next) {
				page = response.next;
				continue;
			}
			cursor = response.cursor;
			exists = response.exists;
			break;
		}
		await this.accept(received, cursor ?? this.cursor, reset, exists);
		// Nothing on the server yet: everything local is new.
		if (!exists) for (const id of [...this.base.keys()]) this.setBase(id, null);
		if (reset) {
			await this.applyReset(received);
			this.reconcileOrder();
		} else await this.applyServerChanges(received);
		this.cursor = cursor ?? this.cursor;
		await this.saveBase();
	}

	private async accept(
		changes: readonly RemoteChange[],
		cursor: string,
		reset = false,
		exists = true,
	) {
		await this.options.accept?.(changes, { reset, exists, cursor });
		this.checkConnected();
	}

	/**
	 * Before the document or the base is changed. After `destroy()` nobody saves
	 * what comes in; a base that says it did would send the old text back.
	 */
	private checkConnected() {
		if (this.destroyed) throw new Error("Disconnected");
	}

	/**
	 * Apply server changes. Blocks with unpushed local changes are left alone,
	 * base included, so the next push meets them as conflicts.
	 */
	private async applyServerChanges(changes: readonly Received[]) {
		if (changes.length === 0) return;
		for (let more = this.hashMissing(); more; more = this.hashMissing())
			await more;
		this.checkConnected();
		const pending = this.pendingIds();
		const local = new Set(this.store.state.blocks.map((b) => b.id));
		const placed = new Map<string, Block>();
		const changesForStore: RemoteBlockChange[] = [];
		for (const change of changes) {
			if (pending.has(change.id)) continue;
			if ("deleted" in change) {
				this.setBase(change.id, null);
				if (local.has(change.id))
					changesForStore.push({ id: change.id, deleted: true });
				continue;
			}
			const old = this.base.get(change.id);
			const { hash, key, block, wire } = change;
			this.setBase(change.id, { hash, key, block, wire });
			this.hashes.set(block, hash);
			if (!local.has(change.id) || old?.key !== change.key)
				placed.set(change.id, change.block);
			else changesForStore.push({ id: change.id, block: change.block });
		}
		changesForStore.push(...this.placements(placed, local));
		this.store.applyRemote(changesForStore);
	}

	/** Changes that put blocks right after their predecessor by key among local blocks. */
	private placements(
		placed: Map<string, Block>,
		local: ReadonlySet<string>,
	): RemoteBlockChange[] {
		if (placed.size === 0) return [];
		const order = this.baseOrder().filter(
			(id) => local.has(id) || placed.has(id),
		);
		const out: RemoteBlockChange[] = [];
		order.forEach((id, i) => {
			const block = placed.get(id);
			if (block) out.push({ id, block, after: order[i - 1] ?? null });
		});
		return out;
	}

	/** The client's base is unusable: rebuild it from the whole server document. */
	private async applyReset(changes: readonly Received[]) {
		const server = new Map<string, Extract<Received, { key: string }>>();
		for (const change of changes)
			if (!("deleted" in change)) server.set(change.id, change);
		for (let more = this.hashMissing(); more; more = this.hashMissing())
			await more;
		this.checkConnected();
		const old = this.base;
		const neverSynced = old.size === 0;
		const blocks = this.store.state.blocks;
		this.base = new Map();
		this.sortedBase = null;
		for (const id of old.keys()) this.dirtyBase.add(id);

		if (
			neverSynced &&
			(this.options.initial ?? "server") === "server" &&
			server.size > 0
		) {
			const serverBlocks = [...server.values()].sort((a, b) =>
				compareKeys(a.key, b.key),
			);
			for (const entry of serverBlocks) {
				const { hash, key, block, wire } = entry;
				this.setBase(entry.id, { hash, key, block, wire });
				this.hashes.set(block, hash);
			}
			this.store.load(serverBlocks.map((entry) => entry.block));
			return;
		}

		const local = new Map(blocks.map((b) => [b.id, b]));
		const changesForStore: RemoteBlockChange[] = [];
		const placed = new Map<string, Block>();
		const merge = this.options.initial === "merge";
		for (const [id, entry] of server) {
			const { hash, key, block, wire } = entry;
			const mine = local.get(id);
			const before = old.get(id);
			const localHash = mine && this.hashes.get(mine);
			const unchanged =
				before !== undefined && (mine ? localHash === before.hash : false);
			if (
				mine &&
				(localHash === hash || unchanged || (before === undefined && !merge))
			) {
				// Same content, or untouched locally: the server's version is the base.
				this.setBase(id, { hash, key, block, wire });
				if (localHash !== hash) changesForStore.push({ id, block });
			} else if (mine || before !== undefined) {
				// Changed or deleted locally since the old base: keep the old base
				// hash so the next push reports a conflict if the server changed it.
				this.setBase(id, { hash: UNKNOWN_HASH, ...before, key });
			} else {
				this.setBase(id, { hash, key, block, wire });
				placed.set(id, block);
			}
		}
		for (const [id, block] of local) {
			if (server.has(id)) continue;
			const before = old.get(id);
			if (before && before.hash === this.hashes.get(block)) {
				changesForStore.push({ id, deleted: true });
			}
			// Otherwise it is new or edited locally: it stays and is pushed as new.
		}
		changesForStore.push(...this.placements(placed, new Set(local.keys())));
		this.store.applyRemote(changesForStore);
	}

	/* ------------------------------- conflicts ----------------------------- */

	private settle(
		conflicts: readonly (Conflict & { server: Received })[],
		before: readonly Block[],
	) {
		if (conflicts.length === 0) return;
		const { resolve = defaultResolve } = this.options;
		const settled: SyncConflict[] = [];
		const changes: RemoteBlockChange[] = [];
		const placed = new Map<string, Block>();
		const local = new Map(this.store.state.blocks.map((b) => [b.id, b]));
		const seen = new Map(before.map((b) => [b.id, b]));
		for (const conflict of conflicts) {
			const server = conflict.server;
			const mine = local.get(conflict.id);
			// Written in since `beforeSettle` saw it: the next push meets it again.
			if (this.options.beforeSettle && mine !== seen.get(conflict.id)) continue;
			const base = this.base.get(conflict.id)?.block;
			const answer = resolve(conflict, { mine, base });
			const merged = typeof answer === "string" ? null : answer;
			const resolution = typeof answer === "string" ? answer : "merged";
			settled.push({ ...conflict, resolution });
			if ("deleted" in server) {
				// The server deleted it. "theirs" deletes it here too; otherwise the
				// local block is pushed again as a new block.
				this.setBase(conflict.id, null);
				if (resolution === "theirs" && mine)
					changes.push({ id: conflict.id, deleted: true });
				else if (merged) changes.push({ id: conflict.id, block: merged });
				continue;
			}
			const { hash, key, block, wire } = server;
			this.setBase(conflict.id, { hash, key, block, wire });
			this.hashes.set(block, hash);
			if (resolution === "mine") continue;
			const kept = merged ?? block;
			if (mine) changes.push({ id: conflict.id, block: kept });
			else placed.set(conflict.id, kept);
			if (resolution === "both" && mine) {
				const copy = { ...mine, id: newId() };
				changes.push({ id: copy.id, block: copy, after: conflict.id });
			}
		}
		changes.push(...this.placements(placed, new Set(local.keys())));
		this.store.applyRemote(changes);
		this.options.onConflict?.(settled);
	}
}
