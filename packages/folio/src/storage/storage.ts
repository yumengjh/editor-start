/**
 * One place for all that the editor and its plugins keep. A plugin says what
 * it is and whose: of a document or of the user, and whether it is a secret.
 * Where that ends up is the driver's business, so that a host can put it
 * elsewhere, sync it or back it up without knowing the plugins.
 * See docs/design/2026-12-28-storage.md.
 */
import { clone } from "../model/clone";
import { IndexedDBKV, type KVStore, MemoryKV } from "../versions/store/kv";
import { type DeviceStore, device } from "./device";

/** A record as a driver keeps it. */
export interface StoredRecord {
	/** Whose and what: "agent/marks". */
	name: string;
	/** The document it belongs to, and goes with; "" for all documents. */
	doc: string;
	key: string;
	/** When it was changed. Of two with the same name, doc and key the later one counts. */
	at: number;
	/** Whatever JSON can hold. Null: it was removed, or is to be. */
	value: unknown;
	/** A key or a password: never in a backup or a sync that did not ask for it. */
	secret?: true;
}

export interface RecordQuery {
	name?: string;
	doc?: string;
	/** Only with both of the others. */
	key?: string;
}

export type Database = KVStore & { close?(): void };

/** Where things are kept. This is all that a host writes to keep them elsewhere. */
export interface StorageDriver {
	/** Those that match all that is asked for, in any order. */
	read(query: RecordQuery): Promise<StoredRecord[]>;
	/**
	 * All of them or none, in the order of the calls. Without a value: remove
	 * it. Rejects where there is no room.
	 */
	write(records: readonly StoredRecord[]): Promise<void>;
	/** Told of what was changed by others: another tab, a sync. */
	subscribe?(listener: (records: StoredRecord[]) => void): () => void;
	/**
	 * For what is large and changed a little at a time: the document, its
	 * versions and what its sync remembers. It has the stores "catalog",
	 * "versions", "nodes" and "blocks". Default: IndexedDB in this browser.
	 */
	database?(name: string): Promise<Database>;
}

export interface Entry<T> {
	key: string;
	value: T;
	at: number;
}
/** Null: it was removed. */
export type Change<T> = Entry<T | null>;

export interface CollectionOptions<T> {
	/** The document it belongs to: its `storageKey`. Without one, for all of them. */
	doc?: string;
	secret?: boolean;
	/**
	 * What is there can be of another version, or broken. Return what it is
	 * today, or null to leave it out; it is not removed.
	 */
	read?(value: unknown, key: string): T | null;
}

/** Things of one kind, each a record of its own: two tabs do not overwrite each other. */
export interface Collection<T> {
	/** By key. */
	all(): Promise<Entry<T>[]>;
	get(key: string): Promise<T | null>;
	/** All of them or none. Rejects where there is no room. */
	put(...entries: { key: string; value: T; at?: number }[]): Promise<void>;
	remove(...keys: string[]): Promise<void>;
	/** Told of what was changed elsewhere, not through this object. */
	subscribe(listener: (changes: Change<T>[]) => void): () => void;
}

export interface EditorStorage {
	/** Kept in this browser, and nowhere else. */
	readonly isLocal: boolean;
	/** `name`: the plugin's and what it is, "agent/marks". */
	collection<T>(name: string, options?: CollectionOptions<T>): Collection<T>;
	/** Small things of this device, there at once. */
	readonly device: DeviceStore;
	database(name: string): Promise<Database>;
	/** What there is, of all plugins, for a backup or a sync. No secrets, unless asked for. */
	records(query?: RecordQuery & { secrets?: boolean }): Promise<StoredRecord[]>;
	/**
	 * Takes in records from elsewhere, also removed ones: those that are later
	 * than what is here. Returns them.
	 */
	merge(records: readonly StoredRecord[]): Promise<StoredRecord[]>;
	/** Told of every change, made here or elsewhere. No secrets. */
	subscribe(listener: (records: StoredRecord[]) => void): () => void;
	/**
	 * The document is gone for good: so are its records. Its text and its
	 * versions are not among them.
	 */
	forgetDocument(doc: string): Promise<void>;
}

export const NAME = /^[a-z][\w-]*\/[a-z][\w-]*$/i;

/** Which of two records of the same thing counts: the same one everywhere. */
export function isLater(a: StoredRecord, b: StoredRecord): boolean {
	if (a.at !== b.at) return a.at > b.at;
	return JSON.stringify(a.value) > JSON.stringify(b.value);
}
export const idOf = ({ name, doc, key }: StoredRecord) =>
	JSON.stringify([name, doc, key]);

