import {
	createEditorStorage,
	type EditorStorage,
	memoryDriver,
	type RecordQuery,
	type StorageDriver,
	type StoredRecord,
} from "./storage";

const RECORDS = "records";
const BY_DOC = "doc";

const resultOf = <T>(request: IDBRequest<T>) =>
	new Promise<T>((resolve, reject) => {
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});

/** All that begin with these: an array comes after any text. */
const from = (...parts: string[]) => IDBKeyRange.bound(parts, [...parts, []]);

function find(store: IDBObjectStore, { name, doc, key }: RecordQuery) {
	if (name === undefined)
		return doc === undefined ? store.getAll() : store.index(BY_DOC).getAll(doc);
	if (doc === undefined) return store.getAll(from(name));
	return store.getAll(
		key === undefined ? from(name, doc) : IDBKeyRange.only([name, doc, key]),
	);
}

/** One database for the records of all plugins and documents in this browser. */
export function browserDriver(name = "yueditor"): StorageDriver {
	/** Where IndexedDB cannot be opened, as in some private windows. */
	let instead: StorageDriver | undefined;
	let opening: Promise<IDBDatabase> | undefined;
	const open = () => {
		opening ??= new Promise<IDBDatabase>((resolve, reject) => {
			const request = indexedDB.open(name, 1);
			request.onupgradeneeded = () => {
				request.result
					.createObjectStore(RECORDS, { keyPath: ["name", "doc", "key"] })
					.createIndex(BY_DOC, "doc");
			};
			request.onerror = () => reject(request.error);
			request.onsuccess = () => {
				const database = request.result;
				const again = () => {
					opening = undefined;
				};
				// Phones close it while the page is in the background.
				database.onclose = again;
				database.onversionchange = () => {
					database.close();
					again();
				};
				resolve(database);
			};
		});
		return opening;
	};
	async function begin(mode: IDBTransactionMode) {
		const start = async () =>
			(await open()).transaction(RECORDS, mode, { durability: "strict" });
		try {
			return await start();
		} catch (error) {
			if (
				!(error instanceof DOMException && error.name === "InvalidStateError")
			)
				throw error;
			// It was closed, and nobody said so.
			opening = undefined;
			return start();
		}
	}
	async function reach(): Promise<StorageDriver | undefined> {
		if (instead) return instead;
		try {
			await open();
		} catch (error) {
			console.warn("[folio] Nothing is kept when the page closes:", error);
			instead = memoryDriver();
		}
		return instead;
	}

	const listeners = new Set<(records: StoredRecord[]) => void>();
	let channel: BroadcastChannel | undefined;
	/** One for both ways: it does not hear what it says itself. */
	const tabs = () => {
		if (channel || typeof BroadcastChannel === "undefined") return channel;
		channel = new BroadcastChannel(`${name}:records`);
		channel.onmessage = ({ data }: MessageEvent<StoredRecord[]>) => {
			for (const listener of [...listeners]) listener(data);
		};
		return channel;
	};
	return {
		async read(query) {
			const other = await reach();
			if (other) return other.read(query);
			const tx = await begin("readonly");
			return resultOf<StoredRecord[]>(find(tx.objectStore(RECORDS), query));
		},
		async write(records) {
			const other = await reach();
			if (other) return other.write(records);
			const tx = await begin("readwrite");
			await new Promise<void>((resolve, reject) => {
				tx.oncomplete = () => resolve();
				tx.onabort = () =>
					reject(tx.error ?? new DOMException("Aborted", "AbortError"));
				try {
					const store = tx.objectStore(RECORDS);
					for (const record of records)
						if (record.value === null)
							store.delete([record.name, record.doc, record.key]);
						else store.put(record);
					// The page may be about to close: do not wait for the answers.
					tx.commit?.();
				} catch (error) {
					// One that cannot be stored: then none of them is.
					tx.abort();
					reject(error);
				}
			});
			tabs()?.postMessage(records);
		},
		subscribe(listener) {
			tabs();
			listeners.add(listener);
			return () => void listeners.delete(listener);
		},
	};
}

let shared: EditorStorage | undefined;
/** What an editor uses without a `storage` option: the same one for the whole page. */
export function browserStorage(): EditorStorage {
	shared ??= createEditorStorage(
		typeof indexedDB === "undefined" ? memoryDriver() : browserDriver(),
		{ isLocal: true },
	);
	return shared;
}
