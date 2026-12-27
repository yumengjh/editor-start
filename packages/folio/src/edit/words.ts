/**
 * Words that become others wherever they are, by a rule: in a long document
 * nobody has to read all of it for that. They are words as one sees them; how
 * they look stays.
 */
import { type Block, type Run, textOf } from "../core";
import { isPartOfWord } from "./amount";
import { wrong } from "./look";

export interface WordRule {
	/** All at once: two can change places. */
	words: readonly { from: string; to: string }[];
	any_case?: boolean;
	/** `cat` is not in `category` then. */
	whole_words?: boolean;
	/** Left alone where they are part of one of these. */
	except?: readonly string[];
	/** Blocks to leave alone. */
	except_blocks?: readonly string[];
	/** Only what is under this heading. */
	section?: string;
	/** Also in code. */
	code?: boolean;
}

interface Match {
	from: number;
	to: number;
	/** Which of the words. */
	word: number;
}
export interface WordPlace {
	block: string;
	/** What is around it, with it in `[[…]]`. */
	text: string;
	word: number;
}

/** Letters shown before and after a place. */
const AROUND = 30;
const isLowSurrogate = (text: string, at: number) =>
	/[\udc00-\udfff]/.test(text[at] ?? "") &&
	/[\ud800-\udbff]/.test(text[at - 1] ?? "");

/** The blocks from a heading up to the next one that is not beneath it. */
export function sectionIn(
	blocks: readonly Block[],
	section: string,
): [from: number, to: number] | null {
	const from = blocks.findIndex(({ id }) => id === section);
	if (from < 0 || blocks[from].type !== "heading") return null;
	const level = Number(blocks[from].props.level) || 1;
	let to = from + 1;
	while (
		to < blocks.length &&
		!(
			blocks[to].type === "heading" &&
			(Number(blocks[to].props.level) || 1) <= level
		)
	)
		to++;
	return [from, to];
}

/** What a rule comes to in these blocks. */
export class Replacing {
	readonly places: WordPlace[] = [];
	/** By the place of the block among all. */
	private readonly made = new Map<number, Block>();
	private readonly wanted: string[];
	private readonly spared: string[];

	constructor(
		blocks: readonly Block[],
		private readonly rule: WordRule,
	) {
		const { words, except = [], section, except_blocks = [] } = rule;
		const fold = (text: string) => (rule.any_case ? text.toLowerCase() : text);
		this.wanted = words.map(({ from }) => fold(from));
		this.spared = except.map(fold).filter(Boolean);
		if (this.wanted.some((word) => !word)) wrong("`from` is empty.");
		if (new Set(this.wanted).size < this.wanted.length)
			wrong("The same words are in `from` twice.");
		if (words.every(({ from, to }) => from === to))
			wrong("`from` and `to` are the same.");
		const [start, end] =
			section === undefined
				? [0, blocks.length]
				: (sectionIn(blocks, section) ??
					wrong("There is no heading with this id."));
		const left = new Set(except_blocks);
		for (let at = start; at < end; at++) {
			const block = blocks[at];
			if (left.has(block.id)) continue;
			const next = this.block(block);
			if (next !== block) this.made.set(at, next);
		}
	}

	blocks(): ReadonlyMap<number, Block> {
		return this.made;
	}

	private block(block: Block): Block {
		if (block.type === "code") {
			const { code } = block.props;
			if (!this.rule.code || typeof code !== "string") return block;
			const [run] = this.runs(block.id, [{ text: code }]);
			const next = run?.text ?? "";
			return next === code
				? block
				: { ...block, props: { ...block.props, code: next } };
		}
		let next = block;
		if (Array.isArray(block.content)) {
			const content = this.runs(block.id, block.content);
			if (content !== block.content) next = { ...next, content };
		}
		const { rows } = block.props;
		// What is said below a picture is its `alt`, until it has a caption.
		const said =
			block.type === "image" && typeof block.props.caption !== "string"
				? "alt"
				: "caption";
		const caption = block.props[said];
		if (block.type === "table" && Array.isArray(rows)) {
			let different = false;
			const made = rows.map((row) =>
				Array.isArray(row)
					? row.map((cell) => {
							if (!Array.isArray(cell)) return cell;
							const runs = this.runs(block.id, cell);
							if (runs !== cell) different = true;
							return runs;
						})
					: row,
			);
			if (different) next = { ...next, props: { ...next.props, rows: made } };
		}
		if (typeof caption === "string" && caption) {
			const [run] = this.runs(block.id, [{ text: caption }]);
			const text = run?.text ?? "";
			if (text !== caption)
				next = { ...next, props: { ...next.props, [said]: text } };
		}
		return next;
	}

