/**
 * Proposed changes to a document, without a page: what differs between two
 * states of it, block by block, whether that still fits after the document
 * moved on, and the document with some of it done. The editor shows and decides
 * on them with `editor.review`. Runs anywhere.
 */
export {
	applyChanges,
	blockIdOf,
	fitChange,
	kindOf,
	makeChanges,
	type ReviewChange,
	type ReviewFit,
	type ReviewKind,
} from "./review/changes";
export { mergeBlock } from "./review/merge";
export { makeRecord } from "./review/record";
export type { ReviewRecord } from "./review/types";
export { keepIds } from "./source/align";
