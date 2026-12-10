import { type LineRange, parseWithMap } from "../markdown";
import { indentOf, isListBlock } from "../model/schema";
import type { Block } from "../model/types";
import { canonicalizeBlock, canonicalJson } from "../versions/canonical";
import type { RestoreOp } from "../versions/restore";
import { reconcileSourceBlocks } from "./align";
import {
	countNewlines,
	indexLines,
	lineAtOffset,
	type StyleFence,
	sourceLine,
	spliceLineStarts,
	spliceStyleFences,
	styleFenceAt,
	styleFences,
} from "./lineIndex";
import { SourceText } from "./text";

export interface SourceEdit {
	/** UTF-16 offsets in the previous Markdown, with an exclusive end. */
	from: number;
	to: number;
	insert: string;
}

interface SourceMap<Text = string> {
	readonly markdown: Text;
	readonly ranges: readonly LineRange[];
}

interface SourceIndex<Text> extends SourceMap<Text> {
	readonly blocks: readonly Block[];
	readonly lineStarts: Uint32Array;
	readonly styleFences: readonly StyleFence[];
	readonly lfCount: number;
}

export type SourceSnapshot = SourceIndex<string>;
export type IndexedSource = SourceIndex<SourceText>;

type SourceResult<Text> =
	| { deferred: true; markdown: Text }
	| (SourceIndex<Text> & {
			deferred: false;
			plan: RestoreOp[];
			/** Half-open range of old block indices considered for reparsing. */
			affected: { from: number; to: number };
	  });

export type SourceUpdate = SourceResult<string>;

export function partitionSource(source: SourceSnapshot): IndexedSource {
	return { ...source, markdown: SourceText.from(source.markdown) };
}

/** Index the serialized or parsed source once. Successful edits carry the next index. */
export function prepareSource(
	blocks: readonly Block[],
	map: SourceMap,
): SourceSnapshot {
	if (blocks.length !== map.ranges.length)
		throw new RangeError("Source ranges must match block order");
	const lineStarts = indexLines(map.markdown);
	return {
		blocks,
		...map,
		lineStarts,
		styleFences: styleFences(map.markdown, lineStarts),
		lfCount: countNewlines(map.markdown),
	};
}

function rangeAtOrAfter(
	ranges: readonly LineRange[],
	line: number,
	edge: "from" | "to",
): number {
	let low = 0;
	let high = ranges.length;
	while (low < high) {
		const mid = (low + high) >>> 1;
		if (ranges[mid][edge] < line) low = mid + 1;
		else high = mid;
	}
	return low;
}

function windowStart(source: IndexedSource, line: number): number {
	const { blocks, ranges } = source;
	let from = Math.max(0, rangeAtOrAfter(ranges, line, "to") - 1);
	while (from > 0) {
		// A root item rebuilds the parser's nesting stack for the lines after it.
		while (from > 0 && isListBlock(blocks[from]) && indentOf(blocks[from]) > 0)
			from--;
		const fence = styleFenceAt(source.styleFences, ranges[from].from);
		if (!fence) break;
		const opening = rangeAtOrAfter(ranges, fence.from, "to");
		if (opening >= from) break;
		from = opening;
	}
	return from;
}

function windowEnd(source: IndexedSource, right: number): number {
	const { blocks, ranges } = source;
	while (right < blocks.length) {
		const fence = styleFenceAt(source.styleFences, ranges[right].from);
		if (fence) {
			right = rangeAtOrAfter(ranges, fence.to, "from");
			continue;
		}
		const guard = blocks[right - 1];
		if (!isListBlock(guard) || indentOf(guard) === 0) break;
		right++;
	}
	return right;
}

interface SourceWindow {
	markdown: string;
	lineStarts: Uint32Array;
	blocks: Block[];
	ranges: LineRange[];
	styleFences: StyleFence[];
}

function parseWindow(markdown: string): SourceWindow {
	const lineStarts = indexLines(markdown);
	return {
		markdown,
		lineStarts,
		...parseWithMap(markdown),
		styleFences: styleFences(markdown, lineStarts),
	};
}

