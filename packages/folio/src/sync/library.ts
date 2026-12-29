import { newId } from "../model/schema";
import type { Block } from "../model/types";
import { canonicalJson } from "../versions/canonical";
import type { KVStore, KVTransaction } from "../versions/store/kv";
import { BlockList } from "./blockList";
import {
	createHttpSync,
	type HttpSyncOptions,
	type SyncProvider,
	type SyncSession,
	type SyncStatus,
	type SyncTarget,
} from "./http";
import { dropRequests, HttpError } from "./request";
import type { BlockCodec } from "./vault";

/** Something of the application's: a note, a notebook. */
export interface LibraryItem {
	id: string;
	type: string;
	/**
	 * What is synced about it besides its document. JSON; leave out what is not
	 * set, and what can be made from the document.
	 */
	props: Record<string, unknown>;
	/**
	 * Only for an item with a document: another value whenever the document was
	 * changed here.
	 */
	version?: string | number;
}

/** The application's side: where items and documents are kept. */
export interface LibraryHost {
	/** All items as they are now, from memory. */
	items(): readonly LibraryItem[];
	/**
	 * Add or replace an item that changed elsewhere, and its document if
	 * `blocks` is given. `items()` has it when this returns; the promise is for
	 * when it is saved.
	 */
	put(item: LibraryItem, blocks?: Block[]): Promise<void>;
	/** The same for items that were removed elsewhere, with their documents. */
	remove(ids: string[]): Promise<void>;
	read(id: string): Promise<Block[] | null>;
	/** Save now what is in the open editor of this document. */
	save?(id: string): Promise<void>;
	/**
	 * With `conflicts: "copy"`: keep the document as it is here, as an item of
	 * its own, before it becomes the server's. `changed`: the blocks of it that
	 * both sides changed. An open document may be told several times.
	 */
	conflict?(id: string, blocks: Block[], changed: Block[]): Promise<void>;
}

/**
 * Keeps what the sync has to remember between runs, as structured clones, in
 * the order of the calls. One for each server and user; best in the same
 * database as the items, so that they are lost together.
 */
export interface SyncState {
	get(key: string): Promise<unknown>;
	set(key: string, value: unknown): Promise<void>;
	delete(key: string): Promise<void>;
}

export interface LibrarySyncOptions
	extends Pick<
		HttpSyncOptions,
		"url" | "headers" | "fetch" | "pushDelay" | "pullInterval"
	> {
	host: LibraryHost;
	state: SyncState;
	/**
	 * For several on the same server, such as one for each kind of thing that
	 * can be synced or not: another name each. They share `state`. An item must
	 * not go from one to another. Default: `"index"`.
	 */
	name?: string;
	/** Seals what the server gets: see `createVaultCodec`. */
	codec?: BlockCodec;
	/**
	 * A block of a document was changed here and elsewhere. `"merge"`, the
	 * default, keeps both in the document; `"copy"` keeps the server's, after
	 * `host.conflict` got the document as it is here.
	 */
	conflicts?: "merge" | "copy";
	/**
	 * Both sides changed the same property: put the two together. `undefined`,
	 * and the default: one of them, as `mineWins` says.
	 */
	combine?: (
		name: string,
		base: unknown,
		mine: unknown,
		theirs: unknown,
	) => unknown;
	/** Both sides changed the same property: whether the local one stays. Default: the later `updatedAt`. */
	mineWins?: (
		mine: Record<string, unknown>,
		theirs: Record<string, unknown>,
	) => boolean;
	onStatus?: (status: SyncStatus, error: unknown) => void;
}

export interface OpenDocument {
	/** For the `sync` option of the editor. */
	readonly sync: SyncProvider;
	close(): void;
}

export interface LibrarySync {
	readonly status: SyncStatus;
	readonly error: unknown;
	/** Call after any change of the application's own to an item or a document. */
	changed(): void;
	/** Ask the server now, and send what is still to be sent. */
	sync(): Promise<void>;
	/**
	 * An editor is about to show this document. Call it before reading the
	 * text: from here until `close()` changes from elsewhere go to the editor,
	 * not to `host.put`.
	 */
	open(id: string): OpenDocument;
	destroy(): void;
}

