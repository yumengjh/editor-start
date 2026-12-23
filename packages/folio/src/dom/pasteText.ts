/** Plain text from the clipboard → blocks. No DOM: also runs in Node. */
import { parseMarkdown } from "../markdown";
import { createBlock } from "../model/schema";
import type { Block, Run } from "../model/types";

/** One kind of line break, without invisible characters. iOS apps separate lines with U+2028. */
export function cleanText(text: string): string {
	return text
		.replace(/\r\n?|[\u2028\u2029\u0085\v\f]/g, "\n")
		.replace(/[\u200b\ufeff]/g, "");
}

/** Bullets that apps write as characters when they copy a list as text. */
export const BULLET = /^([•◦▪▫‣⁃●○■□∙]\s*|·\s+)(?=\S)/;
/** How deep a bullet character usually sits: • then ◦ then ▪. */
export const bulletDepth = (bullet: string) =>
	/^[◦○]/.test(bullet) ? 1 : /^[▪▫■□]/.test(bullet) ? 2 : 0;

const FENCE = /^\s*(`{3,}|~{3,})/;
const BLOCK_SYNTAX = [
	/^ {0,3}#{1,6} +\S/m,
	/^ {0,3}(```|~~~)/m,
	/^ {0,3}>( |$)/m,
	/^ *[-*+] \[[ xX]\] /m,
	/^ {0,3}([-*_])( *\1){2,} *$/m,
	/^ *\|?( *:?-{3,}:? *\|)+( *:?-{3,}:? *)?$/m,
	/^ {0,3}(!\[|<img\s|<p align=)/m,
];
const INLINE_SYNTAX = [
	/\*\*[^\s*](?:[^\n]*?[^\s*])?\*\*/,
	/~~[^\s~](?:[^\n]*?[^\s~])?~~/,
	/`[^`\n]+`/,
	/\[[^\]\n]+\]\((?:https?:|mailto:|\/|#)[^)\s]*\)/,
	/(?:^|[\s(（])\*[^\s*](?:[^*\n]*[^\s*])?\*(?=$|[\s.,;:!?)，。；：！？）])/m,
	/<u>[^\n]*<\/u>|<span style="|<!-- (?:align|line-height|indent):/,
];

/** Markdown syntax other than list markers, which plain text has too. */
export const looksLikeMarkdown = (text: string) =>
	[...BLOCK_SYNTAX, ...INLINE_SYNTAX].some((syntax) => syntax.test(text));

/** Syntax that is Markdown even in a code editor, where `# x` may be a comment. */
export const surelyMarkdown = (text: string) =>
	/^ {0,3}(```|#{2,6} +\S)/m.test(text) || BLOCK_SYNTAX[5].test(text);

/** Write bullet characters as Markdown list items; code fences stay as they are. */
function markdownBullets(lines: string[]): string[] {
	let fence = "";
	return lines.map((line) => {
		const mark = line.match(FENCE)?.[1];
		if (mark && (!fence || mark.startsWith(fence))) {
			fence = fence ? "" : mark;
			return line;
		}
		if (fence) return line;
		const space = line.match(/^\s*/)?.[0] ?? "";
		const rest = line.slice(space.length);
		const bullet = rest.match(BULLET)?.[0];
		if (!bullet) return line;
		const indent =
			space.replace(/\t/g, "  ") || "  ".repeat(bulletDepth(bullet));
		return `${indent}- ${rest.slice(bullet.length)}`;
	});
}

const ITEM = /^\s*(?:[-*+]|\d{1,3}[.)])[ \t]+\S/;

/** Cells copied as text: the same number of tabs in every line. */
function tabTable(lines: string[]): Block | null {
	const tabs = lines[0].split("\t").length;
	if (lines.length < 2 || tabs < 2 || !lines[0].split("\t")[0].trim())
		return null;
	const rows = lines.map((line) => line.split("\t"));
	if (rows.some((row) => row.length !== tabs)) return null;
	return createBlock("table", {
		rows: rows.map((row) =>
			row.map((cell): Run[] => (cell.trim() ? [{ text: cell.trim() }] : [])),
		),
		align: Array(tabs).fill(null),
	});
}

/** Markdown becomes its blocks; in other text every line is a block of its own. */
export function textToBlocks(source: string): Block[] {
	const text = cleanText(source).replace(/^\n+|[ \n]+$/g, "");
	if (!text) return [];
	const lines = text.split("\n");
	if (looksLikeMarkdown(text))
		return parseMarkdown(markdownBullets(lines).join("\n"));
	const written = markdownBullets(lines);
	const table = written.some((l) => ITEM.test(l)) ? null : tabTable(lines);
	if (table) return [table];
	const out: Block[] = [];
	for (let i = 0; i < written.length; ) {
		if (!written[i].trim()) i++;
		else if (ITEM.test(written[i])) {
			const from = i++;
			// Items, blank lines between them and indented further lines.
			while (
				i < written.length &&
				(!written[i].trim() ||
					ITEM.test(written[i]) ||
					/^(?: {2,}|\t)/.test(written[i]))
			)
				i++;
			out.push(
				...parseMarkdown(
					written
						.slice(from, i)
						.map((l) => l.replace(/^\s+/, (s) => s.replace(/\t/g, "  ")))
						.join("\n"),
				),
			);
		} else
			out.push(
				createBlock("paragraph", {}, [{ text: written[i++].trimEnd() }]),
			);
	}
	return out;
}