/** Starting inside a numbered run can introduce a synthetic `start` prop. */
function inheritListContext(
	source: IndexedSource,
	from: number,
	local: SourceWindow,
): void {
	const old = source.blocks[from];
	const first = local.blocks[0];
	if (
		from === 0 ||
		old.type !== "numbered" ||
		first?.type !== "numbered" ||
		!isListBlock(source.blocks[from - 1]) ||
		local.ranges[0].from !== 0
	)
		return;
	const before = sourceLine(
		source.markdown,
		source.lineStarts,
		source.ranges[from].from,
	);
	const after = sourceLine(local.markdown, local.lineStarts, 0);
	if (before !== after || !/^ *\d{1,9}[.)](?:[ \t]|$)/.test(before)) return;
	if (old.props.start === undefined) delete first.props.start;
	else first.props.start = old.props.start;
}

function unclosedCode(
	local: SourceWindow,
): { offset: number; close: RegExp } | undefined {
	if (local.blocks.at(-1)?.type !== "code") return;
	const range = local.ranges[local.ranges.length - 1];
	const opening = sourceLine(
		local.markdown,
		local.lineStarts,
		range.from,
	).match(/^ {0,3}(`{3,}|~{3,})[ \t]*([^\s`]*)[^`]*$/)?.[1];
	if (!opening) return;
	const close = new RegExp(`^ {0,3}${opening[0]}{${opening.length},}[ \\t]*$`);
	if (
		range.from === range.to ||
		!close.test(sourceLine(local.markdown, local.lineStarts, range.to))
	) {
		return { offset: local.lineStarts[range.from], close };
	}
}

function closingLine(
	source: IndexedSource,
	start: number,
	close: RegExp,
): number {
	for (let line = start; line < source.lineStarts.length; line++) {
		let offset = source.lineStarts[line];
		for (
			let spaces = 0;
			spaces < 3 && source.markdown.charCodeAt(offset) === 32;
			spaces++
		)
			offset++;
		const marker = source.markdown.charCodeAt(offset);
		if (marker !== 96 && marker !== 126) continue;
		if (close.test(sourceLine(source.markdown, source.lineStarts, line)))
			return line;
	}
	return -1;
}

function swallowedBlocks(
	source: IndexedSource,
	edit: SourceEdit,
	openingOffset: number,
): number {
	const { markdown, ranges, lineStarts } = source;
	const deletedStartLine = lineAtOffset(lineStarts, edit.from);
	const deletedEndLine = lineAtOffset(lineStarts, edit.to);
	const oldOpening =
		openingOffset < edit.from
			? openingOffset
			: openingOffset < edit.from + edit.insert.length
				? edit.from
				: openingOffset - edit.insert.length + edit.to - edit.from;
	const first = rangeAtOrAfter(
		ranges,
		lineAtOffset(lineStarts, oldOpening),
		"to",
	);
	const deletedFrom = rangeAtOrAfter(
		ranges,
		deletedStartLine + Number(lineStarts[deletedStartLine] < edit.from),
		"from",
	);
	const deletionReachesEof = edit.to === markdown.length;
	const deletedTo = deletionReachesEof
		? ranges.length
		: rangeAtOrAfter(ranges, deletedEndLine, "to");
	return (
		ranges.length -
		first -
		Math.max(0, deletedTo - Math.max(deletedFrom, first))
	);
}

function stableRightGuard(
	source: IndexedSource,
	oldIndex: number,
	local: SourceWindow,
	start: number,
	edit: SourceEdit,
	characterDelta: number,
): boolean {
	const last = local.ranges.at(-1);
	if (!last || local.styleFences.at(-1)?.to === Infinity) return false;
	const { from, to } = source.ranges[oldIndex];
	const oldStart = source.lineStarts[from];
	if (
		oldStart < edit.to ||
		start + local.lineStarts[last.from] !== oldStart + characterDelta
	)
		return false;
	const oldEnd = source.lineStarts[to + 1] ?? source.markdown.length;
	const localEnd = local.lineStarts[last.to + 1] ?? local.markdown.length;
	if (start + localEnd !== oldEnd + characterDelta) return false;
	return (
		canonicalJson(canonicalizeBlock(local.blocks[local.blocks.length - 1])) ===
		canonicalJson(canonicalizeBlock(source.blocks[oldIndex]))
	);
}

function spanAnchors(
	source: IndexedSource,
	from: number,
	to: number,
	local: SourceWindow,
	start: number,
	edit: SourceEdit,
	characterDelta: number,
): { before: number; after: number }[] {
	const oldSpans = new Map<number, { index: number; end: number }>();
	for (let index = from; index < to; index++) {
		const range = source.ranges[index];
		const begin = source.lineStarts[range.from];
		const end = source.lineStarts[range.to + 1] ?? source.markdown.length;
		if (end <= edit.from) oldSpans.set(begin, { index, end });
		else if (begin >= edit.to)
			oldSpans.set(begin + characterDelta, {
				index,
				end: end + characterDelta,
			});
	}
	const anchors: { before: number; after: number }[] = [];
	for (let index = 0; index < local.ranges.length; index++) {
		const range = local.ranges[index];
		const old = oldSpans.get(start + local.lineStarts[range.from]);
		if (
			old &&
			old.end ===
				start + (local.lineStarts[range.to + 1] ?? local.markdown.length)
		) {
			anchors.push({ before: old.index - from, after: index });
			oldSpans.delete(start + local.lineStarts[range.from]);
		}
	}
	return anchors;
}

/** Keep untouched records and replace only the contiguous edited window. */
function replaceRange<T>(
	old: readonly T[],
	from: number,
	to: number,
	added: readonly T[],
): T[] {
	if (to - from === added.length) {
		const next = old.slice();
		for (let i = 0; i < added.length; i++) next[from + i] = added[i];
		return next;
	}
	const next = new Array<T>(old.length - (to - from) + added.length);
	for (let i = 0; i < from; i++) next[i] = old[i];
	for (let i = 0; i < added.length; i++) next[from + i] = added[i];
	for (let i = to; i < old.length; i++)
		next[i - to + from + added.length] = old[i];
	return next;
}

/** Reparse one source edit and generate an ordered, forward transaction. */
export function applySourceEdit(
	source: SourceSnapshot,
	edit: SourceEdit,
): SourceUpdate {
	const result = applyIndexedSourceEdit(partitionSource(source), edit);
	return { ...result, markdown: result.markdown.slice(0) };
}

/** Reparse an edit without materializing the rest of the source text. */
export function applyIndexedSourceEdit(
	source: IndexedSource,
	edit: SourceEdit,
): SourceResult<SourceText> {
	const { blocks, markdown, ranges, lineStarts } = source;
	if (
		!Number.isInteger(edit.from) ||
		!Number.isInteger(edit.to) ||
		edit.from < 0 ||
		edit.from > edit.to ||
		edit.to > markdown.length
	)
		throw new RangeError("Invalid source edit");
	const removed = markdown.slice(edit.from, edit.to);
	if (removed === edit.insert) {
		return {
			...source,
			deferred: false,
			plan: [],
			affected: { from: 0, to: 0 },
		};
	}
	const nextMarkdown = markdown.splice(edit);
	const characterDelta = edit.insert.length - (edit.to - edit.from);
	const from = windowStart(source, lineAtOffset(lineStarts, edit.from));
	const fromLine = from === 0 ? 0 : ranges[from].from;
	const start = lineStarts[fromLine];
	const afterEditLine = lineAtOffset(lineStarts, edit.to);
	let to = windowEnd(
		source,
		Math.min(
			blocks.length,
			rangeAtOrAfter(ranges, afterEditLine + 1, "from") + 1,
		),
	);
	let local: SourceWindow;
	let toLine: number;
	while (true) {
		const end =
			to === blocks.length ? markdown.length : lineStarts[ranges[to].from];
		toLine = to === blocks.length ? lineStarts.length - 1 : ranges[to].from;
		local = parseWindow(
			markdown.slice(start, edit.from) +
				edit.insert +
				markdown.slice(edit.to, end),
		);
		inheritListContext(source, from, local);
		const fence = unclosedCode(local);
		if (fence) {
			const close =
				to === blocks.length ? -1 : closingLine(source, toLine, fence.close);
			if (
				close < 0 &&
				swallowedBlocks(source, edit, start + fence.offset) > 200
			) {
				return { deferred: true, markdown: nextMarkdown };
			}
			if (to < blocks.length) {
				to =
					close < 0
						? blocks.length
						: windowEnd(
								source,
								Math.min(
									blocks.length,
									rangeAtOrAfter(ranges, close + 1, "from") + 1,
								),
							);
				continue;
			}
		}
		if (
			to === blocks.length ||
			stableRightGuard(source, to - 1, local, start, edit, characterDelta)
		)
			break;
		// When the parser consumes the guard, widen geometrically to avoid quadratic reparsing.
		to = windowEnd(
			source,
			Math.min(blocks.length, to + Math.max(1, to - from)),
		);
	}
	const localBlocks = reconcileSourceBlocks(
		blocks.slice(from, to),
		local.blocks,
		spanAnchors(source, from, to, local, start, edit, characterDelta),
		blocks[from - 1],
	);
	const localRanges = local.ranges.map((range, index) => ({
		id: localBlocks.blocks[index].id,
		from: fromLine + range.from,
		to: fromLine + range.to,
	}));
	const lineDelta = local.lineStarts.length - 1 - (toLine - fromLine);
	const nextRanges = spliceSourceRanges(
		ranges,
		from,
		to,
		localRanges,
		lineDelta,
	);
	return {
		deferred: false,
		markdown: nextMarkdown,
		blocks: replaceRange(blocks, from, to, localBlocks.blocks),
		ranges: nextRanges,
		lineStarts: spliceLineStarts(
			lineStarts,
			local.lineStarts,
			fromLine,
			toLine,
			characterDelta,
		),
		styleFences: spliceStyleFences(
			source.styleFences,
			local.styleFences,
			fromLine,
			to === blocks.length ? Infinity : toLine,
			lineDelta,
		),
		lfCount:
			source.lfCount + countNewlines(edit.insert) - countNewlines(removed),
		plan: localBlocks.plan,
		affected: { from, to },
	};
}

/** Retry a pending fence from the last parsed text, using shared pieces as anchors. */
export function reparseSourceDraft(
	source: IndexedSource,
	draft: SourceText,
): SourceResult<SourceText> {
	const changed = source.markdown.changedRanges(draft);
	if (changed.length === 0)
		return {
			...source,
			deferred: false,
			plan: [],
			affected: { from: 0, to: 0 },
		};
	const first = changed[0];
	const last = changed[changed.length - 1];
	const result = applyIndexedSourceEdit(source, {
		from: first.from,
		to: last.to,
		insert: draft.slice(first.nextFrom, last.nextTo),
	});
	return result.markdown === source.markdown
		? result
		: { ...result, markdown: draft };
}

export function spliceSourceRanges(
	ranges: readonly LineRange[],
	from: number,
	to: number,
	local: readonly LineRange[],
	lineDelta: number,
): readonly LineRange[] {
	if (
		lineDelta === 0 &&
		local.length === to - from &&
		local.every((range, i) => {
			const old = ranges[from + i];
			return (
				old.id === range.id && old.from === range.from && old.to === range.to
			);
		})
	)
		return ranges;
	const updated = replaceRange(ranges, from, to, local);
	if (lineDelta) {
		for (let i = from + local.length; i < updated.length; i++) {
			const range = updated[i];
			updated[i] = {
				id: range.id,
				from: range.from + lineDelta,
				to: range.to + lineDelta,
			};
		}
	}
	return updated;
}

/** Derive one splice from the longest shared prefix and suffix. */
export function replaceSourceMarkdown(
	source: SourceSnapshot,
	markdown: string,
): SourceUpdate {
	const old = source.markdown;
	let from = 0;
	const limit = Math.min(old.length, markdown.length);
	while (from < limit && old.charCodeAt(from) === markdown.charCodeAt(from))
		from++;
	let to = old.length;
	let end = markdown.length;
	while (
		to > from &&
		end > from &&
		old.charCodeAt(to - 1) === markdown.charCodeAt(end - 1)
	) {
		to--;
		end--;
	}
	return applySourceEdit(source, {
		from,
		to,
		insert: markdown.slice(from, end),
	});
}