	/** From the left, and of two that begin at one place the longer one. */
	private matches(text: string): Match[] {
		const lower = this.rule.any_case ? text.toLowerCase() : text;
		// Hardly any letter is of another length then; those are taken as they are.
		const within = lower.length === text.length ? lower : text;
		if (!this.wanted.some((word) => within.includes(word))) return [];
		const spansOf = (word: string): [number, number][] => {
			const spans: [number, number][] = [];
			for (
				let at = within.indexOf(word);
				at >= 0;
				at = within.indexOf(word, at + 1)
			)
				spans.push([at, at + word.length]);
			return spans;
		};
		const spared = this.spared.flatMap(spansOf);
		const all = this.wanted.flatMap((each, word) =>
			spansOf(each).map(([from, to]): Match => ({ from, to, word })),
		);
		all.sort((a, b) => a.from - b.from || b.to - a.to);
		const matches: Match[] = [];
		let end = 0;
		for (const match of all) {
			const { from, to } = match;
			if (
				from < end ||
				spared.some(([start, stop]) => from < stop && to > start) ||
				isLowSurrogate(text, from) ||
				isLowSurrogate(text, to) ||
				(this.rule.whole_words && isPartOfWord(text, from, to))
			)
				continue;
			matches.push(match);
			end = to;
		}
		return matches.filter(
			({ from, to, word }) => text.slice(from, to) !== this.rule.words[word].to,
		);
	}

	private runs(block: string, runs: Run[]): Run[] {
		// Code within a line is code.
		const text = this.rule.code
			? textOf(runs)
			: runs
					.map((run) =>
						run.marks?.code ? "\uffff".repeat(run.text.length) : run.text,
					)
					.join("");
		const matches = this.matches(text);
		if (!matches.length) return runs;
		const seen = textOf(runs);
		for (const { from, to, word } of matches) {
			let start = Math.max(0, from - AROUND);
			let end = Math.min(seen.length, to + AROUND);
			if (isLowSurrogate(seen, start)) start++;
			if (isLowSurrogate(seen, end)) end--;
			this.places.push({
				block,
				word,
				text: `${start ? "…" : ""}${seen.slice(start, from)}[[${seen.slice(from, to)}]]${seen.slice(to, end)}${end < seen.length ? "…" : ""}`,
			});
		}
		const made: Run[] = [];
		let at = 0;
		let next = 0;
		for (const run of runs) {
			const stop = at + run.text.length;
			let words = "";
			let done = at;
			while (next < matches.length && matches[next].from < stop) {
				const { from, to, word } = matches[next];
				// It looks like its first letter did; the rest of it is gone.
				if (from >= at)
					words += seen.slice(done, from) + this.rule.words[word].to;
				done = Math.min(to, stop);
				if (to > stop) break;
				next++;
			}
			words += seen.slice(done, stop);
			if (words) made.push(words === run.text ? run : { ...run, text: words });
			at = stop;
		}
		return made;
	}
}

export interface WordsFound {
	places: number;
	/** In so many blocks. */
	blocks: number;
	/** How often each of the words is there, in their order. */
	times: number[];
	/** Some of them. */
	examples: { block: string; text: string }[];
}

/**
 * How often the words are there, with examples: first of all one of each that
 * has other letters beside it, as there are the exceptions ("cache" in "cached").
 */
export function wordsFound(
	blocks: readonly Block[],
	rule: WordRule,
	most = 40,
): WordsFound {
	const { places } = new Replacing(blocks, rule);
	const times = rule.words.map(() => 0);
	const kinds = new Map<string, number>();
	for (const [i, { text, word }] of places.entries()) {
		times[word]++;
		const at = text.indexOf("[[");
		const end = text.indexOf("]]", at);
		const kind = `${word} ${text[at - 1] ?? ""} ${text[end + 2] ?? ""}`;
		if (!kinds.has(kind)) kinds.set(kind, i);
	}
	const chosen = new Set([...kinds.values()].slice(0, most));
	const step = Math.max(1, places.length / most);
	for (let i = 0; i < places.length && chosen.size < most; i += step)
		chosen.add(Math.floor(i));
	return {
		places: places.length,
		blocks: new Set(places.map(({ block }) => block)).size,
		times,
		examples: [...chosen]
			.sort((a, b) => a - b)
			.map((i) => ({ block: places[i].block, text: places[i].text })),
	};
}
