import { hasText, lineAt, sentenceAt, textOf } from "../text";
import type { DocBlock, Place, Run } from "../types";

type Span = [from: number, to: number];
type Cells = Extract<Place, { kind: "cells" }>;
interface BlockScope {
	text: Span[];
	cells: Cells[];
}

export type Scope = "all" | ReadonlyMap<string, "all" | BlockScope>;
export interface Change {
	before?: DocBlock;
	after?: DocBlock;
	/** Of a new block: the ones it comes between. */
	beside?: readonly string[];
	/** It lies over the text, and changes none of it. */
	floats?: boolean;
}

export function allowed(
	places: readonly (Place & { lost?: true })[] | "all",
	blocks: readonly DocBlock[],
): Scope {
	if (places === "all") return "all";
	const byId = new Map(blocks.map((block) => [block.id, block]));
	const scope = new Map<string, "all" | BlockScope>();
	for (const place of places) {
		const block = byId.get(place.block);
		if (!block || place.lost) continue;
		const existing = scope.get(block.id);
		if (existing === "all") continue;
		if (place.kind === "block") {
			scope.set(block.id, "all");
			continue;
		}
		const area = existing ?? { text: [], cells: [] };
		if (place.kind === "text" && hasText(block)) {
			const text = textOf(block);
			const from = Math.max(0, Math.min(place.from, place.to));
			const to = Math.min(text.length, Math.max(place.from, place.to));
			if (!(from < to)) continue;
			const at = block.type === "code" ? lineAt : sentenceAt;
			const picked = text.slice(from, to);
			const words = picked.trim();
			if (!words.length) area.text.push([from, to]);
			else {
				const first = from + picked.indexOf(words);
				area.text.push([
					at(text, first)[0],
					at(text, first + words.length - 1)[1],
				]);
			}
		} else if (place.kind === "cells" && block.type === "table") {
			area.cells.push({
				kind: "cells",
				block: block.id,
				from: [
					Math.min(place.from[0], place.to[0]),
					Math.min(place.from[1], place.to[1]),
				],
				to: [
					Math.max(place.from[0], place.to[0]),
					Math.max(place.from[1], place.to[1]),
				],
			});
		} else continue;
		scope.set(block.id, area);
	}
	for (const area of scope.values()) {
		if (area === "all") continue;
		area.text.sort(([a], [b]) => a - b);
		let kept = 0;
		for (const span of area.text) {
			const last = area.text[kept - 1];
			if (last && span[0] <= last[1]) last[1] = Math.max(last[1], span[1]);
			else area.text[kept++] = span;
		}
		area.text.length = kept;
	}
	return scope;
}

/** Document props and marks are data. Object key order does not change them. */
function equal(a: unknown, b: unknown): boolean {
	if (Object.is(a, b)) return true;
	if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
	if (Array.isArray(a) || Array.isArray(b))
		return (
			Array.isArray(a) &&
			Array.isArray(b) &&
			a.length === b.length &&
			a.every((value, index) => equal(value, b[index]))
		);
	const x = a as Record<string, unknown>;
	const y = b as Record<string, unknown>;
	const keys = Object.keys(x);
	return (
		keys.length === Object.keys(y).length &&
		keys.every(
			(key) =>
				Object.getOwnPropertyDescriptor(y, key)?.enumerable &&
				equal(x[key], y[key]),
		)
	);
}

interface Style {
	from: number;
	to: number;
	marks: NonNullable<Run["marks"]>;
}

function styles(runs: readonly Run[] = []): Style[] {
	const result: Style[] = [];
	let from = 0;
	for (const { text, marks } of runs) {
		const to = from + text.length;
		if (from < to && marks && Object.keys(marks).length) {
			const last = result[result.length - 1];
			if (last?.to === from && equal(last.marks, marks)) last.to = to;
			else result.push({ from, to, marks });
		}
		from = to;
	}
	return result;
}

function sameStyles(
	a: Style[],
	b: Style[],
	from: number,
	to: number,
	at: number,
): boolean {
	const offset = at - from;
	let i = 0;
	let j = 0;
	while (i < a.length && a[i].to <= from) i++;
	while (j < b.length && b[j].to <= at) j++;
	const end = to + offset;
	while (a[i]?.from < to && b[j]?.from < end) {
		if (
			Math.max(a[i].from, from) + offset !== Math.max(b[j].from, at) ||
			Math.min(a[i].to, to) + offset !== Math.min(b[j].to, end) ||
			!equal(a[i].marks, b[j].marks)
		)
			return false;
		i++;
		j++;
	}
	return !(a[i]?.from < to || b[j]?.from < end);
}

