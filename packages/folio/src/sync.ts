/**
 * Sync with a Yueditor document server core (`@yumg/yueditor-server`):
 *
 * ```ts
 * import { createHttpSync } from "@yumg/yueditor/sync";
 * createEditor(el, { storageKey: "post-42", sync: createHttpSync({ url: "/api/yueditor", docId: "post-42" }) });
 * ```
 */
export {
	type ConflictResolution,
	createHttpSync,
	type HttpSyncOptions,
	type SyncConflict,
	type SyncEnvironment,
	type SyncProvider,
	type SyncSession,
	type SyncStatus,
} from "./sync/http";
export type { Conflict, ConflictKind } from "./sync/protocol";
