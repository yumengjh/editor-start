import { lengthOf } from "../../model/inline";
import type { Block } from "../../model/types";
import type { EditorChange } from "../../store/store";
import type { AutoVersionRunner } from "../store/autoRunner";

export type SafePointOperation = Parameters<
	AutoVersionRunner["beforeOperation"]
>[0];

/** The policy versions changes to more blocks than this before they apply. */
export const BULK_BLOCKS = 200;

/**
 * Blocks that differ between two snapshots, counted by identity after the
 * common prefix and suffix. Stops counting once `limit` is exceeded.
 */
export function changedBlocks(
	before: readonly Block[],
	after: readonly Block[],
	limit = Number.POSITIVE_INFINITY,
): number {
	if (before === after) return 0;
	const shorter = Math.min(before.length, after.length);
	let start = 0;
	while (start < shorter && before[start] === after[start]) start++;
	let endBefore = before.length;
	let endAfter = after.length;
	while (
		endBefore > start &&
		endAfter > start &&
		before[endBefore - 1] === after[endAfter - 1]
	) {
		endBefore--;
		endAfter--;
	}
	if (endBefore - start !== endAfter - start)
		return Math.max(endBefore - start, endAfter - start);
	// Same length: count the replaced blocks in between.
	let count = 0;
	for (let i = start; i < endBefore && count <= limit; i++)
		if (before[i] !== after[i]) count++;
	return count;
}

/** A document with nothing worth a version: only empty text blocks. */
export function isBlank(blocks: readonly Block[]): boolean {
	for (const block of blocks) {
		if (!Array.isArray(block.content) || lengthOf(block.content) > 0)
			return false;
	}
	return true;
}

/**
 * Whether a change replaced enough of the document to version the state
 * before it. Judged after the fact, from the change event and the blocks
 * before and after it: the store keeps snapshots immutable, so the previous
 * array is still the exact state before the change.
 */
export function dangerousOperation(
	change: EditorChange,
	before: readonly Block[],
	after: readonly Block[],
): SafePointOperation | undefined {
	if (change.origin === "load") return { kind: "import" };
	const blocks =
		change.blockIds && change.origin !== "source"
			? change.blockIds.length
			: changedBlocks(before, after, BULK_BLOCKS);
	if (blocks <= BULK_BLOCKS) return undefined;
	return change.origin === "source"
		? { kind: "source-sync", blocks }
		: { kind: "paste", blocks };
}
