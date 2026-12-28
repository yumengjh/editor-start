/**
 * Export and import: what an application needs to ask its own questions.
 *
 * ```ts
 * import { createTransfer, readArchive } from "@yumg/yueditor/transfer";
 * const transfer = createTransfer({ storage: editor.storage, plugins, documents: documentsOf(editor), t: editor.t });
 * const file = await transfer.pack({ password });
 * const archive = await readArchive(file, password);
 * await transfer.unpack(archive, { parts: { "agent/memory": "merge" } });
 * ```
 */
export {
	type Archive,
	type ArchivedDocument,
	type ArchivedVersion,
	ArchiveError,
	readArchive,
} from "./storage/archive";
export { documentsOf, settingsOf } from "./storage/fromEditor";
export type { RecordPart } from "./storage/parts";
export {
	copyId,
	createTransfer,
	type Difference,
	type DocumentSource,
	type FoundDocument,
	type FoundPart,
	type ImportChoice,
	type Imported,
	type ImportMode,
	type OwnPart,
	type PartInfo,
	type RecordSource,
	type SourceRecord,
	TEXT,
	type Transfer,
	type TransferOptions,
	VERSIONS,
} from "./storage/transfer";
