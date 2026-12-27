/**
 * What is worked out from the whole document and never stored: numbers, what
 * each reference points to, and what does not fit together.
 */
import { isCaptionKind, isLabel } from "./markdown";
import {
	type CaptionKind,
	type DocBlock,
	type Numbering,
	textOf,
} from "./types";

/** Behind the "#" of a reference's address: `[@](#@fig:arch)`. */
const REFERENCE = "#@";
export const referenceTo = (label: string) => `${REFERENCE}${label}`;
/** The name an address refers to; undefined for any other link. */
export const labelOf = (link: unknown) =>
	typeof link === "string" && link.startsWith(REFERENCE)
		? link.slice(REFERENCE.length)
		: undefined;

/** How numbers are said, by language. */
export interface Words {
	section(number: string): string;
	appendix(number: string): string;
	caption(kind: CaptionKind, number: string): string;
}

export interface Target {
	block: string;
	kind: "heading" | CaptionKind;
	/** Undefined while nothing refers to it by name: give it one first. */
	label?: string;
	/** What a reference to it says: "图 2-1". A heading without a number: its text. */
	text: string;
	/** Its own words. */
	title: string;
}

export interface Problem {
	kind: "missing" | "duplicate" | "level";
	block: string;
	/** The name that is missing or there twice. */
	label?: string;
}

export interface Heading {
	block: string;
	level: number;
	number: string;
	text: string;
}

export interface Resolved {
	/** What stands before a heading or a caption, by block. */
	numbers: ReadonlyMap<string, string>;
	headings: readonly Heading[];
	/** Everything that can be referred to, in order. */
	targets: readonly Target[];
	byLabel: ReadonlyMap<string, Target>;
	problems: readonly Problem[];
}

/** What one block has to do with it. Blocks are never changed, so it is kept. */
interface Fact {
	block: DocBlock;
	kind?: "heading" | CaptionKind;
	level: number;
	label?: string;
	number?: false | "appendix";
	text: string;
	references: string[];
}

const facts = new WeakMap<DocBlock, Fact | null>();

function factOf(block: DocBlock): Fact | null {
	const known = facts.get(block);
	if (known !== undefined) return known;
	const kind: Fact["kind"] =
		block.type === "heading"
			? "heading"
			: block.type === "caption"
				? isCaptionKind(block.props.kind)
					? block.props.kind
					: "figure"
				: undefined;
	const references = (block.content ?? []).flatMap(
		(run) => labelOf(run.marks?.link) ?? [],
	);
	const fact =
		kind || references.length
			? {
					block,
					kind,
					level: Number(block.props.level) || 1,
					label: isLabel(block.props.label) ? block.props.label : undefined,
					number: block.props.number,
					text: kind ? textOf(block).trim() : "",
					references,
				}
			: null;
	facts.set(block, fact);
	return fact;
}

const sameFact = (a: Fact, b: Fact) =>
	a === b ||
	(a.block.id === b.block.id &&
		a.kind === b.kind &&
		a.level === b.level &&
		a.label === b.label &&
		a.number === b.number &&
		a.text === b.text &&
		a.references.join(" ") === b.references.join(" "));

/** 1 → A, 27 → AA. */
function letters(count: number): string {
	let out = "";
	for (let n = count; n > 0; n = Math.floor((n - 1) / 26))
		out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
	return out;
}

const DIGITS = "零一二三四五六七八九";
/** 12 → 十二, 20 → 二十, up to 99. */
export function chinese(count: number): string {
	if (count > 99) return String(count);
	const tens = Math.floor(count / 10);
	const ones = count % 10;
	return `${tens ? `${tens > 1 ? DIGITS[tens] : ""}十` : ""}${ones || !tens ? DIGITS[ones] : ""}`;
}

/** What stands before a heading, for its counts from the first level on. */
function headingNumber(counts: number[], format: Numbering["format"]) {
	const count = counts.at(-1) ?? 0;
	if (format === "chinese")
		return (
			[`${chinese(count)}、`, `（${chinese(count)}）`, `${count}.`][
				counts.length - 1
			] ?? `（${count}）`
		);
	if (format === "chapter" && counts.length === 1)
		return `第${chinese(count)}章`;
	return counts.join(".");
}

