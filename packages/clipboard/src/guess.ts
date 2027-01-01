/**
 * Structure in text that has lost all formatting. Phone keyboards put text in
 * from their own clipboard: no HTML, and a space where a table had a tab. Only
 * what the text shows clearly is taken; the paste can be undone to plain text.
 */
import { codeLabel } from "./label";
import type { TextTable } from "./table";

const CJK =
	/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}，。、；：？！…]/u;

/* ------------------------------------------------------------------ */
/* Tables with spaces between the cells                                */
/* ------------------------------------------------------------------ */

/** A row is short, and has few cells: a long line with many spaces is text. */
const LONGEST_ROW = 500;
const MOST_COLUMNS = 20;
const STRONG = 10;
const kindOf = (char: string) =>
	CJK.test(char)
		? "cjk"
		: /[\d%$¥€£~+.-]/.test(char)
			? "digit"
			: /\p{L}/u.test(char)
				? "letter"
				: "other";
/** How likely a space between two kinds of characters separates cells. */
const SCORES: Record<string, number> = {
	// Chinese and Japanese have no spaces between words…
	"cjk cjk": STRONG,
	"other other": 8,
	"cjk other": 6,
	"digit digit": 4,
	"other cjk": 3,
	// …but many write them around numbers and Latin words: `共 18 个`.
	"cjk digit": 3,
	"cjk letter": 2,
	"letter cjk": 2,
	"digit cjk": 0.5,
};
const OPENING = /^["'“‘（(《「【]+/;
const CLOSING = /["'”’）)》」】]+$/;

interface SpacedLine {
	parts: string[];
	/** The score of the space after each part. */
	scores: number[];
	strong: number;
}

function spacedLine(line: string): SpacedLine {
	const parts = line.trim().split(/[ \u00a0]/);
	const scores: number[] = [];
	let quotes = 0;
	let depth = 0;
	for (let i = 0; i + 1 < parts.length; i++) {
		quotes += parts[i].split('"').length - 1;
		depth += parts[i].match(/[（(“「《]/g)?.length ?? 0;
		depth -= parts[i].match(/[）)”」》]/g)?.length ?? 0;
		const left = parts[i].replace(CLOSING, "") || parts[i];
		const right = parts[i + 1].replace(OPENING, "") || parts[i + 1];
		if (quotes % 2 || depth > 0) scores.push(0);
		// Two spaces: an empty cell.
		else if (!left || !right) scores.push(STRONG);
		else {
			const a = kindOf([...left].pop() ?? "");
			const b = kindOf([...right][0]);
			// `方案 A`: a single letter belongs to the word before it.
			const letter = /^\p{Script=Latin}$/u;
			scores.push(
				letter.test(right)
					? 1
					: letter.test(left)
						? 3
						: (SCORES[`${a} ${b}`] ?? 1),
			);
		}
	}
	return { parts, scores, strong: scores.filter((s) => s >= STRONG).length };
}

/** The most likely `columns` cells of a line; null if it has too few. */
function cellsOf(line: SpacedLine, columns: number): string[] | null {
	const { parts, scores } = line;
	if (parts.length < columns) return null;
	const breaks = new Set(
		scores
			.map((score, at) => ({ score, at }))
			.sort((a, b) => b.score - a.score || a.at - b.at)
			.slice(0, columns - 1)
			.map(({ at }) => at),
	);
	return joinParts(parts, (at) => breaks.has(at));
}

function joinParts(parts: string[], isBreak: (at: number) => boolean) {
	const cells = [parts[0]];
	for (let i = 1; i < parts.length; i++)
		if (isBreak(i - 1)) cells.push(parts[i]);
		else cells[cells.length - 1] += ` ${parts[i]}`;
	return cells.map((cell) => cell.trim());
}

/** What is there of a row that the selection cuts off; null if it is too much. */
function cutCells(line: SpacedLine, columns: number, side: "start" | "end") {
	const cells = joinParts(line.parts, (at) => line.scores[at] >= STRONG);
	const missing = Array<string>(Math.max(columns - cells.length, 0)).fill("");
	if (cells.length > columns) return null;
	return side === "start" ? [...missing, ...cells] : [...cells, ...missing];
}

/** Whether a line has likely breaks for all columns, not just enough spaces. */
const isComplete = ({ parts, scores }: SpacedLine, columns: number) =>
	parts.length >= columns &&
	[...scores].sort((a, b) => b - a)[columns - 2] >=
		(parts.length === columns ? 1 : 2);

/** The number of columns that the complete rows agree on, or 0. */
function columnsOf(rows: SpacedLine[]): number {
	const least = Math.max(2, 1 + Math.max(...rows.map((row) => row.strong)));
	let columns = Math.min(MOST_COLUMNS, ...rows.map((row) => row.parts.length));
	for (; columns >= least; columns--) {
		const clear = rows.filter((row) => row.strong === columns - 1).length;
		const fitting = rows.filter(
			(row) =>
				row.parts.length === columns ||
				row.strong === columns - 1 ||
				(row.strong > 0 && isComplete(row, columns)),
		).length;
		// One line at least shows the cells without doubt.
		if (clear && fitting * 2 >= rows.length) return columns;
	}
	return 0;
}

/**
 * A paragraph of lines that all split into the same number of cells. A
 * selection may start and end in the middle of a row.
 */
function spacedTable(
	lines: string[],
	isStart: boolean,
	isEnd: boolean,
): string[][] | null {
	if (lines.length < 2 || !CJK.test(lines.join(""))) return null;
	if (lines.some((line) => line.length > LONGEST_ROW)) return null;
	if (lines.some((line) => /^\s*([-*•]|\d{1,3}[.)])\s/.test(line))) return null;
	const rows = lines.map(spacedLine);
	// `姓名：张三 年龄：20`
	if (rows[0].parts.every((part) => /[：:]/.test(part))) return null;
	const last = rows.length - 1;
	for (const [cutStart, cutEnd] of [
		[false, false],
		[true, false],
		[false, true],
		[true, true],
	]) {
		if ((cutStart && !isStart) || (cutEnd && !isEnd)) continue;
		const whole = rows.slice(cutStart ? 1 : 0, cutEnd ? last : undefined);
		if (whole.length < 2) continue;
		const columns = columnsOf(whole);
		if (!columns || (columns === 2 && (cutStart || cutEnd))) continue;
		if (isStart && !cutStart && !isComplete(rows[0], columns)) continue;
		if (isEnd && !cutEnd && !isComplete(rows[last], columns)) continue;
		// Sentences have to look like rows without any doubt.
		if (
			lines.some((line) => /[。！？；]/.test(line)) &&
			whole.some((row) => row.strong !== columns - 1)
		)
			continue;
		const table = rows.map((row, i) =>
			cutStart && i === 0
				? cutCells(row, columns, "start")
				: cutEnd && i === last
					? cutCells(row, columns, "end")
					: cellsOf(row, columns),
		);
		if (table.some((row) => !row)) continue;
		if (columns > 2 || isTwoColumns(lines, rows, table as string[][]))
			return table as string[][];
	}
	return null;
}

/** Verses and names also have two halves; a table has a short header. */
function isTwoColumns(lines: string[], rows: SpacedLine[], table: string[][]) {
	const body = lines.slice(1);
	const average = body.reduce((n, line) => n + line.length, 0) / body.length;
	const [, first, ...others] = table;
	return (
		lines.length > 2 &&
		lines[0].length <= 12 &&
		lines[0].length <= average * 0.7 &&
		rows.every((row) => row.strong === 1) &&
		others.some((row) => row.some((c, k) => c.length !== first[k].length))
	);
}

/** Tables whose tabs became spaces: paragraphs of their own, by their first line. */
export function spacedTables(lines: string[]): Map<number, TextTable> {
	const found = new Map<number, TextTable>();
	for (let i = 0; i < lines.length; ) {
		if (!lines[i].trim()) {
			i++;
			continue;
		}
		const from = i;
		while (i < lines.length && lines[i].trim()) i++;
		const rows = spacedTable(
			lines.slice(from, i),
			from === 0,
			i === lines.length,
		);
		if (rows) found.set(from, { end: i, rows });
	}
	return found;
}

/* ------------------------------------------------------------------ */
/* Headings                                                            */
/* ------------------------------------------------------------------ */

const NUMBERED =
	/^([一二三四五六七八九十]{1,3}[、.．]|第[一二三四五六七八九十\d]{1,3}(章|节|部分|阶段)|(Part|Chapter|Section) \d+\b)\s*\S/;
const SMALLER =
	/^([（(][一二三四五六七八九十]{1,3}[)）]|第[一二三四五六七八九十\d]{1,3}步|步骤 ?[一二三四五六七八九十\d]{1,3}|(Step|Phase) \d+\b|\p{Extended_Pictographic}\ufe0f?)\s*\S/u;

/**
 * Levels of the lines that are headings: numbered like one, short, without a
 * full stop, alone between blank lines and with other text below.
 */
export function guessHeadings(
	lines: string[],
	followed: boolean,
): Map<number, number> {
	const kind = (line: string) =>
		NUMBERED.test(line) ? 2 : SMALLER.test(line) ? 3 : 0;
	const found = new Map<number, number>();
	lines.forEach((raw, i) => {
		const line = raw.trim();
		const level = kind(line);
		if (!level || line.length > 60 || /[。！？；：，、,.;:!?]$/.test(line))
			return;
		if (lines[i - 1]?.trim() || lines[i + 1]?.trim()) return;
		let next = i + 1;
		while (next < lines.length && !lines[next].trim()) next++;
		// One after another they are a list.
		if (next === lines.length ? !followed : kind(lines[next].trim()) === level)
			return;
		found.set(i, level);
	});
	if (![...found.values()].includes(2))
		for (const at of found.keys()) found.set(at, 2);
	return found;
}

/* ------------------------------------------------------------------ */
/* Code                                                                */
/* ------------------------------------------------------------------ */

export interface TextCode {
	/** The line after the code. */
	end: number;
	code: string;
	language: string;
}

const STATEMENT =
	/^(import\s+[\w{*"'.]|from\s+[\w.]+\s+import\s|export\s+\S|const\s+[\w{[]|let\s+[\w{[]+.*=|var\s+\w+|def\s+\w+\s*\(|class\s+\w+.*[{:(]$|(async\s+)?function\b.*\(|await\s+\w|return\b.*[;)\]}\w"']$|return$|(public|private|protected|static|final)\s+\w+|void\s+\w+\(|#include\s*[<"]|#!\/|using\s+[\w.]+;|package\s+[\w.]+;?$|func\s+[\w(]|fn\s+\w+|(if|for|while|switch|catch)\s*\(|(if|elif|for|while|with|except|try|else|case)\b.*:$|(else|try|do)\b.*\{$|(SELECT|INSERT INTO|CREATE (TABLE|INDEX|DATABASE)|ALTER TABLE|DELETE FROM|FROM|WHERE|GROUP BY|ORDER BY)\s+\S)/;
const COMMAND =
	/^(\$ \S|sudo\s|npm (i|ci|install|run|init|create|start|test|publish)\b|(npx|pnpm|yarn|docker|kubectl|brew|curl|wget|chmod|mkdir)\s+\S|pip3? install\s|git (add|branch|checkout|clone|commit|init|merge|pull|push|rebase|status|switch)\b|cd\s+\S+$|apt(-get)?\s+\S|python3?\s+\S+|node\s+\S+\.\w+)/;
const SHAPE =
	/[{;]$|^[\])}]+[\]);,]*$|=>|\($|^[\w.$[\]"']+(\s*:\s*[\w[\]<>| ]+)?\s*[-+*/|&]?=\s*\S|^[\w.$]+\(.*\)[;:,]?$|^"[^"]+"\s*:\s*\S|^@\w+|^<[/!]?[a-zA-Z][^>]*>/;
const STRINGS = /"[^"]*"|'[^']*'|`[^`]*`/g;
const COMMENT = /(^|\s)(\/\/|#|--|\/\*|<!--).*$|^\s*\*(\s.*)?$/;

const isComment = (line: string) =>
	/^\s*(\/\/|#|--|\/\*|\*|<!--)/.test(line) && !line.trim().startsWith("#!");
const isCode = (line: string) => {
	const text = line.trim();
	return STATEMENT.test(text) || COMMAND.test(text) || SHAPE.test(text);
};
const isTag = (line: string) => /^\s*<[/!]?[a-zA-Z][^>]*>/.test(line);
const isSentence = (text: string) =>
	/^[A-Z][^\s(){};=<>]*\s/.test(text) &&
	/[.:!?]$/.test(text) &&
	text.split(/\s+/, 4).length === 4;
/** Words for people, outside strings and comments; list items too. */
const isProse = (line: string) =>
	!isTag(line) &&
	(CJK.test(line.replace(STRINGS, "").replace(COMMENT, "")) ||
		/^\s*(\d{1,3}[.)、]\s|[•◦▪])/.test(line) ||
		isSentence(line.trim()));

/** `python`, `复制代码`: the header of a code block, copied along. */
function headerLabel(line: string | undefined): string | null {
	const text = line?.trim();
	return text && text.length <= 30 ? codeLabel(text) : null;
}

/** More lines than this above code are not its header. */
const HEADER_LINES = 4;
/** After so many lines it shows whether a header has code below. */
const ENOUGH_LINES = 40;
/** Lines of a formula look like assignments, and are not for this plugin. */
const FORMULA = /^\s*(\$\$|\\\[|\\begin\{)/;

function codeAt(lines: string[], at: number): TextCode | { end: number } {
	let from = at;
	let language = "";
	let label = headerLabel(lines[from]);
	const labelled = label !== null;
	for (let n = 0; label !== null && n < HEADER_LINES; n++) {
		language ||= label;
		from++;
		while (from < lines.length && !lines[from].trim()) from++;
		label = headerLabel(lines[from]);
	}
	let end = from;
	let code = 0;
	let near = 0;
	let filled = 0;
	for (let i = from; i < lines.length; i++) {
		const line = lines[i];
		if (!line.trim()) continue;
		if (isProse(line)) break;
		const certain =
			isCode(line) || (labelled && /^\s*(- )?[\w"'.-]+:(\s|$)/.test(line));
		const close = certain || isComment(line) || /^(\s{2,}|\t)/.test(line);
		// After a blank line only what is clearly code goes on.
		if (end < i && (!close || headerLabel(line) !== null)) break;
		if (certain) code++;
		if (close) near++;
		filled++;
		if (labelled && filled >= ENOUGH_LINES && near * 3 < filled) break;
		end = i + 1;
	}
	const enough = labelled
		? code >= 1 && near * 3 >= filled
		: code >= 2 && filled >= 3 && near * 5 >= filled * 3;
	if (!enough) return { end: Math.max(labelled ? at + 1 : end, at + 1) };
	const text = lines.slice(from, end).join("\n").trimEnd();
	return { end, code: text, language };
}

/** Code between other lines, by its first line: the header if there is one. */
export function guessCode(lines: string[]): Map<number, TextCode> {
	const found = new Map<number, TextCode>();
	if (lines.some((line) => FORMULA.test(line))) return found;
	for (let i = 0; i < lines.length; ) {
		if (!lines[i].trim()) {
			i++;
			continue;
		}
		const code = codeAt(lines, i);
		if ("code" in code) found.set(i, code);
		i = code.end;
	}
	return found;
}