type Props = Record<string, unknown>;

/** What the index has about an item: the `props` of its block. */
interface Entry {
	item: Props;
	/** The name of its document on the server, and its cursor when it was sent. */
	doc?: string;
	cursor?: string;
}

/** What both sides had when an item was last in step. */
interface Agreed {
	props: Props;
	doc?: string;
	/** Missing: not in the index yet. Empty: it is, but was never fetched. */
	cursor?: string;
	version?: string | number;
	/** The index was started over since. */
	unsure?: boolean;
}

interface Opened {
	store: SyncTarget | null;
	session: SyncSession | null;
	doc?: string;
	/** Written in since it was last in step. */
	dirty: boolean;
	relay(status: SyncStatus, error: unknown): void;
}

const INDEX = "index";
/** What is remembered: one value, as its parts are wrong without each other. */
const MEMORY = "library";
interface Memory {
	agreed: Map<string, Agreed>;
	gone: Set<string>;
	index: Block[];
}
const baseKey = (doc: string) => `base:${doc}`;
const REMEMBER_MS = 500;
/** Documents synced at the same time. */
/** An answer that took this long is not coming. */
const STUCK_MS = 10_000;
const AT_ONCE = 3;
/** Something is not as it was when a sync began: it is looked at again. */
const LEFT = new Error("Changed meanwhile");

const same = (a: unknown, b: unknown) =>
	a === b || canonicalJson(a ?? null) === canonicalJson(b ?? null);

/** The same, quicker: nearly all of them are, each time. */
function sameProps(a: Props, b: Props | undefined): boolean {
	if (a === b) return true;
	const names = Object.keys(a);
	return (
		b !== undefined &&
		names.length === Object.keys(b).length &&
		names.every((name) => name in b && same(a[name], b[name]))
	);
}

const laterWins = (mine: Props, theirs: Props) =>
	Number(mine.updatedAt ?? 0) > Number(theirs.updatedAt ?? 0);

const entryOf = (block: Block | undefined) =>
	block?.props as unknown as Entry | undefined;
const blockOf = (id: string, type: string, entry: Entry) =>
	({ id, type, props: entry }) as unknown as Block;

/** A part of what is remembered, that others do not touch. */
export const stateOf = (state: SyncState, name: string): SyncState => ({
	get: (key) => state.get(`${name}/${key}`),
	set: (key, value) => state.set(`${name}/${key}`, value),
	delete: (key) => state.delete(`${name}/${key}`),
});

/** The few records of a session's base, kept as one value. */
export function kvIn(state: SyncState, key: string, fresh = false): KVStore {
	type Stores = Record<string, Map<string, unknown>>;
	let loading: Promise<Stores> | null = fresh ? Promise.resolve({}) : null;
	const load = () => {
		loading ??= state.get(key).then((found) => (found as Stores) ?? {});
		return loading;
	};
	return {
		async transaction(_stores, mode, body) {
			const all = await load();
			const at = (store: string) => {
				all[store] ??= new Map();
				return all[store];
			};
			const tx: KVTransaction = {
				get: async <T>(store: string, name: string) =>
					at(store).get(name) as T | undefined,
				put: async (store, name, value) => void at(store).set(name, value),
				delete: async (store, name) => void at(store).delete(name),
				keys: async (store) => [...at(store).keys()],
			};
			const result = await body(tx);
			if (mode === "readwrite") await state.set(key, all);
			return result;
		},
	};
}

/**
 * Sync everything an application keeps, not only the document that is open:
 * with the same server as `createHttpSync`, which knows nothing but documents.
 *
 * One of them is the index: a block for each item, with its properties and the
 * name and cursor of its document. Asking for changes is one request for the
 * index. A document is sent before its item in the index says so, and fetched
 * when the index has another cursor than it was fetched with.
 *
 * An item that was removed on one side and changed on the other stays. Its
 * document is then sent under a new name: whoever removed it empties the old
 * one, now or whenever they are back.
 */