function work(list: readonly Fact[], numbering: Numbering, words: Words) {
	const from = Math.min(6, Math.max(1, Number(numbering.from) || 1));
	const numbers = new Map<string, string>();
	const headings: Heading[] = [];
	const targets: Target[] = [];
	const byLabel = new Map<string, Target>();
	const problems: Problem[] = [];
	/** Counts by level, the first of them for `from`. */
	let counts: number[] = [];
	let appendix = 0;
	/** What captions count within: "2", "A", or "" for the whole document. */
	let chapter = "";
	const captions = new Map<CaptionKind, number>();
	let above = 0;

	for (const { block, kind, level, label, number, text } of list) {
		if (!kind) continue;
		let own = "";
		let said = text;
		if (kind === "heading") {
			if (above && level > above + 1)
				problems.push({ kind: "level", block: block.id });
			above = level;
			const depth = level - from;
			if (numbering.headings && depth >= 0 && number !== false) {
				if (depth === 0 && number === "appendix") appendix++;
				else if (depth === 0 && appendix) appendix++;
				if (depth === 0 && appendix) counts = [appendix];
				else {
					counts = counts.slice(0, depth + 1);
					while (counts.length <= depth) counts.push(0);
					counts[depth]++;
				}
				const { format } = numbering;
				const plain = [
					appendix ? letters(counts[0]) : counts[0],
					...counts.slice(1),
				].join(".");
				own = appendix ? plain : headingNumber(counts, format);
				said = words.section(own);
				if (appendix && depth === 0) {
					said = words.appendix(plain);
					if (format === "chinese" || format === "chapter") own = said;
				} else if (own !== plain)
					// "（一）" alone could be any of them.
					said = format === "chinese" ? `“${own}${text}”` : own;
			}
			if (numbering.headings && depth === 0) {
				chapter = own && (appendix ? letters(counts[0]) : String(counts[0]));
				captions.clear();
			}
			headings.push({ block: block.id, level, number: own, text });
		} else {
			const count = (captions.get(kind) ?? 0) + 1;
			captions.set(kind, count);
			own = words.caption(kind, chapter ? `${chapter}-${count}` : `${count}`);
			said = own;
		}
		if (own) numbers.set(block.id, own);
		const target = { block: block.id, kind, label, text: said, title: text };
		targets.push(target);
		if (label)
			if (byLabel.has(label))
				problems.push({ kind: "duplicate", block: block.id, label });
			else byLabel.set(label, target);
	}
	for (const { block, references } of list)
		for (const label of references)
			if (!byLabel.has(label))
				problems.push({ kind: "missing", block: block.id, label });
	return { numbers, headings, targets, byLabel, problems };
}

/**
 * Returns a function that works a document out, and returns the very same
 * result as before while nothing about it changed, as when writing a paragraph.
 */
export function createResolver() {
	let last: Fact[] = [];
	let how = "";
	let said: Words | undefined;
	let result: Resolved | undefined;
	return (
		blocks: readonly DocBlock[],
		numbering: Numbering,
		words: Words,
	): Resolved => {
		const list: Fact[] = [];
		for (const block of blocks) {
			const fact = factOf(block);
			if (fact) list.push(fact);
		}
		const now = `${Boolean(numbering.headings)} ${numbering.from} ${numbering.format}`;
		const same =
			result &&
			how === now &&
			said === words &&
			list.length === last.length &&
			list.every((fact, i) => sameFact(fact, last[i]));
		last = list;
		if (same && result) return result;
		how = now;
		said = words;
		result = work(list, numbering, words);
		return result;
	};
}

/**
 * Something typed next to a reference, or over it, is inside its link, where it
 * cannot be seen: a reference is one "@", the rest goes back to the text.
 * Null: nothing to do.
 */
export function tidyReferences(content: readonly Run[] | undefined) {
	if (!content?.some(isLoose)) return null;
	return content.flatMap((run) => {
		if (!isLoose(run)) return run;
		const { link, ...marks } = run.marks ?? {};
		const at = run.text.indexOf("@");
		const plain = (text: string): Run[] => (text ? [{ text, marks }] : []);
		if (at < 0) return plain(run.text);
		return [
			...plain(run.text.slice(0, at)),
			{ text: "@", marks: { ...marks, link } },
			// Two of the same one next to each other count as one.
			...plain(run.text.slice(at + 1).replace(/^@+$/, "")),
		];
	});
}
type Run = NonNullable<DocBlock["content"]>[number];
const isLoose = (run: Run) =>
	labelOf(run.marks?.link) !== undefined && run.text !== "@";
