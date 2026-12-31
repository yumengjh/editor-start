import { marksEqual, normalize, textOf } from "../model/inline";
import { pieceOf } from "../model/pieces";
import type { Marks, Run } from "../model/types";
import { type CanonicalBlock, canonicalJson, tableRows } from "./canonical";

export type TextEdit = {
	kind: "equal" | "insert" | "delete";
	text: string;
};

export type InlineEdit =
	| (TextEdit & { marks?: Marks })
	| { kind: "format"; text: string; before?: Marks; after?: Marks };

export interface PropChange {
	key: string;
	before: unknown;
	after: unknown;
}

export type TableCellChange =
	| { kind: "added"; row: number; column: number; after: Run[] }
	| { kind: "removed"; row: number; column: number; before: Run[] }
	| { kind: "modified"; row: number; column: number; edits: InlineEdit[] };

export interface TableDiff {
	rows: { before: number; after: number };
	columns: { before: number; after: number };
	cells: TableCellChange[];
}

export interface BlockDiff {
	type?: { before: string; after: string };
	props: PropChange[];
	content: InlineEdit[];
	code?: TextEdit[];
	table?: TableDiff;
}

type TextUnits = string | string[];
type Span = {
	beforeStart: number;
	beforeEnd: number;
	afterStart: number;
	afterEnd: number;
};
type Frontiers = { forward: Int32Array; backward: Int32Array };

/** Use code points for matching, while keeping model offsets in UTF-16 units. */
function textUnits(text: string): TextUnits {
	return /[\u{10000}-\u{10ffff}]/u.test(text) ? Array.from(text) : text;
}

function sliceUnits(units: TextUnits, start: number, end: number): string {
	return typeof units === "string"
		? units.slice(start, end)
		: units.slice(start, end).join("");
}

function appendText(
	edits: TextEdit[],
	kind: TextEdit["kind"],
	text: string,
): void {
	if (text.length === 0) return;
	const last = edits[edits.length - 1];
	if (last?.kind === kind) last.text += text;
	else edits.push({ kind, text });
}

function hasSharedUnit(
	before: TextUnits,
	after: TextUnits,
	span: Span,
): boolean {
	const { beforeStart, beforeEnd, afterStart, afterEnd } = span;
	const beforeIsShorter = beforeEnd - beforeStart <= afterEnd - afterStart;
	const small = beforeIsShorter ? before : after;
	const big = beforeIsShorter ? after : before;
	const smallEnd = beforeIsShorter ? beforeEnd : afterEnd;
	const bigEnd = beforeIsShorter ? afterEnd : beforeEnd;
	const units = new Set<string>();
	for (
		let index = beforeIsShorter ? beforeStart : afterStart;
		index < smallEnd;
		index++
	) {
		units.add(small[index]);
	}
	for (
		let index = beforeIsShorter ? afterStart : beforeStart;
		index < bigEnd;
		index++
	) {
		if (units.has(big[index])) return true;
	}
	return false;
}

