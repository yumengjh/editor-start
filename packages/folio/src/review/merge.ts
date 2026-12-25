import { MARK_ORDER, marksEqual, normalize, textOf } from "../model/inline";
import type { Block, Marks, Run } from "../model/types";
import { canonicalJson } from "../versions/canonical";
import { diffWords } from "../versions/inlineDiff";

/** Edits closer to each other than this are one. */
const NEAR = 2;

/** A part of the base text that became something else. */
interface Hunk {
	from: number;
	to: number;
	runs: Run[];
}

/** One side: what it replaced, and the marks of what it kept. */
interface Side {
	hunks: Hunk[];
	/** By offset in the base; missing where the side deleted it. */
	marks: Array<Marks | undefined>;
}

function slice(runs: readonly Run[], from: number, to: number): Run[] {
	const out: Run[] = [];
	let at = 0;
	for (const run of runs) {
		const start = Math.max(from - at, 0);
		const end = Math.min(to - at, run.text.length);
		if (start < end) out.push({ ...run, text: run.text.slice(start, end) });
		at += run.text.length;
		if (at >= to) break;
	}
	return out;
}

/** The marks of every UTF-16 unit. */
function marksOf(runs: readonly Run[]): Array<Marks | undefined> {
	const marks: Array<Marks | undefined> = [];
	for (const run of runs)
		for (let i = 0; i < run.text.length; i++) marks.push(run.marks);
	return marks;
}

function sideOf(base: Run[], changed: Run[]): Side {
	const all = marksOf(changed);
	const marks: Array<Marks | undefined> = [];
	const spans: Array<{
		from: number;
		to: number;
		start: number;
		end: number;
	}> = [];
	let at = 0;
	let now = 0;
	for (const { kind, text } of diffWords(textOf(base), textOf(changed))) {
		const { length } = text;
		if (kind === "equal") {
			for (let i = 0; i < length; i++) marks[at + i] = all[now + i];
			at += length;
			now += length;
			continue;
		}
		const last = spans[spans.length - 1];
		const span =
			last && at - last.to <= NEAR
				? last
				: { from: at, to: at, start: now, end: now };
		if (span !== last) spans.push(span);
		if (kind === "delete") at += length;
		else now += length;
		span.to = at;
		span.end = now;
	}
	return {
		marks,
		hunks: spans.map(({ from, to, start, end }) => ({
			from,
			to,
			runs: slice(changed, start, end),
		})),
	};
}

const sameRuns = (a: readonly Run[], b: readonly Run[]) =>
	a.length === b.length &&
	a.every(
		(run, i) => run.text === b[i].text && marksEqual(run.marks, b[i].marks),
	);

/** Marks that only one side changed are its; null when both did. */
function mergeMarks(
	base: Marks | undefined,
	mine: Marks | undefined,
	theirs: Marks | undefined,
): Marks | undefined | null {
	if (marksEqual(mine, theirs) || marksEqual(theirs, base)) return mine;
	if (marksEqual(mine, base)) return theirs;
	const marks: Marks = {};
	for (const key of MARK_ORDER) {
		const from = base?.[key];
		const a = mine?.[key];
		const b = theirs?.[key];
		if (a !== from && b !== from && a !== b) return null;
		const value = a === from ? b : a;
		if (value !== undefined) Object.assign(marks, { [key]: value });
	}
	return marks;
}

/** Both sides' changes to a text; null where they are to the same words. */
export function mergeRuns(
	base: readonly Run[],
	mine: readonly Run[],
	theirs: readonly Run[],
): Run[] | null {
	const from = normalize([...base]);
	const a = sideOf(from, normalize([...mine]));
	const b = sideOf(from, normalize([...theirs]));
	const hunks: Hunk[] = [];
	let i = 0;
	let j = 0;
	while (i < a.hunks.length || j < b.hunks.length) {
		const left = a.hunks[i];
		const right = b.hunks[j];
		// Touching is too close: neither knew of the other's words.
		if (left && right && left.from <= right.to && right.from <= left.to) {
			if (
				left.from !== right.from ||
				left.to !== right.to ||
				!sameRuns(left.runs, right.runs)
			)
				return null;
			hunks.push(left);
			i++;
			j++;
		} else if (left && (!right || left.from < right.from)) {
			hunks.push(left);
			i++;
		} else {
			hunks.push(right);
			j++;
		}
	}
	const text = textOf(from);
	const marks = marksOf(from);
	const out: Run[] = [];
	let at = 0;
	const keep = (to: number) => {
		for (; at < to; at++) {
			const merged = mergeMarks(marks[at], a.marks[at], b.marks[at]);
			if (merged === null) return false;
			out.push(merged ? { text: text[at], marks: merged } : { text: text[at] });
		}
		return true;
	};
	for (const hunk of hunks) {
		if (!keep(hunk.from)) return null;
		out.push(...hunk.runs);
		at = hunk.to;
	}
	return keep(text.length) ? normalize(out) : null;
}

const json = (value: unknown) =>
	value === undefined ? "" : canonicalJson(value);

/** `mine` and `theirs` are what two made of `base`; undefined when they differ. */
function pick<T>(base: T, mine: T, theirs: T): { value: T } | undefined {
	const from = json(base);
	const a = json(mine);
	const b = json(theirs);
	if (b === from || a === b) return { value: mine };
	return a === from ? { value: theirs } : undefined;
}

/**
 * What a block becomes when two changed it, each without knowing of the other:
 * `mine`, with the changes from `base` to `theirs` in it. Null when both
 * changed the same words or the same property; then someone has to choose.
 */
export function mergeBlock(
	base: Block,
	mine: Block,
	theirs: Block,
): Block | null {
	const type = pick(base.type, mine.type, theirs.type);
	if (!type) return null;
	const props: Block["props"] = {};
	for (const key of new Set([
		...Object.keys(mine.props),
		...Object.keys(theirs.props),
	])) {
		const from = base.props[key];
		const a = mine.props[key];
		const b = theirs.props[key];
		let value = pick(from, a, b);
		if (!value && key === "code") {
			const codes = [from, a, b];
			if (!codes.every((code) => typeof code === "string")) return null;
			const [x, y, z] = codes.map((code) => [{ text: code as string }]);
			const runs = mergeRuns(x, y, z);
			if (runs) value = { value: textOf(runs) };
		}
		if (!value) return null;
		if (value.value !== undefined) props[key] = value.value;
	}
	const block: Block = { id: mine.id, type: type.value, props };
	let content = pick(base.content, mine.content, theirs.content);
	if (!content && base.content && mine.content && theirs.content) {
		const runs = mergeRuns(base.content, mine.content, theirs.content);
		if (runs) content = { value: runs };
	}
	if (!content) return null;
	if (content.value) block.content = content.value;
	return block;
}