export function createLibrarySync(options: LibrarySyncOptions): LibrarySync {
	return new Library(options);
}

class Library implements LibrarySync {
	status: SyncStatus = "connecting";
	error: unknown = null;

	private readonly index = new BlockList([]);
	private session: SyncSession | null = null;
	private agreed = new Map<string, Agreed>();
	/** Names of documents to empty on the server, once the index is without them. */
	private gone = new Set<string>();
	/** Items whose documents are not in step. */
	private wanted = new Set<string>();
	private readonly opened = new Map<string, Opened>();
	/** What runs now, by item or by name of a document to empty. */
	private readonly tasks = new Map<string, Promise<void>>();
	/** Refused by the server as they are, and why. */
	private readonly refused = new Map<
		string,
		{ stamp: string; error: unknown }
	>();
	/** The index was fetched, and then compared. */
	private answered = false;
	private fetched = false;
	/** No use going on until the index was reached again. */
	private stopped: unknown = null;
	/** The application could not save: what is remembered would be wrong. */
	private broken: unknown = null;
	/**
	 * Counts the changes to what is remembered, those that are, and up to where
	 * they have to be before going on. The rest can wait: without it, only more
	 * is asked for after a restart.
	 */
	private changes = 0;
	private remembered = 0;
	private urgent = 0;
	private timer: ReturnType<typeof setTimeout> | null = null;
	/** What the application is saving. */
	private saving: Promise<void> = Promise.resolve();
	private asked = false;
	private destroyed = false;
	private readonly name: string;
	private readonly state: SyncState;
	private readonly mineWins: (mine: Props, theirs: Props) => boolean;
	private readonly ready: Promise<void>;

	constructor(private readonly options: LibrarySyncOptions) {
		this.name = options.name ?? INDEX;
		this.state =
			this.name === INDEX ? options.state : stateOf(options.state, this.name);
		this.mineWins = options.mineWins ?? laterWins;
		this.ready = this.start();
		this.ready.catch((error) => this.fail(error));
	}

	/* -------------------------------- public ------------------------------- */

	changed() {
		if (this.asked) return;
		this.asked = true;
		void this.ready.then(
			() => {
				this.asked = false;
				return this.step();
			},
			() => {},
		);
	}

	async sync() {
		// Somebody waits for this: not for one that will never be answered.
		dropRequests(STUCK_MS);
		await this.ready;
		this.refused.clear();
		this.stopped = null;
		await this.session?.pull();
		do {
			await this.step();
			for (const { session } of this.opened.values())
				await session?.flush().catch((error) => {
					if (error !== LEFT) throw error;
				});
			while (this.tasks.size) await Promise.all(this.tasks.values());
			// The index may have nothing to ask, and not notice.
			if (this.stopped) break;
			await this.step();
			await this.session?.flush();
			await this.step();
			if (this.changes !== this.remembered) await this.remember();
		} while (!this.idle());
		this.show();
		if (this.error) throw this.error;
	}

	open(id: string): OpenDocument {
		this.opened.get(id)?.session?.destroy();
		const listeners = new Set<(status: SyncStatus) => void>();
		const opened: Opened = {
			store: null,
			session: null,
			dirty: false,
			relay(status, error) {
				view.error = error;
				if (view.status === status) return;
				view.status = status;
				for (const listener of listeners) listener(status);
			},
		};
		const end = () => {
			opened.session?.destroy();
			opened.session = null;
			opened.store = null;
		};
		const view = {
			status: "connecting" as SyncStatus,
			error: null as unknown,
			get canWrite() {
				return opened.session?.canWrite ?? true;
			},
			get cursor() {
				return opened.session?.cursor ?? "";
			},
			get pending() {
				return opened.session?.pending ?? opened.dirty;
			},
			subscribe(listener: (status: SyncStatus) => void) {
				listeners.add(listener);
				return () => listeners.delete(listener);
			},
			pull: async () => opened.session?.pull(),
			flush: async () => opened.session?.flush(),
		};
		this.opened.set(id, opened);
		return {
			sync: {
				connect: (store) => {
					end();
					opened.store = store;
					const stop = store.subscribeChanges(({ origin }) => {
						if (origin !== "remote") opened.dirty = true;
					});
					this.changed();
					return Object.assign(view, {
						destroy() {
							stop();
							listeners.clear();
							if (opened.store === store) end();
						},
					});
				},
			},
			close: () => {
				end();
				if (this.opened.get(id) !== opened) return;
				this.opened.delete(id);
				// What it did not get to send.
				this.changed();
			},
		};
	}