export function createEditorStorage(
	driver: StorageDriver,
	{ isLocal = false } = {},
): EditorStorage {
	/** `by`: who made the change, and knows of it. */
	type Listener = (records: StoredRecord[], by?: object) => void;
	const listeners = new Set<Listener>();
	const tell = (records: StoredRecord[], by?: object) => {
		if (records.length)
			for (const listener of [...listeners]) listener(records, by);
	};
	let stop: (() => void) | undefined;
	function listen(listener: Listener): () => void {
		if (!listeners.size) stop = driver.subscribe?.((records) => tell(records));
		listeners.add(listener);
		return () => {
			if (!listeners.delete(listener) || listeners.size) return;
			stop?.();
			stop = undefined;
		};
	}
	async function write(records: StoredRecord[], by?: object) {
		if (!records.length) return;
		await driver.write(records);
		tell(records, by);
	}

	return {
		isLocal,
		device,
		collection<T>(name: string, options: CollectionOptions<T> = {}) {
			if (!NAME.test(name))
				throw new Error(`Folio: "${name}" is no name like "plugin/things"`);
			const { doc = "", secret } = options;
			const check = options.read ?? ((value: unknown) => value as T);
			/** Later than what is known of it, also after a clock that was ahead. */
			const seen = new Map<string, number>();
			const next = (key: string) =>
				Math.max(Date.now(), (seen.get(key) ?? 0) + 1);
			const see = ({ key, at }: { key: string; at: number }) =>
				seen.set(key, Math.max(at, seen.get(key) ?? 0));
			const recordOf = (key: string, at: number, value: T | null) => {
				see({ key, at });
				const record: StoredRecord = { name, doc, key, at, value };
				return secret ? { ...record, secret: true as const } : record;
			};
			const read = async (key?: string) => {
				const query = key === undefined ? { name, doc } : { name, doc, key };
				return (await driver.read(query)).flatMap((record): Entry<T>[] => {
					see(record);
					const value = check(record.value, record.key);
					return value === null
						? []
						: [{ key: record.key, at: record.at, value }];
				});
			};
			const collection: Collection<T> = {
				all: async () =>
					(await read()).sort((a, b) => (a.key < b.key ? -1 : 1)),
				get: async (key) => (await read(key))[0]?.value ?? null,
				put: (...entries) =>
					write(
						entries.map(({ key, value, at = next(key) }) =>
							recordOf(key, at, value),
						),
						collection,
					),
				remove: (...keys) =>
					write(
						keys.map((key) => recordOf(key, next(key), null)),
						collection,
					),
				subscribe: (listener) =>
					listen((records, by) => {
						if (by === collection) return;
						const changes = records.flatMap((record): Change<T>[] => {
							if (record.name !== name || record.doc !== doc) return [];
							see(record);
							const { key, at } = record;
							if (record.value === null) return [{ key, at, value: null }];
							const value = check(record.value, key);
							return value === null ? [] : [{ key, at, value }];
						});
						if (changes.length) listener(changes);
					}),
			};
			return collection;
		},
		database: (name) =>
			driver.database ? driver.database(name) : IndexedDBKV.open(name),
		async records({ secrets = false, ...query } = {}) {
			const found = await driver.read(query);
			return secrets ? found : found.filter(({ secret }) => !secret);
		},
		async merge(records) {
			const here = new Map<string, StoredRecord>();
			for (const name of new Set(records.map((record) => record.name)))
				for (const record of await driver.read({ name }))
					here.set(idOf(record), record);
			const taken = new Map<string, StoredRecord>();
			for (const record of records) {
				const id = idOf(record);
				const old = taken.get(id) ?? here.get(id);
				if (old ? isLater(record, old) : record.value !== null)
					taken.set(id, record);
			}
			const all = [...taken.values()];
			await write(all);
			return all;
		},
		subscribe: (listener) =>
			listen((records) => {
				const open = records.filter(({ secret }) => !secret);
				if (open.length) listener(open);
			}),
		async forgetDocument(doc) {
			if (!doc) return;
			const at = Date.now();
			await write(
				(await driver.read({ doc })).map((record) => ({
					...record,
					at: Math.max(at, record.at + 1),
					value: null,
				})),
			);
		},
	};
}

/** Until the page closes: for tests, and where a browser keeps nothing. */
export function memoryDriver(): StorageDriver {
	const all = new Map<string, StoredRecord>();
	const databases = new Map<string, MemoryKV>();
	return {
		async database(name) {
			const found = databases.get(name) ?? new MemoryKV();
			databases.set(name, found);
			return found;
		},
		read: async ({ name, doc, key }) =>
			clone(
				[...all.values()].filter(
					(record) =>
						(name === undefined || record.name === name) &&
						(doc === undefined || record.doc === doc) &&
						(key === undefined || record.key === key),
				),
			),
		async write(records) {
			for (const record of clone([...records]))
				if (record.value === null) all.delete(idOf(record));
				else all.set(idOf(record), record);
		},
	};
}
