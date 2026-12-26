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
	asPicture,
	FILE,
	FILES,
	forgiving,
	isLimit,
	partsOf,
} from "./edit/blocks";
export { type Edit, type Edited, edit } from "./edit/edit";
export {
	DOCUMENT_TOOLS,
	type DocumentTool,
	type DocumentToolName,
	type ToolSchema,
} from "./edit/tools";