/** Find an overlap on a shortest path by walking the edit graph from both ends. */
function middleSplit(
	before: TextUnits,
	after: TextUnits,
	span: Span,
	{ forward, backward }: Frontiers,
): [number, number] | undefined {
	const { beforeStart, beforeEnd, afterStart, afterEnd } = span;
	const width = beforeEnd - beforeStart;
	const height = afterEnd - afterStart;
	const delta = width - height;
	const odd = delta % 2 !== 0;
	const limit = Math.ceil((width + height) / 2);
	const offset = limit + 1;
	forward.fill(-1, 0, offset * 2 + 1);
	backward.fill(-1, 0, offset * 2 + 1);
	forward[offset + 1] = 0;
	backward[offset + 1] = 0;
	let forwardStart = 0;
	let forwardEnd = 0;
	let backwardStart = 0;
	let backwardEnd = 0;
	for (let depth = 0; depth < limit; depth++) {
		for (let k = -depth + forwardStart; k <= depth - forwardEnd; k += 2) {
			const index = offset + k;
			let x =
				k === -depth || (k !== depth && forward[index - 1] < forward[index + 1])
					? forward[index + 1]
					: forward[index - 1] + 1;
			let y = x - k;
			while (
				x < width &&
				y < height &&
				before[beforeStart + x] === after[afterStart + y]
			) {
				x++;
				y++;
			}
			forward[index] = x;
			// A diagonal that leaves the grid stays outside at later depths.
			if (x > width) forwardEnd += 2;
			else if (y > height) forwardStart += 2;
			else if (odd) {
				const reverseK = delta - k;
				if (
					reverseK >= 1 - depth + backwardStart &&
					reverseK <= depth - 1 - backwardEnd &&
					x + backward[offset + reverseK] >= width
				) {
					return [beforeStart + x, afterStart + y];
				}
			}
		}

		for (let k = -depth + backwardStart; k <= depth - backwardEnd; k += 2) {
			const index = offset + k;
			let x =
				k === -depth ||
				(k !== depth && backward[index - 1] < backward[index + 1])
					? backward[index + 1]
					: backward[index - 1] + 1;
			let y = x - k;
			while (
				x < width &&
				y < height &&
				before[beforeEnd - x - 1] === after[afterEnd - y - 1]
			) {
				x++;
				y++;
			}
			backward[index] = x;
			if (x > width) backwardEnd += 2;
			else if (y > height) backwardStart += 2;
			else if (!odd) {
				const forwardK = delta - k;
				if (
					forwardK >= -depth + forwardStart &&
					forwardK <= depth - forwardEnd
				) {
					const forwardX = forward[offset + forwardK];
					if (forwardX + x >= width) {
						return [beforeStart + forwardX, afterStart + forwardX - forwardK];
					}
				}
			}
		}
	}
	return undefined;
}

const WORD = /[\p{L}\p{N}_]/u;
const WHITESPACE = /\s/u;

function boundaryScore(
	left: string | undefined,
	right: string | undefined,
): number {
	if (left === undefined || right === undefined) return 6;
	if (left === "\n" || left === "\r" || right === "\n" || right === "\r")
		return 5;
	const leftSpace = WHITESPACE.test(left);
	const rightSpace = WHITESPACE.test(right);
	if (leftSpace !== rightSpace) return leftSpace ? 4 : 3;
	return WORD.test(left) !== WORD.test(right) ? 2 : 0;
}

/** Shift a repeated insertion or deletion to a clearer boundary at the same cost. */
function alignBoundaries(edits: TextEdit[]): TextEdit[] {
	let needsMerge = false;
	for (let index = 1; index + 1 < edits.length; index++) {
		const left = edits[index - 1];
		const edit = edits[index];
		const right = edits[index + 1];
		if (
			left.kind !== "equal" ||
			right.kind !== "equal" ||
			edit.kind === "equal"
		)
			continue;
		const a = textUnits(left.text);
		const b = textUnits(edit.text);
		const c = textUnits(right.text);
		let min = 0;
		while (
			-min < a.length &&
			a[a.length - 1 + min] === b[b.length - 1 - (-min % b.length)]
		)
			min--;
		let max = 0;
		while (max < c.length && c[max] === b[max % b.length]) max++;
		if (min === 0 && max === 0) continue;

		const changed = textUnits(left.text + edit.text + right.text);
		// Concatenating originally unpaired surrogates can form a new code point.
		// Keep the existing boundaries if that would change the token positions.
		if (changed.length !== a.length + b.length + c.length) continue;
		const score = (start: number) =>
			boundaryScore(changed[start - 1], changed[start]) +
			boundaryScore(changed[start + b.length - 1], changed[start + b.length]);
		let best = a.length;
		let bestScore = score(best);
		for (let start = a.length + min; start <= a.length + max; start++) {
			const candidate = score(start);
			if (candidate > bestScore) {
				best = start;
				bestScore = candidate;
			}
		}
		if (best === a.length) continue;
		left.text = sliceUnits(changed, 0, best);
		edit.text = sliceUnits(changed, best, best + b.length);
		right.text = sliceUnits(changed, best + b.length, changed.length);
		needsMerge ||= left.text.length === 0 || right.text.length === 0;
	}
	if (!needsMerge) return edits;
	const aligned: TextEdit[] = [];
	for (const { kind, text } of edits) appendText(aligned, kind, text);
	return aligned;
}