function insideText(before: DocBlock, after: DocBlock, spans: Span[]): boolean {
	const old = textOf(before);
	const next = textOf(after);
	const a = before.type === "code" ? [] : styles(before.content);
	const b = before.type === "code" ? [] : styles(after.content);
	const head = spans[0][0];
	const tail = spans[spans.length - 1][1];
	const end = next.length - (old.length - tail);
	if (
		head > end ||
		!next.startsWith(old.slice(0, head)) ||
		!next.endsWith(old.slice(tail))
	)
		return false;
	if (
		(head && !sameStyles(a, b, 0, head, 0)) ||
		(tail < old.length && !sameStyles(a, b, tail, old.length, end))
	)
		return false;

	// Every gap must survive in order. The earliest match leaves the most room for the rest.
	let cursor = head;
	for (let i = 1; i < spans.length; i++) {
		const from = spans[i - 1][1];
		const to = spans[i][0];
		const gap = old.slice(from, to);
		let at = next.indexOf(gap, cursor);
		while (at >= 0 && at + gap.length <= end && !sameStyles(a, b, from, to, at))
			at = next.indexOf(gap, at + 1);
		if (at < 0 || at + gap.length > end) return false;
		cursor = at + gap.length;
	}
	return true;
}

function insideCells(before: unknown, after: unknown, cells: Cells[]): boolean {
	if (
		!Array.isArray(before) ||
		!Array.isArray(after) ||
		before.length !== after.length
	)
		return false;
	return before.every((row, r) => {
		const next = after[r];
		if (
			!Array.isArray(row) ||
			!Array.isArray(next) ||
			row.length !== next.length
		)
			return false;
		return row.every(
			(cell, c) =>
				equal(cell, next[c]) ||
				cells.some(
					({ from, to }) =>
						r >= from[0] && r <= to[0] && c >= from[1] && c <= to[1],
				),
		);
	});
}

/** The background of every cell: a table keeps areas of them. */
function painted(rows: unknown, fills: unknown): unknown {
	if (!Array.isArray(rows)) return rows;
	const grid = rows.map((row) =>
		Array.isArray(row) ? row.map((): unknown => null) : row,
	);
	for (const fill of Array.isArray(fills) ? fills : [])
		for (let r = fill?.row; r < fill?.row + fill?.rows; r++)
			for (let c = fill?.col; c < fill?.col + fill?.cols; c++)
				if (Array.isArray(grid[r]) && c < grid[r].length)
					grid[r][c] = fill.color;
	return grid;
}

export function check(
	{ before, after, beside = [], floats }: Change,
	scope: Scope,
	held: ReadonlySet<string>,
): string | null {
	if ((before && held.has(before.id)) || (after && held.has(after.id)))
		return "这里正在由另一处执行修改，请先让开这一块。";
	if (before && after && before.id !== after.id)
		return "修改时必须保留原来的块编号。";
	if (scope === "all") return null;
	if (!before)
		// A paragraph that is marked as a whole may become several.
		return beside.some((id) =>
			floats ? scope.has(id) : scope.get(id) === "all",
		)
			? null
			: "只能在整块标记的旁边插入新块，别处需要增加请在回答里说明。";
	const area = scope.get(before.id);
	if (area === "all") return null;
	if (!area) return "只能改标记里的地方，别处需要修改请在回答里说明。";
	if (!after || before.type !== after.type)
		return "当前范围只能改块的一部分，请保留原来的块和类型。";
	if (before.type === "table" && area.cells.length) {
		const { rows: old, fills, ...props } = before.props;
		const { rows: next, fills: nextFills, ...nextProps } = after.props;
		if (
			equal(props, nextProps) &&
			equal(before.content, after.content) &&
			insideCells(old, next, area.cells) &&
			insideCells(painted(old, fills), painted(next, nextFills), area.cells)
		)
			return null;
		return "只能改标记里的单元格，请保留表格结构和其他单元格。";
	}
	if (area.text.length) {
		if (before.type === "code") {
			const { code: old, ...props } = before.props;
			const { code: next, ...nextProps } = after.props;
			if (
				typeof old === "string" &&
				typeof next === "string" &&
				equal(props, nextProps) &&
				equal(before.content, after.content) &&
				insideText(before, after, area.text)
			)
				return null;
		} else if (
			equal(before.props, after.props) &&
			insideText(before, after, area.text)
		)
			return null;
	}
	return "只能改标记所在的文字范围，请保留范围以外的文字、格式和块属性。";
}
