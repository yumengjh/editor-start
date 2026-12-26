/** The text of blocks, and the sentences in it. Offsets are UTF-16, as in strings. */
import type { DocBlock } from "./types";

/** Whether a block has text one can point into. */
export const hasText = (block: DocBlock) =>
	Array.isArray(block.content) || block.type === "code";

/** The text of a block, of a code block its code; "" when it has none. */
export function textOf(block: DocBlock): string {
	if (block.type === "code")
		return typeof block.props.code === "string" ? block.props.code : "";
	return (block.content ?? []).map((run) => run.text).join("");
}

/** Whether `index` is between the two halves of one character, as of an emoji. */
export const splitsPair = (text: string, index: number) =>
	index > 0 &&
	index < text.length &&
	(text.charCodeAt(index - 1) & 0xfc00) === 0xd800 &&
	(text.charCodeAt(index) & 0xfc00) === 0xdc00;

/** The line an offset is in, without its line break. */
export function lineAt(text: string, offset: number): [number, number] {
	// lastIndexOf takes -1 for 0, and would find a break after the offset.
	const from = offset > 0 ? text.lastIndexOf("\n", offset - 1) + 1 : 0;
	const to = text.indexOf("\n", offset);
	return [from, to < 0 ? text.length : to];
}

const SPACE = /\s/;
/** These end a sentence wherever they are. */
const WIDE_END = /[。！？；…]/;
/** These are also in numbers, names and addresses. */
const PLAIN_END = /[.!?]/;
const CLOSING = /[”’」』）】》〉〕］｝)\]}»›]/;
/** What a new sentence can begin with right after a plain end, without a space. */
const WIDE_START =
	/[\u2e80-\u2fff\u3040-\u9fff\uac00-\ud7af\uf900-\ufaff“‘「『（《【]/;

/** Never the last word of a sentence. */
const TITLES = new Set("mr mrs ms dr prof st vs cf al approx".split(" "));
/** Only short for something before a number: "No. 5", but "I said no." */
const COUNTED = new Set("no fig vol sec ch eq p pp art".split(" "));
/** The sentence goes on when a small letter follows. */
const TRAILING = new Set("etc inc ltd co corp jr sr".split(" "));

/** Whether the point at `dot` belongs to its word; `next` is what comes after. */
function isShort(text: string, start: number, dot: number, next: string) {
	// "1. Overview", "a. first": a number of a list, not a sentence.
	if (
		dot - start < 8 &&
		/^[\s(（]*(?:\d{1,3}|[A-Za-z])$/.test(text.slice(start, dot))
	)
		return true;
	let from = dot;
	while (from > start && /[A-Za-z.]/.test(text[from - 1])) from--;
	const word = text.slice(from, dot);
	// "e.g.", "U.S."
	if (/^(?:[A-Za-z]\.)+[A-Za-z]$/.test(word)) return true;
	// "J. Smith"
	if (/^[A-HJ-Z]$/.test(word) && /[\s(]/.test(text[from - 1] ?? " "))
		return true;
	const small = word.toLowerCase();
	return (
		TITLES.has(small) ||
		(COUNTED.has(small) && /\d/.test(next)) ||
		(TRAILING.has(small) && /[a-z]/.test(next))
	);
}

/** The sentences of one line, without the space around them. */
function sentencesOf(text: string, from: number, to: number) {
	const found: [number, number][] = [];
	/** Straight quotes look the same at both ends: which are open. */
	const open: Record<string, boolean> = { '"': false, "'": false };
	let start = from;
	/** Punctuation alone is no sentence: "……well". */
	let words = false;
	const add = (end: number) => {
		let [a, b] = [start, end];
		while (a < b && SPACE.test(text[a])) a++;
		while (b > a && SPACE.test(text[b - 1])) b--;
		if (b > a) found.push([a, b]);
		start = end;
		words = false;
	};
	let i = from;
	while (i < to) {
		const char = text[i];
		if (!WIDE_END.test(char) && !PLAIN_END.test(char)) {
			if (char in open) {
				const inWord =
					/\w/.test(text[i - 1] ?? "") && /\w/.test(text[i + 1] ?? "");
				if (!inWord) open[char] = !open[char];
			} else if (!SPACE.test(char)) words = true;
			i++;
			continue;
		}
		let end = i;
		let marks = 0;
		let wide = false;
		for (; end < to; end++) {
			const c = text[end];
			if (WIDE_END.test(c)) wide = true;
			if (WIDE_END.test(c) || PLAIN_END.test(c)) marks++;
			else if (open[c]) open[c] = false;
			else if (!CLOSING.test(c)) break;
		}
		let next = end;
		while (next < to && SPACE.test(text[next])) next++;
		const ends =
			wide ||
			end === to ||
			((next > end || WIDE_START.test(text[end])) &&
				!(
					char === "." &&
					marks === 1 &&
					isShort(text, start, i, text[next] ?? "")
				));
		if (words && ends) add(end);
		i = end;
	}
	add(to);
	return found;
}

/**
 * The sentence at an offset, without the space around it. Between two it is
 * the one that begins there; in the space between them, the one before. A line
 * without words has none: an empty range at its start.
 */
export function sentenceAt(
	text: string,
	offset: number,
): [from: number, to: number] {
	const at = Math.max(0, Math.min(offset, text.length));
	const [from, to] = lineAt(text, at);
	const sentences = sentencesOf(text, from, to);
	let found: [number, number] = sentences[0] ?? [from, from];
	for (const sentence of sentences) if (sentence[0] <= at) found = sentence;
	return found;
}