/** Return an exact Myers edit script. Edit lengths are UTF-16 model offsets. */
export function diffText(before: string, after: string): TextEdit[] {
	if (before === after) return before ? [{ kind: "equal", text: before }] : [];
	const a = textUnits(before);
	const b = textUnits(after);
	const edits: TextEdit[] = [];
	let frontiers: Frontiers | undefined;

	function visit(span: Span): void {
		let { beforeStart, beforeEnd, afterStart, afterEnd } = span;
		const prefixStart = beforeStart;
		while (
			beforeStart < beforeEnd &&
			afterStart < afterEnd &&
			a[beforeStart] === b[afterStart]
		) {
			beforeStart++;
			afterStart++;
		}
		if (beforeStart > prefixStart)
			appendText(edits, "equal", sliceUnits(a, prefixStart, beforeStart));
		while (
			beforeEnd > beforeStart &&
			afterEnd > afterStart &&
			a[beforeEnd - 1] === b[afterEnd - 1]
		) {
			beforeEnd--;
			afterEnd--;
		}
		const middle = { beforeStart, beforeEnd, afterStart, afterEnd };
		const width = beforeEnd - beforeStart;
		const height = afterEnd - afterStart;
		let split: [number, number] | undefined;
		if (
			width > 0 &&
			height > 0 &&
			(frontiers || width + height < 128 || hasSharedUnit(a, b, middle))
		) {
			const length = Math.ceil((width + height) / 2) * 2 + 3;
			frontiers ??= {
				forward: new Int32Array(length),
				backward: new Int32Array(length),
			};
			split = middleSplit(a, b, middle, frontiers);
		}
		if (split) {
			const [beforeSplit, afterSplit] = split;
			visit({
				beforeStart,
				beforeEnd: beforeSplit,
				afterStart,
				afterEnd: afterSplit,
			});
			visit({
				beforeStart: beforeSplit,
				beforeEnd,
				afterStart: afterSplit,
				afterEnd,
			});
		} else {
			if (width > 0)
				appendText(edits, "delete", sliceUnits(a, beforeStart, beforeEnd));
			if (height > 0)
				appendText(edits, "insert", sliceUnits(b, afterStart, afterEnd));
		}
		if (beforeEnd < span.beforeEnd)
			appendText(edits, "equal", sliceUnits(a, beforeEnd, span.beforeEnd));
	}

	visit({
		beforeStart: 0,
		beforeEnd: a.length,
		afterStart: 0,
		afterEnd: b.length,
	});
	return alignBoundaries(edits);
}

/** Words of letters and digits, and single characters of everything else. */
const WORDS =
	/[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Arabic}\p{Script=Hebrew}\p{M}\p{N}_]+|[\s\S]/gu;

/** Compare two lists of parts, each part as a whole. */
function diffParts(
	before: string[],
	after: string[],
): Array<{ kind: TextEdit["kind"]; parts: string[] }> {
	// One character stands for each different part.
	const known = new Map<string, string>();
	const parts: string[] = [];
	const encode = (list: string[]) => {
		let encoded = "";
		for (const part of list) {
			let character = known.get(part);
			if (!character) {
				character = String.fromCodePoint(0x10000 + parts.length);
				known.set(part, character);
				parts.push(part);
			}
			encoded += character;
		}
		return encoded;
	};
	return diffText(encode(before), encode(after)).map(({ kind, text }) => ({
		kind,
		parts: Array.from(
			text,
			(character) => parts[(character.codePointAt(0) as number) - 0x10000],
		),
	}));
}

