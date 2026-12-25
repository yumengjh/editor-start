import { textOf } from "../model/inline";
import type { Block } from "../model/types";
import {
	canonicalizeBlock,
	canonicalJson,
	tableRows,
} from "../versions/canonical";
import type { BlockChange } from "../versions/diff";
import { createRestorePlan, type RestoreOp } from "../versions/restore";

const UNMATCHED = -1;
const MAX_LCS_PAIRS = 65_536;
const TEXT_SAMPLE_EDGE = 128;
const MIN_SIMILARITY = 0.4;

type TextAt = (index: number) => string;
type Pair = (before: number, after: number) => void;

function canonicalKey(block: Block): string {
	return canonicalJson(canonicalizeBlock(block));
}

function blockText(block: Block): string {
	if (block.type === "code" && typeof block.props.code === "string") {
		return block.props.code;
	}
	const rows = tableRows(block);
	if (rows) {
		return rows.map((row) => row.map(textOf).join("\t")).join("\n");
	}
	return textOf(block.content);
}

function unmatched(matches: Int32Array): number[] {
	const indices: number[] = [];
	for (let index = 0; index < matches.length; index++) {
		if (matches[index] === UNMATCHED) indices.push(index);
	}
	return indices;
}

function uniqueText(indices: readonly number[], textAt: TextAt) {
	const byText = new Map<string, number>();
	for (const index of indices) {
		const text = textAt(index);
		if (text) byText.set(text, byText.has(text) ? UNMATCHED : index);
	}
	return byText;
}

/** Visit unmatched intervals with the same bounding matches on both sides. */
function visitGaps(
	afterAtBefore: Int32Array,
	beforeAtAfter: Int32Array,
	visit: (
		beforeFrom: number,
		beforeTo: number,
		afterFrom: number,
		afterTo: number,
	) => void,
): void {
	const previousAfter = new Int32Array(beforeAtAfter.length + 1);
	let lastAfter = UNMATCHED;
	for (let after = 0; after < beforeAtAfter.length; after++) {
		if (beforeAtAfter[after] === UNMATCHED) continue;
		previousAfter[after] = lastAfter;
		lastAfter = after;
	}
	previousAfter[beforeAtAfter.length] = lastAfter;

	let beforeFrom = 0;
	let afterFrom = 0;
	for (let beforeTo = 0; beforeTo <= afterAtBefore.length; beforeTo++) {
		const afterTo =
			beforeTo === afterAtBefore.length
				? beforeAtAfter.length
				: afterAtBefore[beforeTo];
		if (afterTo === UNMATCHED) continue;
		if (
			beforeFrom < beforeTo &&
			afterFrom < afterTo &&
			previousAfter[afterTo] === afterFrom - 1
		) {
			visit(beforeFrom, beforeTo, afterFrom, afterTo);
		}
		beforeFrom = beforeTo + 1;
		afterFrom = afterTo + 1;
	}
}

/** Check that the parts account for the whole text, allowing boundary whitespace. */
function isSplit(
	whole: string,
	textAt: TextAt,
	from: number,
	to: number,
): boolean {
	const text = whole.trim();
	let offset = 0;
	for (let index = from; index < to; index++) {
		const part = textAt(index).trim();
		if (!part || !text.startsWith(part, offset)) return false;
		offset += part.length;
		while (offset < text.length && /\s/.test(text[offset])) offset++;
	}
	return offset === text.length;
}

interface TextProfile {
	type: string;
	sample: string;
	bigrams: Map<string, number>;
}

function textProfile(type: string, text: string): TextProfile {
	const sample =
		text.length > TEXT_SAMPLE_EDGE * 2
			? text.slice(0, TEXT_SAMPLE_EDGE) + text.slice(-TEXT_SAMPLE_EDGE)
			: text;
	const bigrams = new Map<string, number>();
	for (let end = 2; end <= sample.length; end++) {
		const gram = sample.slice(end - 2, end);
		bigrams.set(gram, (bigrams.get(gram) ?? 0) + 1);
	}
	return { type, sample, bigrams };
}

function similarity(before: TextProfile, after: TextProfile): number {
	if (before.type !== after.type || !before.sample || !after.sample) return 0;
	if (before.sample === after.sample) return 1;
	let shared = 0;
	for (const [gram, count] of before.bigrams) {
		shared += Math.min(count, after.bigrams.get(gram) ?? 0);
	}
	return shared > 0
		? (2 * shared) / (before.sample.length + after.sample.length - 2)
		: 0;
}

