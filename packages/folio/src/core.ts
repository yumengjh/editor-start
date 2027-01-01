/**
 * Framework-free core: document model, Markdown / HTML conversion, the
 * editor store with undo history, and editing commands. No React, no DOM
 * rendering — usable in Node, workers, or with your own view layer.
 */
import "./blocks/schemas";

export {
	type Align,
	CALLOUT_VARIANTS,
	type CalloutVariant,
	emptyTable,
	type TableProps,
} from "./blocks/schemas";
export {
	type BodyFont,
	BUILT_IN_FONTS,
	type BuiltInFont,
} from "./bodyFont";
export {
	createTranslator,
	type DeepPartial,
	en,
	type Messages,
	registerLocale,
	resolveLocale,
	type Translate,
	type TranslatorOptions,
	zh,
} from "./i18n";
export {
	countWords,
	type LineRange,
	parseMarkdown,
	parseWithMap,
	plainTextOf,
	serializeHtml,
	serializeMarkdown,
	serializeWithMap,
	toFencedJson,
} from "./markdown";
export { parseInline, serializeInline } from "./markdown/inline";
export {
	concatRuns,
	deleteRange,
	escapeHtml,
	fromText,
	insertText,
	lengthOf,
	normalize,
	runsToHtml,
	setMark,
	sliceRuns,
	textOf,
	toggleMark,
} from "./model/inline";
export { loadBlocks } from "./model/load";
export type { InlinePiece } from "./model/pieces";
export {
	allSchemas,
	type BlockSchema,
	createBlock,
	extendSchema,
	floats,
	getSchema,
	hasContent,
	indentOf,
	listOrdinals,
	type MarkdownBlockParser,
	newId,
	type ParseContext,
	pageClassOf,
	registerSchema,
	type SchemaExtension,
	type SerializeContext,
} from "./model/schema";
export { TABLE_BORDERS, type TableBorders } from "./model/table";
export * from "./model/types";
export { TEXT_WEIGHTS } from "./model/weight";
export {
	type BlockDefinition,
	type BlockExtension,
	type BlockLook,
	type BlockToolbar,
	type CopiedData,
	type DomBlockContext,
	type DomBlockInstance,
	type DomRender,
	type DomSlot,
	definePlugin,
	type FolioPlugin,
	type InputRule,
	installPlugin,
	type KeyCommand,
	type LoadingView,
	type PanelContext,
	type Pasted,
	type PastedData,
	type PasteTools,
	type PieceHandle,
	type Place,
	type PluginButton,
	type PluginPanel,
	type PluginPiece,
	type PluginSettings,
	type PluginSettingsChoice,
	type PluginSettingsLink,
	type PluginSlashItem,
	type SlotName,
} from "./plugin";
export type { AssistantService, Services } from "./services";
export * as commands from "./store/commands";
export type { DocStats, OutlineItem } from "./store/derived";
export { createStorage, type Storage } from "./store/persist";
export { applyBlockChanges, type RemoteBlockChange } from "./store/remote";
export type {
	BlockSelection,
	EditorSelection,
	TextPoint,
	TextSelection,
} from "./store/selection";
export {
	type ChangeOrigin,
	type CommitOptions,
	defaultSettings,
	type EditorChange,
	type EditorState,
	EditorStore,
	type Settings,
} from "./store/store";
