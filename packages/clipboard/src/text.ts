/** Plain text from the clipboard → blocks. No DOM: also runs in Node. */
import type { Block, PasteTools, Run } from "./editor";
import { guessCode, guessHeadings, spacedTables } from "./guess";
import { completeTables, tabsToMarkdown, tabTables } from "./table";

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
const TABLE = /^ *\|?( *:?-{3,}:? *\|)+( *:?-{3,}:? *)?$/m;

/** Syntax that is Markdown even in a code editor, where `# x` may be a comment. */
export const surelyMarkdown = (text: string) =>
	/^ {0,3}(```|#{2,6} +\S)/m.test(text) || TABLE.test(text);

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

const tableBlock = (rows: string[][], tools: PasteTools) =>
	tools.createBlock("table", {
		rows: rows.map((row) =>
			row.map((cell): Run[] => (cell ? [{ text: cell }] : [])),
		),
		align: rows[0].map(() => null),
	});

export interface ReadText {
	blocks: Block[];
	/** Some of it was guessed from the words alone. */
	guessed: boolean;
}

/**
 * Markdown becomes its blocks; in other text every line is a block of its own.
 * `guess` also looks for tables, headings and code that lost their formatting.
 */
export function readLines(
	source: string,
	tools: PasteTools,
	guess: boolean,
): ReadText {
	const text = cleanText(source).replace(/^\n+|[ \n]+$/g, "");
	if (!text) return { blocks: [], guessed: false };
	const lines = completeTables(text.split("\n"));
	if (!guess || surelyMarkdown(lines.join("\n")))
		return linesToBlocks(lines, tools, guess, false);
	// Code first: its comments look like Markdown headings.
	const codes = guessCode(lines);
	const blocks: Block[] = [];
	let guessed = codes.size > 0;
	let from = 0;
	const add = (to: number | undefined) => {
		const read = linesToBlocks(
			lines.slice(from, to),
			tools,
			true,
			to !== undefined,
		);
		for (const block of read.blocks) blocks.push(block);
		guessed ||= read.guessed;
	};
	for (const [at, { end, code, language }] of codes) {
		add(at);
		blocks.push(tools.createBlock("code", { code, language }));
		from = end;
	}
	add(undefined);
	return { blocks, guessed };
}

export const textToBlocks = (source: string, tools: PasteTools): Block[] =>
	readLines(source, tools, false).blocks;

/** `followed`: there is more after these lines. */
function linesToBlocks(
	lines: string[],
	tools: PasteTools,
	guess: boolean,
	followed: boolean,
): ReadText {
	if (tools.isMarkdown(lines.join("\n")))
		return {
			blocks: tools.parseMarkdown(
				markdownBullets(tabsToMarkdown(lines)).join("\n"),
			),
			guessed: false,
		};
	const written = markdownBullets(lines);
	const tables = tabTables(lines);
	const spaced = guess && !tables.size ? spacedTables(lines) : null;
	for (const [at, table] of spaced ?? []) tables.set(at, table);
	const headings = guess ? guessHeadings(lines, followed) : null;
	const out: Block[] = [];
	for (let i = 0; i < written.length; ) {
		const table = tables.get(i);
		const level = headings?.get(i);
		if (table) {
			out.push(tableBlock(table.rows, tools));
			i = table.end;
		} else if (level) {
			const content = [{ text: lines[i++].trim() }];
			out.push(tools.createBlock("heading", { level }, content));
		} else if (!written[i].trim()) i++;
		else if (ITEM.test(written[i])) {
			const from = i++;
			// Items, blank lines between them and indented further lines.
			while (
				i < written.length &&
				!tables.has(i) &&
				(!written[i].trim() ||
					ITEM.test(written[i]) ||
					/^(?: {2,}|\t)/.test(written[i]))
			)
				i++;
			out.push(
				...tools.parseMarkdown(
					written
						.slice(from, i)
						.map((l) => l.replace(/^\s+/, (s) => s.replace(/\t/g, "  ")))
						.join("\n"),
				),
			);
		} else
			out.push(
				tools.createBlock("paragraph", {}, [{ text: written[i++].trimEnd() }]),
			);
	}
	return { blocks: out, guessed: !!(spaced?.size || headings?.size) };
}