	destroy() {
		this.destroyed = true;
		if (this.timer) clearTimeout(this.timer);
		this.session?.destroy();
		for (const { session } of this.opened.values()) session?.destroy();
	}

	/* ------------------------------- the index ------------------------------ */

	private async start() {
		const { state } = this;
		const { url, headers, fetch, codec, pushDelay, pullInterval } =
			this.options;
		const memory = (await state.get(MEMORY)) as Memory | undefined;
		if (this.destroyed) return;
		if (memory) {
			this.agreed = memory.agreed;
			this.gone = memory.gone;
			this.index.load(memory.index);
		}
		await this.step();
		if (this.destroyed) return;
		this.index.subscribeChanges(({ origin }) => {
			if (origin !== "edit") this.changed();
		});
		this.session = createHttpSync({
			url,
			headers,
			fetch,
			pushDelay,
			pullInterval,
			docId: this.name,
			codec,
			kv: kvIn(state, baseKey(INDEX)),
			initial: "merge",
			keepBase: true,
			persist: () => this.remember(),
			accept: (_, { reset, exists }) => {
				if (this.session?.cursor && (reset || !exists)) this.startOver(exists);
			},
			resolve: ({ id, server }, { mine, base }) => {
				// Removed here, changed elsewhere: it comes back.
				if (!mine) return "theirs";
				if (!("block" in server)) {
					// Changed here, removed elsewhere: it is new again.
					this.forget(id);
					return "theirs";
				}
				const my = entryOf(mine) as Entry;
				const their = entryOf(server.block) as Entry;
				const old = entryOf(base);
				if (my.doc && my.doc !== their.doc && my.doc !== old?.doc) {
					// Sent as new by both: into theirs, with the text from here.
					this.gone.add(my.doc);
					const agreed = this.agreed.get(id);
					if (agreed) this.agreed.set(id, { ...agreed, version: undefined });
					this.changes++;
				}
				const item = this.merge(old?.item, my.item, their.item);
				return blockOf(id, server.block.type, { ...their, item });
			},
		}).connect(this.index);
		this.session.subscribe((status) => {
			if (status === "synced") {
				this.answered = true;
				this.stopped = null;
				void this.step();
			} else this.show();
		});
	}

	/**
	 * The server's index is not the one from before: it was offline for longer
	 * than the server remembers removals, or the server lost data. Nothing is
	 * removed here for being missing there.
	 */
	private startOver(exists: boolean) {
		this.changes++;
		if (exists) {
			for (const [id, agreed] of this.agreed)
				if (!agreed.doc || agreed.cursor !== undefined)
					this.agreed.set(id, { ...agreed, unsure: true });
			return;
		}
		this.agreed.clear();
		this.gone.clear();
		this.index.load([]);
	}

	/** An item is as if it had never been synced; its document gets a new name. */
	private forget(id: string) {
		const doc = this.agreed.get(id)?.doc;
		if (doc) this.gone.add(doc);
		this.agreed.delete(id);
		this.changes++;
	}

	/** Property by property, the side that changed it since `base`. */
	private merge(base: Props | undefined, mine: Props, theirs: Props): Props {
		if (sameProps(mine, theirs)) return mine;
		const out: Props = {};
		const both = this.mineWins(mine, theirs) ? mine : theirs;
		for (const name of new Set([
			...Object.keys(mine),
			...Object.keys(theirs),
		])) {
			const [old, my, their] = [base?.[name], mine[name], theirs[name]];
			const value = same(my, old)
				? their
				: same(their, old) || same(my, their)
					? my
					: (this.options.combine?.(name, old, my, their) ?? both[name]);
			if (value !== undefined) out[name] = value;
		}
		return out;
	}

