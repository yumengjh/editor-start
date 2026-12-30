/** How much there is in a document, for statistics: nobody has to count by reading. */
import { type Block, countWords, plainTextOf } from "../core";
import { isLimit } from "../model/tidy";

/** A block, as far as it is counted. */
export interface Passage {
	kind: string;
	text: string;
	/** Of a to-do. */
	done?: boolean;
}

export interface Amount {
	/** As the editor counts: a Chinese, Japanese or Korean character is one. */
	words: number;
	/** Without spaces. */
	characters: number;
	/** Without empty paragraphs. */
	blocks: number;
	/** Of every kind of block, how many. */
	kinds: Record<string, number>;
	todos: { done: number; open: number };
	/** How often each of the phrases is there, in their order. */
	found: number[];
}

const isLetter = (char = "") => /[\p{Script=Latin}\p{N}]/u.test(char);

/** "cat" is that in "category"; Chinese has nothing between its words. */
export const isPartOfWord = (text: string, from: number, to: number) =>
	(isLetter(text[from]) && isLetter(text[from - 1])) ||
	(isLetter(text[to - 1]) && isLetter(text[to]));

/** How often it is there, whatever its case; one does not begin within another. */
function timesIn(text: string, phrase: string, whole: boolean): number {
	let times = 0;
	let at = text.indexOf(phrase);
	while (at >= 0) {
		const end = at + phrase.length;
		const isPart = whole && isPartOfWord(text, at, end);
		if (!isPart) times++;
		at = text.indexOf(phrase, isPart ? at + 1 : end);
	}
	return times;
}

/** `whole`: only whole words, for languages with spaces between them. */
export function amountOf(
	passages: readonly Passage[],
	phrases: readonly string[] = [],
	whole = false,
): Amount {
	const amount: Amount = {
		words: 0,
		characters: 0,
		blocks: 0,
		// Any name can be a kind.
		kinds: Object.create(null),
		todos: { done: 0, open: 0 },
		found: phrases.map(() => 0),
	};
	const looked = phrases.map((phrase) => phrase.trim().toLowerCase());
	for (const { kind, text, done } of passages) {
		if (kind === "paragraph" && !text.trim()) continue;
		amount.blocks++;
		amount.kinds[kind] = (amount.kinds[kind] ?? 0) + 1;
		if (kind === "todo") amount.todos[done ? "done" : "open"]++;
		amount.words += countWords(text);
		amount.characters += text.replace(/\s/g, "").length;
		if (!looked.length) continue;
		const lower = text.toLowerCase();
		for (const [i, phrase] of looked.entries())
			if (phrase) amount.found[i] += timesIn(lower, phrase, whole);
	}
	return amount;
}

/** One broken block is there, and says nothing. */
export const passagesOf = (blocks: readonly Block[]): Passage[] =>
	blocks.map((block) => {
		let text = "";
		try {
			text = String(plainTextOf(block) ?? "");
		} catch (error) {
			if (isLimit(error)) throw error;
		}
		return { kind: block.type, text, done: block.props.checked === true };
	});
