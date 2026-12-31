/**
 * Changes to a document as an agent asks for them, in Markdown: done to its
 * blocks, so that whatever is not meant stays the same block. For servers and
 * plugins; runs anywhere. What comes of it goes to `editor.review`.
 */
export {
	type Amount,
	amountOf,
	type Passage,
	passagesOf,
} from "./edit/amount";
export {
	askBlocks,
	blockTools,
	type OfferedTool,
	pageTools,
	styleFields,
	type Told,
	taskRules,
} from "./edit/block-tools";
export {
	asPicture,
	FILE,
	FILES,
	forgiving,
	partsOf,
} from "./edit/blocks";
export {
	CONTEXT_LIMITS,
	CONTEXT_TOOLS,
	type ContextToolName,
	FEEDBACK_KINDS,
	type FeedbackKind,
	MEMORY_KINDS,
	type MemoryKind,
} from "./edit/context-tools";
export { type Cut, type CutArea, cutOf } from "./edit/cut";
export { type Edit, type Edited, type EditOptions, edit } from "./edit/edit";
export { type Look, Wrong } from "./edit/look";
export { isNameless } from "./edit/names";
export {
	OUTLINE_MOST,
	type Outlined,
	type OutlinedHeading,
	outlined,
} from "./edit/outline";
export {
	DOCUMENT_TOOLS,
	type DocumentTool,
	type DocumentToolName,
	type ToolSchema,
} from "./edit/tools";
export {
	type WordRule,
	type WordsFound,
	wordsFound,
} from "./edit/words";
export { type AtWords, follow, type PageWords } from "./layout/follow";
export {
	around,
	type Box,
	type Corner,
	type Covered,
	type Fit,
	type Found,
	isCorner,
	type Near,
	PageLayout,
	type PlacedBlock,
	type PlacedCell,
	type Side,
	WHERE,
	type Where,
} from "./layout/map";
export type { MeasureOptions } from "./layout/measure";
export { LayoutWords } from "./layout/words";
export type {
	PageBlock,
	PageMade,
	PageTool,
	ToolPage,
	ToolSkill,
} from "./model/pageTool";
export type { TaskRules } from "./model/schema";
export { type StickerProps, stickerProps } from "./model/sticker";
export { isLimit } from "./model/tidy";