	/** Compare, remember what came of it, then sync the documents that need it. */
	private async step() {
		if (this.destroyed || this.broken) return;
		try {
			this.compare();
			if (this.urgent > this.remembered) await this.remember();
			else if (this.changes !== this.remembered) this.rememberLater();
		} catch (error) {
			this.fail(error);
			return;
		}
		this.pump();
		this.show();
	}

	/** All of it is written each time: not for every document of a long list. */
	private rememberLater() {
		this.timer ??= setTimeout(() => {
			this.timer = null;
			if (!this.destroyed) this.remember().catch((error) => this.fail(error));
		}, REMEMBER_MS);
	}

	private write(writing: Promise<void>) {
		this.saving = Promise.all([this.saving, writing]).then(() => {});
		this.saving.catch(() => {});
	}

	private async remember(): Promise<void> {
		// Not before the application has saved what this is about.
		let saving: Promise<void>;
		do {
			saving = this.saving;
			await saving;
		} while (saving !== this.saving);
		// The application may have given all of this up by now.
		if (this.destroyed) return;
		const changes = this.changes;
		await this.state.set(MEMORY, {
			agreed: new Map(this.agreed),
			gone: new Set(this.gone),
			index: this.index.state.blocks,
		} satisfies Memory);
		this.remembered = Math.max(this.remembered, changes);
	}

	/**
	 * Bring items, index and what was agreed last in line, all at once. What
	 * needs its document synced first is left for that.
	 */
	private compare() {
		const { state } = this;
		const { host } = this.options;
		const items = new Map(host.items().map((item) => [item.id, item]));
		const blocks = new Map(this.index.state.blocks.map((b) => [b.id, b]));
		const next = new Map(blocks);
		const removed: string[] = [];
		/** Items that got properties from elsewhere, and are in step otherwise. */
		const put: string[] = [];
		this.wanted = new Set();
		this.fetched = this.answered;
		const agree = (id: string, agreed: Agreed) => {
			this.agreed.set(id, agreed);
			this.changes++;
			return agreed;
		};
		const drop = (id: string) => {
			this.agreed.delete(id);
			this.changes++;
		};
		for (const block of blocks.values()) {
			// It came back.
			if (this.gone.delete(entryOf(block)?.doc ?? "")) this.changes++;
		}

		for (const id of new Set([
			...this.agreed.keys(),
			...items.keys(),
			...blocks.keys(),
		])) {
			const item = items.get(id);
			const block = blocks.get(id);
			const there = entryOf(block);
			let agreed = this.agreed.get(id);

			if (agreed?.unsure) {
				if (there) {
					// Cursors from before say nothing now: all is fetched again. The
					// server may have gone back to an older one: then put both together.
					const older = item && this.mineWins(item.props, there.item);
					agreed = agree(id, {
						props: {},
						doc: agreed.doc,
						cursor: agreed.doc && "",
						version: older ? undefined : agreed.version,
					});
				} else {
					drop(id);
					agreed = undefined;
				}
			}

			if (!item) {
				if (agreed) {
					drop(id);
					if (
						!there ||
						(there.doc === agreed.doc &&
							there.cursor === agreed.cursor &&
							sameProps(there.item, agreed.props))
					) {
						next.delete(id);
						if (agreed.doc) this.gone.add(agreed.doc);
						continue;
					}
					// Changed elsewhere since: it comes back.
				}
				if (there?.doc) this.wanted.add(id);
				else if (block && there) {
					this.write(host.put({ id, type: block.type, props: there.item }));
					agree(id, { props: there.item });
				}
				continue;
			}

			const hasDoc = item.version !== undefined;
			if (!block || !there) {
				if (agreed && (!hasDoc || agreed.cursor !== undefined)) {
					// Removed elsewhere. What was changed here since stays, as new.
					if (
						item.version === agreed.version &&
						sameProps(item.props, agreed.props)
					) {
						removed.push(id);
						drop(id);
						if (agreed.doc) void state.delete(baseKey(agreed.doc));
						continue;
					}
					this.forget(id);
					agreed = undefined;
				}
				if (hasDoc) {
					if (!agreed) {
						agree(id, { props: {}, doc: `${id}.${newId()}` });
						this.urgent = this.changes;
					}
					this.wanted.add(id);
				} else {
					next.set(id, blockOf(id, item.type, { item: item.props }));
					agree(id, { props: item.props });
				}
				continue;
			}

			if (hasDoc && there.doc) {
				if (agreed?.doc !== there.doc) {
					const sent = agreed?.cursor !== undefined;
					if (agreed?.doc && !sent) this.gone.add(agreed.doc);
					agreed = agree(id, {
						props: agreed?.props ?? {},
						doc: there.doc,
						cursor: "",
						version: sent ? agreed?.version : undefined,
					});
				}
				if (there.cursor !== agreed?.cursor) {
					// The properties come with the document.
					this.wanted.add(id);
					continue;
				}
			}
			const props = this.merge(agreed?.props, item.props, there.item);
			const clean = item.version === agreed?.version;
			if (!sameProps(props, item.props)) {
				this.write(host.put({ id, type: item.type, props }));
				if (clean && hasDoc) put.push(id);
			}
			if (!agreed || !sameProps(props, agreed.props))
				agree(id, { ...agreed, props });
			if (!sameProps(props, there.item))
				next.set(id, blockOf(id, block.type, { ...there, item: props }));
			if (hasDoc && !clean) this.wanted.add(id);
		}

		if (removed.length) this.write(host.remove(removed));
		if (put.length) {
			const versions = new Map(host.items().map((i) => [i.id, i.version]));
			for (const id of put) {
				const agreed = this.agreed.get(id) as Agreed;
				agree(id, { ...agreed, version: versions.get(id) });
			}
		}
		const list = [...next.values()];
		if (
			list.length !== blocks.size ||
			list.some((block) => blocks.get(block.id) !== block)
		)
			this.edit(list);
	}