/** Find ordered compatible edits, using similarity to resolve ties. */
function matchSimilar(
	before: readonly Block[],
	parsed: readonly Block[],
	oldIndices: readonly number[],
	newIndices: readonly number[],
	oldText: TextAt,
	newText: TextAt,
	pair: Pair,
): void {
	const rows = oldIndices.length;
	const columns = newIndices.length;
	// Large windows keep anchors and exact matches. Uncertain pairs become
	// deletions and insertions, which still reproduce the parsed content.
	if (!rows || !columns || rows * columns > MAX_LCS_PAIRS) return;

	const oldProfiles = oldIndices.map((i) =>
		textProfile(before[i].type, oldText(i)),
	);
	const newProfiles = newIndices.map((i) =>
		textProfile(parsed[i].type, newText(i)),
	);
	const stride = columns + 1;
	const scores = new Float64Array((rows + 1) * stride);
	const paired = new Uint8Array(rows * columns);
	// One additional pair outweighs any possible change in summed similarity.
	const pairWeight = Math.min(rows, columns) + 1;
	for (let row = rows - 1; row >= 0; row--) {
		for (let column = columns - 1; column >= 0; column--) {
			const cell = row * stride + column;
			const skip = Math.max(scores[cell + stride], scores[cell + 1]);
			const quality = similarity(oldProfiles[row], newProfiles[column]);
			const take = scores[cell + stride + 1] + pairWeight + quality;
			if (quality >= MIN_SIMILARITY && take >= skip) {
				scores[cell] = take;
				paired[row * columns + column] = 1;
			} else {
				scores[cell] = skip;
			}
		}
	}
	let row = 0;
	let column = 0;
	while (row < rows && column < columns) {
		const cell = row * stride + column;
		if (paired[row * columns + column]) {
			pair(oldIndices[row++], newIndices[column++]);
		} else if (scores[cell + 1] >= scores[cell + stride]) {
			column++;
		} else {
			row++;
		}
	}
}

/**
 * Mark matched positions outside a longest increasing subsequence as moves.
 * Takes, for every position after, the one before (-1 for none).
 */
export function movedPositions(
	beforeAtAfter: Int32Array,
): Uint8Array | undefined {
	let last = UNMATCHED;
	let ordered = true;
	for (const before of beforeAtAfter) {
		if (before === UNMATCHED) continue;
		if (before < last) {
			ordered = false;
			break;
		}
		last = before;
	}
	if (ordered) return undefined;

	const tails: number[] = [];
	const previous = new Int32Array(beforeAtAfter.length);
	const moved = new Uint8Array(beforeAtAfter.length);
	for (let after = 0; after < beforeAtAfter.length; after++) {
		const before = beforeAtAfter[after];
		if (before === UNMATCHED) continue;
		let low = 0;
		let high = tails.length;
		while (low < high) {
			const middle = (low + high) >>> 1;
			if (beforeAtAfter[tails[middle]] < before) low = middle + 1;
			else high = middle;
		}
		previous[after] = low > 0 ? tails[low - 1] : UNMATCHED;
		tails[low] = after;
		moved[after] = 1;
	}
	for (
		let after = tails[tails.length - 1];
		after !== UNMATCHED;
		after = previous[after]
	) {
		moved[after] = 0;
	}
	return moved;
}

export interface SourceBlockReconciliation {
	blocks: Block[];
	plan: RestoreOp[];
}