/**
 * As `diffText`, for people to read: a word is changed as a whole, not some of
 * its letters. Chinese and Japanese are compared by character.
 */
export function diffWords(before: string, after: string): TextEdit[] {
	if (before === after) return diffText(before, after);
	const edits: TextEdit[] = [];
	for (const { kind, parts } of diffParts(
		before.match(WORDS) ?? [],
		after.match(WORDS) ?? [],
	))
		appendText(edits, kind, parts.join(""));
	return alignBoundaries(edits);
}

export interface LineEdit {
	kind: "equal" | "insert" | "delete";
	/** The line; where one line became another, what changed in it. */
	edits: TextEdit[];
}

/** Lines that are less alike than this did not become each other. */
const LINE_LIKENESS = 0.4;

/** Compare line by line, and lines that became others by what is in them. */
export function diffLines(before: string, after: string): LineEdit[] {
	const whole = (kind: LineEdit["kind"], text: string): LineEdit => ({
		kind,
		edits: text ? [{ kind: "equal", text }] : [],
	});
	const out: LineEdit[] = [];
	let removed: string[] = [];
	let added: string[] = [];
	const flush = () => {
		const pairs = removed.slice(0, added.length).map((line, i) => {
			const edits = cleanupEqualities(
				diffWords(line, added[i]),
				(edit, kind) => ({ ...edit, kind }),
			);
			let same = 0;
			for (const { kind, text } of edits)
				if (kind === "equal") same += text.trim().length;
			const longest = Math.max(line.trim().length, added[i].trim().length);
			return longest && same / longest >= LINE_LIKENESS ? edits : null;
		});
		const part = (kind: "delete" | "insert") => (line: string, i: number) => {
			const edits = pairs[i];
			out.push(
				edits
					? {
							kind,
							edits: edits.filter((e) => e.kind === "equal" || e.kind === kind),
						}
					: whole(kind, line),
			);
		};
		removed.forEach(part("delete"));
		added.forEach(part("insert"));
		removed = [];
		added = [];
	};
	for (const { kind, parts } of diffParts(
		before.split("\n"),
		after.split("\n"),
	)) {
		if (kind === "delete") removed.push(...parts);
		else if (kind === "insert") added.push(...parts);
		else {
			flush();
			for (const line of parts) out.push(whole("equal", line));
		}
	}
	flush();
	return out;
}

/** How much of a text is left in the other, from 0 to 1. */
export function likeness(edits: readonly InlineEdit[]): number {
	let before = 0;
	let after = 0;
	let same = 0;
	for (const { kind, text } of edits) {
		if (kind !== "insert") before += text.length;
		if (kind !== "delete") after += text.length;
		if (kind === "equal" || kind === "format") same += text.length;
	}
	const longest = Math.max(before, after);
	return longest ? same / longest : 1;
}

type Edit = TextEdit | InlineEdit;
type ChangeKind = "delete" | "insert";