	private edit(blocks: Block[]) {
		this.index.edit(blocks);
		this.changes++;
	}

	private item(id: string) {
		return this.options.host.items().find((item) => item.id === id);
	}

	private blockIn(id: string) {
		return this.index.state.blocks.find((block) => block.id === id);
	}

	private docOf(id: string): string | undefined {
		return entryOf(this.blockIn(id))?.doc ?? this.agreed.get(id)?.doc;
	}

	/* ------------------------------- documents ------------------------------ */

	private pump() {
		if (this.destroyed || this.broken || this.stopped || !this.fetched) return;
		// A name has to be remembered before anything is sent under it.
		if (this.urgent > this.remembered) return;
		for (const [id, opened] of this.opened)
			if (!this.tasks.has(id)) this.follow(id, opened);
		for (const id of this.wanted)
			if (!this.opened.has(id)) this.run(id, () => this.syncDocument(id));
		// Only once the server's index is without them.
		if (!this.session?.pending)
			for (const doc of this.gone) this.run(doc, () => this.empty(doc));
	}

	/** What a refused document is asked for again with: any change to it. */
	private stamp(key: string) {
		const cursor = entryOf(this.blockIn(key))?.cursor;
		return `${this.item(key)?.version} ${cursor}`;
	}

	private run(key: string, sync: () => Promise<void>) {
		if (this.tasks.size >= AT_ONCE || this.tasks.has(key)) return;
		const stamp = this.stamp(key);
		if (this.refused.get(key)?.stamp === stamp) return;
		const task = sync()
			.then(
				() => void this.refused.delete(key),
				(error) => {
					if (error === LEFT) return;
					const refused =
						error?.permanent ||
						(error instanceof HttpError &&
							error.status < 500 &&
							error.status !== 401 &&
							error.status !== 409);
					if (refused) this.refused.set(key, { stamp, error });
					// Not this document's fault: again when the server is back.
					else this.stopped = error;
				},
			)
			.then(() => {
				this.tasks.delete(key);
				return this.step();
			});
		this.tasks.set(key, task);
	}