/** Align a parsed source slice and anchor its operations in the full document. */
export function reconcileSourceBlocks(
	before: readonly Block[],
	parsed: readonly Block[],
	anchors: readonly { before: number; after: number }[],
	predecessor: Block | undefined,
): SourceBlockReconciliation {
	const afterAtBefore = new Int32Array(before.length).fill(UNMATCHED);
	const beforeAtAfter = new Int32Array(parsed.length).fill(UNMATCHED);
	const pair: Pair = (oldIndex, newIndex) => {
		afterAtBefore[oldIndex] = newIndex;
		beforeAtAfter[newIndex] = oldIndex;
	};

	// Unchanged raw spans determine identity even if their parsed props changed.
	for (const anchor of anchors) pair(anchor.before, anchor.after);
	const oldKeys = before.map(canonicalKey);
	const newKeys = parsed.map(canonicalKey);
	const exact = new Map<string, number[]>();
	for (let index = before.length - 1; index >= 0; index--) {
		if (afterAtBefore[index] !== UNMATCHED) continue;
		const key = oldKeys[index];
		const candidates = exact.get(key);
		if (candidates) candidates.push(index);
		else exact.set(key, [index]);
	}
	for (let index = 0; index < parsed.length; index++) {
		if (beforeAtAfter[index] !== UNMATCHED) continue;
		const match = exact.get(newKeys[index])?.pop();
		if (match !== undefined) pair(match, index);
	}

	const oldIndices = unmatched(afterAtBefore);
	const newIndices = unmatched(beforeAtAfter);
	if (oldIndices.length && newIndices.length) {
		const oldTexts: string[] = [];
		const newTexts: string[] = [];
		const oldText: TextAt = (i) => (oldTexts[i] ??= blockText(before[i]));
		const newText: TextAt = (i) => (newTexts[i] ??= blockText(parsed[i]));
		const oldByText = uniqueText(oldIndices, oldText);
		const newByText = uniqueText(newIndices, newText);
		for (const [text, oldIndex] of oldByText) {
			const newIndex = newByText.get(text);
			if (
				oldIndex !== UNMATCHED &&
				newIndex !== undefined &&
				newIndex !== UNMATCHED &&
				before[oldIndex].type !== parsed[newIndex].type
			) {
				pair(oldIndex, newIndex);
			}
		}

		visitGaps(
			afterAtBefore,
			beforeAtAfter,
			(oldFrom, oldTo, newFrom, newTo) => {
				if (before[oldFrom].type !== parsed[newFrom].type) return;
				const oldCount = oldTo - oldFrom;
				const newCount = newTo - newFrom;
				if (
					(oldCount === 1 &&
						newCount > 1 &&
						isSplit(oldText(oldFrom), newText, newFrom, newTo)) ||
					(newCount === 1 &&
						oldCount > 1 &&
						isSplit(newText(newFrom), oldText, oldFrom, oldTo))
				) {
					pair(oldFrom, newFrom);
				}
			},
		);

		matchSimilar(
			before,
			parsed,
			oldIndices.filter((i) => afterAtBefore[i] === UNMATCHED),
			newIndices.filter((i) => beforeAtAfter[i] === UNMATCHED),
			oldText,
			newText,
			pair,
		);

		visitGaps(
			afterAtBefore,
			beforeAtAfter,
			(oldFrom, oldTo, newFrom, newTo) => {
				if (oldTo - oldFrom !== 1 || newTo - newFrom !== 1) return;
				const old = before[oldFrom];
				const next = parsed[newFrom];
				if (
					old.type === next.type ||
					(old.content !== undefined &&
						next.content !== undefined &&
						oldText(oldFrom) === newText(newFrom))
				) {
					pair(oldFrom, newFrom);
				}
			},
		);
	}

	const moved = movedPositions(beforeAtAfter);
	const offset = predecessor ? 1 : 0;
	const changes: BlockChange[] = [];
	for (let index = 0; index < before.length; index++) {
		if (afterAtBefore[index] === UNMATCHED) {
			changes.push({
				kind: "removed",
				before: {
					id: before[index].id,
					index: index + offset,
					hash: oldKeys[index],
				},
			});
		}
	}
	const blocks = parsed.map((block, index) => {
		const oldIndex = beforeAtAfter[index];
		const hash = newKeys[index];
		if (oldIndex === UNMATCHED) {
			changes.push({
				kind: "added",
				after: { id: block.id, index: index + offset, hash },
			});
			return block;
		}
		const old = before[oldIndex];
		const id = old.id;
		const previousHash = oldKeys[oldIndex];
		if (previousHash === hash && !moved?.[index]) return old;
		const beforeLocation = { id, index: oldIndex + offset, hash: previousHash };
		const afterLocation = { id, index: index + offset, hash };
		if (previousHash !== hash) {
			changes.push({
				kind: "modified",
				before: beforeLocation,
				after: afterLocation,
				moved: Boolean(moved?.[index]),
			});
			return { ...block, id };
		}
		changes.push({
			kind: "moved",
			before: beforeLocation,
			after: afterLocation,
		});
		return old;
	});
	const plan = createRestorePlan(
		predecessor ? [predecessor, ...before] : before,
		predecessor ? [predecessor, ...blocks] : blocks,
		changes,
	);
	return { blocks, plan };
}

/**
 * A document that was written anew as a whole, with the ids of the blocks it is
 * recognizably made of. Without them all of it would count as changed.
 */
export function keepIds(
	before: readonly Block[],
	parsed: readonly Block[],
): Block[] {
	return reconcileSourceBlocks(before, parsed, [], undefined).blocks;
}
