/**
 * Sync with a Yueditor document server core (`@yumg/yueditor-server`):
 *
 * ```ts
 * import { createHttpSync } from "@yumg/yueditor/sync";
 * createEditor(el, { storageKey: "post-42", sync: createHttpSync({ url: "/api/yueditor", docId: "post-42" }) });
 * ```
 */
export type { Block } from "./model/types";
export {
	type ConflictResolution,
	type ConflictSides,
	createHttpSync,
	type HttpSyncOptions,
	type SyncConflict,
	type SyncEnvironment,
	type SyncProvider,
	type SyncSession,
	type SyncStatus,
	type SyncTarget,
} from "./sync/http";
export {
	createLibrarySync,
	type LibraryHost,
	type LibraryItem,
	type LibrarySync,
	type LibrarySyncOptions,
	type OpenDocument,
	type SyncState,
} from "./sync/library";
export type { Conflict, ConflictKind, RemoteChange } from "./sync/protocol";
export { HttpError } from "./sync/request";
export {
	type BlockCodec,
	changeVaultPassword,
	createVault,
	createVaultCodec,
	hasVault,
	openVault,
	VaultError,
	type VaultKeys,
	wrapKeysForAgent,
} from "./sync/vault";
export {
	createVersionSync,
	type VersionSync,
	type VersionSyncOptions,
} from "./sync/versionSync";