	private connect(
		id: string,
		doc: string,
		store: SyncTarget,
		options: Pick<HttpSyncOptions, "initial" | "persist"> & { fresh: boolean },
	) {
		const { url, headers, fetch, codec, pushDelay, conflicts, host } =
			this.options;
		const copies = conflicts === "copy" && host.conflict;
		return createHttpSync({
			url,
			headers,
			fetch,
			codec,
			pushDelay,
			// The index tells when there is something.
			pullInterval: 0,
			docId: doc,
			kv: kvIn(this.state, baseKey(doc), options.fresh),
			initial: options.initial,
			persist: options.persist,
			...(copies && {
				beforeSettle: async (conflicts, blocks) => {
					const both = new Set(
						conflicts.flatMap((c) => (c.kind === "edit-edit" ? [c.id] : [])),
					);
					const changed = blocks.filter((block) => both.has(block.id));
					if (changed.length) await host.conflict?.(id, [...blocks], changed);
				},
				resolve: ({ kind }) => (kind === "edit-delete" ? "mine" : "theirs"),
			}),
			accept: async (changes, { reset, exists, cursor }) => {
				if (this.docOf(id) !== doc) throw LEFT;
				if (!this.agreed.get(id)?.cursor) {
					const there = entryOf(this.blockIn(id));
					// With the cursor it still has now, nobody ever wrote anything in it.
					if (!exists && there?.doc === doc && there.cursor !== cursor)
						throw new HttpError(404, "not-found", "The document is missing");
					return;
				}
				if (!reset && !changes.some((change) => "deleted" in change)) return;
				// Edited, or emptied because the item was removed elsewhere? The
				// index is always told first.
				await this.session?.pull();
				// The answer to a change that is still to be sent comes with sending it.
				await this.session?.flush();
				if (entryOf(this.blockIn(id))?.doc !== doc) throw LEFT;
			},
		}).connect(store);
	}

	/** Send and fetch a document that no editor has open. */
	private async syncDocument(id: string) {
		const { host } = this.options;
		const doc = this.docOf(id);
		if (!doc) return;
		const agreed = this.agreed.get(id);
		const item = this.item(id);
		let version = item?.version;
		const fresh = !agreed || agreed.cursor === "";
		// Nothing of its own here: just as it is on the server.
		const whole = fresh && (!item || version === agreed?.version);
		const list = new BlockList(whole ? [] : ((await host.read(id)) ?? []));
		let fetched = whole;
		list.subscribeChanges(() => {
			fetched = true;
		});
		const persist = async () => {
			if (!fetched) return;
			const now = this.item(id);
			const block = this.blockIn(id);
			const type = now?.type ?? block?.type;
			if (
				!type ||
				this.destroyed ||
				this.opened.has(id) ||
				now?.version !== version ||
				this.docOf(id) !== doc
			)
				throw LEFT;
			fetched = false;
			const there = entryOf(block)?.item;
			const props =
				now && there
					? this.merge(this.agreed.get(id)?.props, now.props, there)
					: (now?.props ?? there ?? {});
			this.write(host.put({ id, type, props }, list.state.blocks));
			version = this.item(id)?.version;
			await this.saving;
		};
		const initial = "merge";
		const session = this.connect(id, doc, list, { initial, persist, fresh });
		try {
			await session.flush();
		} finally {
			session.destroy();
		}
		if (!this.destroyed) this.agreeOn(id, doc, session.cursor, version);
	}

	/** Nobody has it in their index any more. */
	private async empty(doc: string) {
		const { state } = this;
		const { url, headers, fetch, codec } = this.options;
		const list = new BlockList([]);
		const session = createHttpSync({
			url,
			headers,
			fetch,
			codec,
			pullInterval: 0,
			docId: doc,
			kv: kvIn(state, baseKey(doc)),
			initial: "merge",
			resolve: () => "mine",
		}).connect(list);
		try {
			await session.flush();
			// What others had written in it.
			while (list.state.blocks.length && !this.destroyed) {
				list.edit([]);
				await session.flush();
			}
		} finally {
			session.destroy();
		}
		if (this.destroyed) return;
		this.gone.delete(doc);
		this.changes++;
		await state.delete(baseKey(doc));
	}

