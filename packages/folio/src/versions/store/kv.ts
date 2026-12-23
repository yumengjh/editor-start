import { clone } from "../../model/clone";

export const VERSION_STORES = [
	"catalog",
	"versions",
	"nodes",
	"blocks",
] as const;

export interface KVTransaction {
	get<T>(store: string, key: string): Promise<T | undefined>;
	put<T>(store: string, key: string, value: T): Promise<void>;
	delete(store: string, key: string): Promise<void>;
	/** Returns keys in ascending string order. */
	keys(store: string): Promise<string[]>;
}

export interface KVStore {
	/** Use the transaction within the callback and await only KV operations. */
	transaction<T>(
		stores: readonly string[],
		mode: "readonly" | "readwrite",
		run: (tx: KVTransaction) => Promise<T>,
	): Promise<T>;
}

const DELETED = Symbol("deleted key");

interface TransactionStore {
	committed: Map<string, unknown>;
	pending?: Map<string, unknown>;
}

export class MemoryKV implements KVStore {
	readonly #stores: Map<string, Map<string, unknown>>;
	#tail = Promise.resolve();

	constructor(stores: readonly string[] = VERSION_STORES) {
		this.#stores = new Map(stores.map((name) => [name, new Map()]));
	}

	async transaction<T>(
		stores: readonly string[],
		mode: "readonly" | "readwrite",
		run: (tx: KVTransaction) => Promise<T>,
	): Promise<T> {
		if (stores.length === 0) {
			throw new DOMException("Empty transaction scope", "InvalidAccessError");
		}
		const scope = new Map<string, TransactionStore>();
		for (const name of stores) {
			const committed = this.#stores.get(name);
			if (!committed) {
				throw new DOMException(`Unknown store: ${name}`, "NotFoundError");
			}
			scope.set(name, { committed });
		}

		const transaction = this.#tail.then(async () => {
			let active = true;
			function getStore(name: string): TransactionStore {
				if (!active) {
					throw new DOMException(
						"Transaction has finished",
						"TransactionInactiveError",
					);
				}
				const store = scope.get(name);
				if (!store) {
					throw new DOMException(
						`Store outside scope: ${name}`,
						"NotFoundError",
					);
				}
				return store;
			}
			function writes(name: string): Map<string, unknown> {
				const store = getStore(name);
				if (mode === "readonly") {
					throw new DOMException("Transaction is read-only", "ReadOnlyError");
				}
				store.pending ??= new Map();
				return store.pending;
			}

			try {
				const result = await run({
					async get<T>(store: string, key: string) {
						const { committed, pending } = getStore(store);
						const changed = pending?.get(key);
						const value =
							changed !== undefined || pending?.has(key)
								? changed
								: committed.get(key);
						if (value === undefined || value === DELETED) return undefined;
						return clone(value) as T;
					},
					async put<T>(store: string, key: string, value: T) {
						writes(store).set(key, clone(value));
					},
					async delete(store, key) {
						writes(store).set(key, DELETED);
					},
					async keys(store) {
						const { committed, pending } = getStore(store);
						const keys: string[] = [];
						for (const key of committed.keys()) {
							if (pending?.get(key) !== DELETED) keys.push(key);
						}
						if (pending) {
							for (const [key, value] of pending) {
								if (value !== DELETED && !committed.has(key)) keys.push(key);
							}
						}
						return keys.sort();
					},
				});
				for (const { committed, pending } of scope.values()) {
					if (!pending) continue;
					for (const [key, value] of pending) {
						if (value === DELETED) committed.delete(key);
						else committed.set(key, value);
					}
				}
				return result;
			} finally {
				active = false;
			}
		});
		this.#tail = transaction.then(
			() => undefined,
			() => undefined,
		);
		return transaction;
	}
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
	return new Promise<T>((resolve, reject) => {
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
}

export class IndexedDBKV implements KVStore {
	readonly #database: IDBDatabase;

	private constructor(database: IDBDatabase) {
		this.#database = database;
	}

	static async open(name: string): Promise<IndexedDBKV> {
		const request = indexedDB.open(name, 1);
		request.onupgradeneeded = () => {
			const database = request.result;
			for (const store of VERSION_STORES) database.createObjectStore(store);
		};
		const database = await requestResult(request);
		database.onversionchange = () => database.close();
		return new IndexedDBKV(database);
	}

	close(): void {
		this.#database.close();
	}

	async transaction<T>(
		stores: readonly string[],
		mode: "readonly" | "readwrite",
		run: (tx: KVTransaction) => Promise<T>,
	): Promise<T> {
		const native = this.#database.transaction(
			[...stores],
			mode,
			mode === "readwrite" ? { durability: "strict" } : undefined,
		);
		const completed = new Promise<DOMException | null>((resolve) => {
			native.oncomplete = () => resolve(null);
			native.onabort = () => {
				resolve(
					native.error ?? new DOMException("Transaction aborted", "AbortError"),
				);
			};
		});

		let result: T;
		try {
			result = await run({
				async get<T>(store: string, key: string) {
					const request = native.objectStore(store).get(key);
					return requestResult<T | undefined>(request);
				},
				async put<T>(store: string, key: string, value: T) {
					await requestResult(native.objectStore(store).put(value, key));
				},
				async delete(store, key) {
					await requestResult(native.objectStore(store).delete(key));
				},
				async keys(store) {
					const keys = await requestResult(
						native.objectStore(store).getAllKeys(),
					);
					return keys as string[];
				},
			});
		} catch (error) {
			try {
				native.abort();
			} catch {
				// IndexedDB may have already aborted on a request error.
			}
			await completed;
			throw error;
		}
		const error = await completed;
		if (error) throw error;
		return result;
	}
}
