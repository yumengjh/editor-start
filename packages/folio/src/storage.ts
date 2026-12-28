/**
 * Where the editor and its plugins keep things:
 *
 * ```ts
 * import { createEditorStorage } from "@yumg/yueditor/storage";
 * createEditor(el, { storageKey: "post-42", storage: createEditorStorage(driver) });
 * ```
 */
export { browserDriver, browserStorage } from "./storage/browser";
export type { DeviceStore } from "./storage/device";
export {
	type Change,
	type Collection,
	type CollectionOptions,
	createEditorStorage,
	type Database,
	type EditorStorage,
	type Entry,
	memoryDriver,
	type RecordQuery,
	type StorageDriver,
	type StoredRecord,
} from "./storage/storage";
export type { KVStore, KVTransaction } from "./versions/store/kv";