	/** Connect an open editor to the document it shows, which may become another. */
	private follow(id: string, opened: Opened) {
		const { store } = opened;
		const doc = this.docOf(id);
		const agreed = this.agreed.get(id);
		if (!store || !doc || !agreed) return;
		if (opened.session && opened.doc === doc) {
			if (entryOf(this.blockIn(id))?.cursor !== opened.session.cursor)
				void opened.session.pull();
			return;
		}
		const fresh = agreed.cursor === "";
		const whole =
			fresh && !opened.dirty && this.item(id)?.version === agreed.version;
		opened.session?.destroy();
		const session = this.connect(id, doc, store, {
			fresh,
			initial: whole ? "server" : "merge",
			persist: async () => this.options.host.save?.(id),
		});
		opened.session = session;
		opened.doc = doc;
		session.subscribe((status) => {
			if (session.error === LEFT) {
				session.destroy();
				opened.session = null;
				this.changed();
				return;
			}
			opened.relay(status, session.error);
			if (status === "synced")
				this.settled(id, opened, session).catch((error) => this.fail(error));
		});
	}

	/** The open editor and the server have the same. */
	private async settled(id: string, opened: Opened, session: SyncSession) {
		await this.options.host.save?.(id);
		// Written in meanwhile: this is called again after that was sent.
		if (session.pending || opened.session !== session || !opened.doc) return;
		opened.dirty = false;
		this.agreeOn(id, opened.doc, session.cursor, this.item(id)?.version);
		await this.step();
	}

	/** A document is in step: say so in the index. */
	private agreeOn(
		id: string,
		doc: string,
		cursor: string,
		version: Agreed["version"],
	) {
		const item = this.item(id);
		const agreed = this.agreed.get(id);
		const block = this.blockIn(id);
		const there = entryOf(block);
		if (!item || this.docOf(id) !== doc) return;
		// Removed elsewhere meanwhile.
		if (!there && agreed?.cursor !== undefined) return;
		if (there?.cursor !== cursor) {
			const type = block?.type ?? item.type;
			const next = blockOf(id, type, {
				item: there?.item ?? item.props,
				doc,
				cursor,
			});
			const { blocks } = this.index.state;
			this.edit(
				block ? blocks.map((b) => (b === block ? next : b)) : [...blocks, next],
			);
		} else if (agreed?.cursor === cursor && agreed.version === version) return;
		const props = there ? (agreed?.props ?? {}) : item.props;
		this.agreed.set(id, { props, doc, cursor, version });
		this.changes++;
	}

	/* -------------------------------- status ------------------------------- */

	/** There is nothing left to do, or no use trying. */
	private idle(): boolean {
		if (this.destroyed || this.broken || this.stopped) return true;
		if (this.session?.pending || this.changes !== this.remembered) return false;
		const open = (key: string) =>
			!this.opened.has(key) && this.refused.get(key)?.stamp !== this.stamp(key);
		return ![...this.wanted, ...this.gone].some(open) && !this.tasks.size;
	}

	/** Remembering would go wrong from here on: only a new start helps. */
	private fail(error: unknown) {
		if (this.destroyed || this.broken) return;
		console.error("yueditor sync:", error);
		this.broken = error;
		this.session?.destroy();
		for (const { session } of this.opened.values()) session?.destroy();
		this.show();
	}

	private show() {
		const [refused] = this.refused.values();
		const error =
			this.broken ??
			this.stopped ??
			this.session?.error ??
			refused?.error ??
			null;
		const status = this.session?.status ?? "connecting";
		if (error) {
			const lasting =
				this.broken ||
				error instanceof HttpError ||
				(error as { permanent?: boolean }).permanent;
			this.report(lasting ? "error" : "offline", error);
		} else this.report(this.tasks.size ? "syncing" : status);
	}

	private report(status: SyncStatus, error: unknown = null) {
		if (this.destroyed) return;
		if (this.status === status && this.error === error) return;
		this.status = status;
		this.error = error;
		this.options.onStatus?.(status, error);
	}
}
