import type { BlockSpan, MarkdownCache } from "../markdown";
import { isListBlock } from "../model/schema";
import type { Block } from "../model/types";
import {
	type IndexedSource,
	type SourceEdit,
	spliceSourceRanges,
} from "./index";
import {
	countNewlines,
	indexLines,
	spliceLineStarts,
	spliceStyleFences,
	styleFenceAt,
	styleFences,
} from "./lineIndex";

/** Update a canonical projection from a block splice, including its separators. */
export function updateCanonicalSource(
	before: IndexedSource,
	blocks: Block[],
	{ start, oldEnd, newEnd }: BlockSpan,
	serializer: MarkdownCache,
	reuse?: { index: IndexedSource; edit: SourceEdit },
): IndexedSource {
	if (start === oldEnd && start === newEnd) return { ...before, blocks };

	// List numbering and indentation depend on the entire uninterrupted run.
	while (start > 0 && isListBlock(before.blocks[start - 1])) start--;
	// A non-list predecessor guarantees a two-newline separator. Include it
	// only when appending at EOF or turning that separator into the final LF.
	if (
		start > 0 &&
		(start === before.blocks.length ||
			(start === newEnd && newEnd === blocks.length))
	)
		start--;
	while (isListBlock(before.blocks[oldEnd])) {
		oldEnd++;
		newEnd++;
	}

	const layout = serializer.layout(blocks.slice(start, newEnd));
	const { ranges, lineStarts, markdown } = before;
	const fromLine = ranges[start].from;
	const hasSuffix = oldEnd < ranges.length;
	const toLine = hasSuffix ? ranges[oldEnd].from : lineStarts.length - 1;
	const from = lineStarts[fromLine];
	const to = hasSuffix ? lineStarts[toLine] : markdown.length;
	// The suffix begins at a non-list block. At EOF even a final empty block
	// contributes a newline if there is another block elsewhere in the document.
	const body = layout.parts.join("");
	const insert = hasSuffix
		? layout.parts.length
			? `${body}\n\n`
			: ""
		: body || blocks.length > 1
			? `${body}\n`
			: "";
	const characterDelta = insert.length - (to - from);
	const localLines = indexLines(insert);
	const lineDelta = localLines.length - 1 - (toLine - fromLine);
	const nextRanges = spliceSourceRanges(
		ranges,
		start,
		oldEnd,
		layout.ranges.map((range) => ({
			id: range.id,
			from: fromLine + range.from,
			to: fromLine + range.to,
		})),
		lineDelta,
	);
	// The two projections shared their text before this edit. When the local
	// serialization agrees with the edit, they can also share the new index.
	if (
		reuse &&
		reuse.edit.from >= from &&
		reuse.edit.to <= to &&
		reuse.index.markdown.length === markdown.length + characterDelta &&
		reuse.index.markdown.slice(from, from + insert.length) === insert
	)
		return { ...reuse.index, blocks, ranges: nextRanges };
	const removed = markdown.slice(from, to);
	const nextMarkdown =
		removed === insert ? markdown : markdown.splice({ from, to, insert });
	const nextLines = spliceLineStarts(
		lineStarts,
		localLines,
		fromLine,
		toLine,
		characterDelta,
	);
	const localFences = styleFences(insert, localLines);
	// A schema can emit free-form Markdown with a fence that crosses the splice.
	const crossesFence =
		styleFenceAt(before.styleFences, fromLine) ||
		(hasSuffix &&
			(styleFenceAt(before.styleFences, toLine) ||
				localFences.at(-1)?.to === Infinity));
	return {
		blocks,
		markdown: nextMarkdown,
		ranges: nextRanges,
		lineStarts: nextLines,
		lfCount: before.lfCount + countNewlines(insert) - countNewlines(removed),
		styleFences: crossesFence
			? styleFences(nextMarkdown, nextLines)
			: spliceStyleFences(
					before.styleFences,
					localFences,
					fromLine,
					hasSuffix ? toLine : Infinity,
					lineDelta,
				),
	};
}
