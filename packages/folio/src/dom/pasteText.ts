/** Plain text from the clipboard → blocks. No DOM: also runs in Node. */
import { parseMarkdown } from "../markdown";
import { hasPieces } from "../model/pieces";
import { allSchemas, createBlock } from "../model/schema";
import type { Block } from "../model/types";

/** One kind of line break, without invisible characters. iOS apps separate lines with U+2028. */
export function cleanText(text: string): string {
	return text
		.replace(/\r\n?|[\u2028\u2029\u0085\v\f]/g, "\n")
		.replace(/[\u200b\ufeff]/g, "");
}

const SYNTAX = [
	/^ {0,3}#{1,6} +\S/m,
	/^ {0,3}(```|~~~)/m,
	/^ {0,3}>( |$)/m,
	/^ *[-*+] \[[ xX]\] /m,
	/^ {0,3}([-*_])( *\1){2,} *$/m,
	/^ *\|?( *:?-{3,}:? *\|)+( *:?-{3,}:? *)?$/m,
	/^ {0,3}(!\[|<img\s|<p align=)/m,
	/\*\*[^\s*](?:[^\n]*?[^\s*])?\*\*/,
	/~~[^\s~](?:[^\n]*?[^\s~])?~~/,
	/`[^`\n]+`/,
	/\[[^\]\n]+\]\((?:https?:|mailto:|\/|#)[^)\s]*\)/,
	/(?:^|[\s(（])\*[^\s*](?:[^*\n]*[^\s*])?\*(?=$|[\s.,;:!?)，。；：！？）])/m,
	/<u>[^\n]*<\/u>|<span style="|<!-- (?:align|line-height|indent):/,
];

/**
 * Markdown syntax other than list markers, which plain text has too: that of
 * the editor, and what plugins read.
 */
export const looksLikeMarkdown = (text: string) =>
	SYNTAX.some((syntax) => syntax.test(text)) ||
	allSchemas().some((schema) =>
		schema.parsers?.some(({ sign }) => sign && text.search(sign) >= 0),
	) ||
	hasPieces(text);

const ITEM = /^\s*(?:[-*+]|\d{1,3}[.)])[ \t]+\S/m;

/** Markdown becomes its blocks; in other text every line is a paragraph. */
export function textToBlocks(source: string): Block[] {
	const text = cleanText(source).replace(/^\n+|[ \n]+$/g, "");
	if (!text) return [];
	if (looksLikeMarkdown(text) || ITEM.test(text)) return parseMarkdown(text);
	return text
		.split("\n")
		.filter((line) => line.trim())
		.map((line) => createBlock("paragraph", {}, [{ text: line.trimEnd() }]));
}