/** Absorb small interior equalities surrounded by comparable display changes. */
function cleanupEqualities<T extends Edit>(
	edits: T[],
	change: (edit: T, kind: ChangeKind) => T,
): T[] {
	const cleaned: T[] = [];
	let deleted = 0;
	let inserted = 0;
	for (let index = 0; index < edits.length; index++) {
		const edit = edits[index];
		if (edit.kind === "delete") deleted += edit.text.length;
		if (edit.kind === "insert") inserted += edit.text.length;
		if (edit.kind === "format") deleted = inserted = 0;
		if (edit.kind !== "equal") {
			cleaned.push(edit);
			continue;
		}

		let end = index + 1;
		let length = edit.text.length;
		while (edits[end]?.kind === "equal") length += edits[end++].text.length;
		const limit = Math.min(4, Math.max(deleted, inserted));
		let nextDeleted = 0;
		let nextInserted = 0;
		if (length <= limit) {
			for (let next = end; next < edits.length; next++) {
				const following = edits[next];
				if (following.kind === "delete") nextDeleted += following.text.length;
				else if (following.kind === "insert")
					nextInserted += following.text.length;
				else break;
				if (Math.max(nextDeleted, nextInserted) >= length) break;
			}
		}
		if (length <= limit && length <= Math.max(nextInserted, nextDeleted)) {
			for (let i = index; i < end; i++)
				cleaned.push(change(edits[i], "delete"));
			for (let i = index; i < end; i++)
				cleaned.push(change(edits[i], "insert"));
			deleted += length;
			inserted += length;
		} else {
			for (let i = index; i < end; i++) cleaned.push(edits[i]);
			deleted = inserted = 0;
		}
		index = end - 1;
	}
	// In one place what goes is read before what comes, not word by word.
	const ordered: T[] = [];
	let inserts: T[] = [];
	for (const edit of cleaned) {
		if (edit.kind === "insert") {
			inserts.push(edit);
			continue;
		}
		if (edit.kind !== "delete") {
			ordered.push(...inserts);
			inserts = [];
		}
		ordered.push(edit);
	}
	return ordered.concat(inserts);
}

class RunCursor {
	private index = 0;
	private offset = 0;

	constructor(private readonly runs: Run[]) {}

	get remaining(): number {
		return this.runs[this.index].text.length - this.offset;
	}

	get marks(): Marks | undefined {
		return this.runs[this.index].marks;
	}

	advance(length: number): void {
		if (this.remaining === length) {
			this.index++;
			this.offset = 0;
		} else {
			this.offset += length;
		}
	}
}

function appendInline(edits: InlineEdit[], edit: InlineEdit): void {
	const last = edits[edits.length - 1];
	if (
		last?.kind === "format" &&
		edit.kind === "format" &&
		marksEqual(last.before, edit.before) &&
		marksEqual(last.after, edit.after)
	) {
		last.text += edit.text;
	} else if (
		last &&
		last.kind !== "format" &&
		edit.kind !== "format" &&
		last.kind === edit.kind &&
		marksEqual(last.marks, edit.marks)
	) {
		last.text += edit.text;
	} else {
		edits.push(edit);
	}
}

/** Before the source of a piece among the words, to know it from the same text. */
const PIECE = "\0";

/** As `diffWords`, and a piece is one word, not some of the letters in its source. */
function diffRunWords(before: Run[], after: Run[]): TextEdit[] {
	const pieces = [...before, ...after].some(({ marks }) => pieceOf(marks));
	if (!pieces) return diffWords(textOf(before), textOf(after));
	const words = (runs: Run[]) =>
		runs.flatMap(({ text, marks }) =>
			pieceOf(marks) ? [PIECE + text] : (text.match(WORDS) ?? []),
		);
	const edits: TextEdit[] = [];
	for (const { kind, parts } of diffParts(words(before), words(after)))
		appendText(
			edits,
			kind,
			parts
				.map((part) => (part.length > 1 ? part.replace(PIECE, "") : part))
				.join(""),
		);
	return edits;
}

/** Project text edits onto normalized run boundaries, preserving both sides' marks. */
export function diffInline(
	before: Run[] = [],
	after: Run[] = [],
): InlineEdit[] {
	const previous = normalize(before);
	const current = normalize(after);
	const left = new RunCursor(previous);
	const right = new RunCursor(current);
	const edits: InlineEdit[] = [];
	for (const { kind, text } of diffRunWords(previous, current)) {
		let offset = 0;
		while (offset < text.length) {
			let length = text.length - offset;
			if (kind !== "insert") length = Math.min(length, left.remaining);
			if (kind !== "delete") length = Math.min(length, right.remaining);
			const part = text.slice(offset, offset + length);
			if (kind === "equal" && !marksEqual(left.marks, right.marks)) {
				appendInline(edits, {
					kind: "format",
					text: part,
					before: left.marks,
					after: right.marks,
				});
			} else {
				const marks = kind === "insert" ? right.marks : left.marks;
				appendInline(
					edits,
					marks ? { kind, text: part, marks } : { kind, text: part },
				);
			}
			if (kind !== "insert") left.advance(length);
			if (kind !== "delete") right.advance(length);
			offset += length;
		}
	}
	const cleaned = cleanupEqualities(edits, (edit, kind) => ({ ...edit, kind }));
	const result: InlineEdit[] = [];
	for (const edit of cleaned) appendInline(result, edit);
	return result;
}

