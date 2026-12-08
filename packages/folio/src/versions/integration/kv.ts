import { IndexedDBKV, type KVStore, MemoryKV } from "../store/kv";

export interface VersionDatabase {
	kv: KVStore;
	/** Whether versions outlive the page (IndexedDB) or not (memory). */
	persistent: boolean;
	close(): void;
}

/** The IndexedDB database that holds a storage key's versions. */
export const versionDatabaseName = (storageKey: string) =>
	`${storageKey}:versions:v1`;

/**
 * Versions of the document saved under `storageKey` live in IndexedDB; with
 * no key, or where IndexedDB is unavailable, they live in memory. Usable at
 * once: transactions wait for the database to open.
 */
export function openVersionDatabase(storageKey?: string): VersionDatabase {
	if (!storageKey || typeof indexedDB === "undefined")
		return { kv: new MemoryKV(), persistent: false, close() {} };
	const ready: Promise<KVStore & { close?(): void }> = IndexedDBKV.open(
		versionDatabaseName(storageKey),
	).catch(() => new MemoryKV());
	let closed = false;
	return {
		kv: {
			async transaction(stores, mode, run) {
				const kv = await ready;
				if (closed) throw new Error("Folio: the version database is closed");
				return kv.transaction(stores, mode, run);
			},
		},
		persistent: true,
		close() {
			closed = true;
			void ready.then((kv) => kv.close?.());
		},
	};
}