function columnCount(
	block: CanonicalBlock,
	rows: Run[][][] | undefined,
): number {
	if (!rows) return 0;
	let count = Array.isArray(block.props.align) ? block.props.align.length : 0;
	for (const row of rows) count = Math.max(count, row?.length ?? 0);
	return count;
}

function diffTable(
	before: CanonicalBlock,
	after: CanonicalBlock,
	beforeRows: Run[][][] | undefined,
	afterRows: Run[][][] | undefined,
): TableDiff {
	const rows = {
		before: beforeRows?.length ?? 0,
		after: afterRows?.length ?? 0,
	};
	const columns = {
		before: columnCount(before, beforeRows),
		after: columnCount(after, afterRows),
	};
	const cells: TableCellChange[] = [];
	for (let row = 0; row < Math.max(rows.before, rows.after); row++) {
		const left = beforeRows?.[row] ?? [];
		const right = afterRows?.[row] ?? [];
		for (
			let column = 0;
			column < Math.max(left.length, right.length);
			column++
		) {
			const previous = left[column];
			const current = right[column];
			if (previous === current) continue;
			if (!previous && current)
				cells.push({ kind: "added", row, column, after: normalize(current) });
			else if (previous && !current)
				cells.push({
					kind: "removed",
					row,
					column,
					before: normalize(previous),
				});
			else {
				const edits = diffInline(previous, current);
				if (edits.some((edit) => edit.kind !== "equal"))
					cells.push({ kind: "modified", row, column, edits });
			}
		}
	}
	return { rows, columns, cells };
}

/** Diff built-in code and table fields separately from ordinary JSON props. */
export function diffBlock(
	before: CanonicalBlock,
	after: CanonicalBlock,
): BlockDiff {
	const beforeCode =
		before.type === "code" && typeof before.props.code === "string"
			? before.props.code
			: undefined;
	const afterCode =
		after.type === "code" && typeof after.props.code === "string"
			? after.props.code
			: undefined;
	const beforeRows = tableRows(before);
	const afterRows = tableRows(after);
	const keys = new Set([
		...Object.keys(before.props),
		...Object.keys(after.props),
	]);
	const props: PropChange[] = [];
	for (const key of [...keys].sort()) {
		const left =
			(key === "code" && beforeCode !== undefined) ||
			(key === "rows" && beforeRows) ||
			!Object.prototype.propertyIsEnumerable.call(before.props, key)
				? undefined
				: before.props[key];
		const right =
			(key === "code" && afterCode !== undefined) ||
			(key === "rows" && afterRows) ||
			!Object.prototype.propertyIsEnumerable.call(after.props, key)
				? undefined
				: after.props[key];
		if (
			left !== right &&
			canonicalJson({ [key]: left }) !== canonicalJson({ [key]: right })
		) {
			props.push({ key, before: left, after: right });
		}
	}
	const result: BlockDiff = {
		props,
		content: diffInline(before.content, after.content),
	};
	if (before.type !== after.type)
		result.type = { before: before.type, after: after.type };
	if (beforeCode !== afterCode) {
		result.code = [];
		const edits = cleanupEqualities(
			diffText(beforeCode ?? "", afterCode ?? ""),
			(edit, kind) => ({ ...edit, kind }),
		);
		for (const { kind, text } of edits) appendText(result.code, kind, text);
	}
	if (beforeRows || afterRows)
		result.table = diffTable(before, after, beforeRows, afterRows);
	return result;
}
