/**
 * Tables in plain text: cells separated by tabs (browsers), and Markdown tables
 * of which only a part was selected. No DOM: also runs in Node.
 */
export interface TextTable {
	/** The line after the table. */
	end: number;
	rows: string[][];
}

/** The line of dashes in a Markdown table. */
const SEPARATOR = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

/** The cells of a line of a Markdown table. */
function splitRow(line: string): string[] {
	const row = line.trim().replace(/^\|/, "");
	const inner = /[^\\]\|$|^\|$/.test(row) ? row.slice(0, -1) : row;
	const cells = [""];
	for (const part of inner.match(/\\\||\||[^\\|]+|\\/g) ?? []) {
		if (part === "|") cells.push("");
		else cells[cells.length - 1] += part === "\\|" ? "|" : part;
	}
	return cells.map((cell) => cell.trim());
}

const blanks = (n: number): string[] => Array(n).fill("");
const cellsOf = (line: string) => line.split("\t").map((cell) => cell.trim());

/** Which lines are inside code fences, the fences included. */
function fencedLines(lines: string[]): boolean[] {
	let fence = "";
	return lines.map((line) => {
		const mark = line.match(/^\s*(`{3,}|~{3,})/)?.[1];
		if (!mark || (fence && !mark.startsWith(fence))) return fence !== "";
		fence = fence ? "" : mark;
		return true;
	});
}

/* ------------------------------------------------------------------ */
/* Tabs                                                                */
/* ------------------------------------------------------------------ */

const MARKER = /^\s*(?:[•◦▪▫‣⁃●○■□∙·*+-]|\d{1,3}[.)])\s+/;
/** A tab between cells, not the one after a list marker. */
const isTabRow = (line: string) =>
	line.includes("\t") && line.replace(MARKER, "").includes("\t");

/**
 * Lines with tabs → rows of the same length. A selection may start or end in
 * the middle of a row, and a cell with a line break splits its row; both need
 * complete rows to compare with. Other uneven lines are not a table.
 */
function evenRows(
	lines: string[],
	isStart: boolean,
	isEnd: boolean,
	/** Columns of the table that these lines may continue. */
	known = 0,
): string[][] | null {
	const rows = lines.map(cellsOf);
	const columns = Math.max(...rows.map((row) => row.length));
	if (rows.every((row) => row.length === columns)) return rows;
	const complete = rows.filter((row) => row.length === columns).length;
	if (columns < 3 || (columns !== known && complete < 2)) return null;
	const out: string[][] = [];
	for (let i = 0; i < rows.length; i++) {
		let row = rows[i];
		const missing = columns - row.length;
		if (missing && i === 0 && columns !== known) {
			if (!isStart) return null;
			row = [...blanks(missing), ...row];
		}
		while (row.length < columns && i + 1 < rows.length) {
			const [first, ...rest] = rows[++i];
			row = [...row.slice(0, -1), `${row[row.length - 1]}\n${first}`, ...rest];
		}
		if (row.length < columns && isEnd)
			row = [...row, ...blanks(columns - row.length)];
		if (row.length !== columns) return null;
		out.push(row);
	}
	return out;
}

/** Tables written with tabs, by their first line. Other text may surround them. */
export function tabTables(lines: string[]): Map<number, TextTable> {
	const found = new Map<number, TextTable>();
	const fenced = fencedLines(lines);
	const isRow = lines.map((line, i) => !fenced[i] && isTabRow(line));
	let previous: TextTable | null = null;
	for (let i = 0; i < lines.length; ) {
		if (!isRow[i]) {
			i++;
			continue;
		}
		const from = i;
		while (i < lines.length && isRow[i]) i++;
		const rows = evenRows(
			lines.slice(from, i),
			from === 0,
			i === lines.length,
			previous?.rows[0].length,
		);
		if (!rows) {
			previous = null;
			continue;
		}
		const columns = rows[0].length;
		// The last cell of the row above has line breaks: its further lines have no tabs.
		const between = previous ? lines.slice(previous.end, from) : [];
		if (
			previous &&
			previous.rows[0].length === columns &&
			(columns > 2 || previous.rows.length > 1) &&
			between.length <= 3 &&
			between.every((l, k) => {
				const at = (previous as TextTable).end + k;
				return l.trim() && !fenced[at] && !MARKER.test(l);
			})
		) {
			const above = previous.rows[previous.rows.length - 1];
			above[columns - 1] = [above[columns - 1], ...between]
				.map((l) => l.trim())
				.join("\n")
				.trim();
			previous.rows.push(...rows);
			previous.end = i;
			continue;
		}
		previous = { end: i, rows };
		// Indented text starts with a tab; so does a table with an empty corner.
		const corner =
			columns > 2 && rows[0][1] && rows.slice(1).every((row) => row[0]);
		if (rows[0][0] || corner || (from === 0 && !lines[0].startsWith("\t")))
			found.set(from, previous);
	}
	for (const [from, table] of found)
		if (table.rows.length < 2) found.delete(from);
	return found;
}

/* ------------------------------------------------------------------ */
/* Markdown                                                            */
/* ------------------------------------------------------------------ */

const markdownRow = (cells: string[]) =>
	`| ${cells
		.map((c) => c.replace(/\|/g, "\\|").replace(/\n/g, "<br>") || " ")
		.join(" | ")} |`;

const markdownTable = (rows: string[][], separator?: string[]) => [
	markdownRow(rows[0]),
	markdownRow(separator ?? rows[0].map(() => "---")),
	...rows.slice(1).map(markdownRow),
];

/** Write tables with tabs as Markdown, for text that is Markdown otherwise. */
export function tabsToMarkdown(lines: string[]): string[] {
	const tables = tabTables(lines);
	if (!tables.size) return lines;
	const out: string[] = [];
	for (let i = 0; i < lines.length; ) {
		const table = tables.get(i);
		if (table) {
			out.push("", ...markdownTable(table.rows), "");
			i = table.end;
		} else out.push(lines[i++]);
	}
	return out;
}

const isPipeRow = (line = "") => /^\s*\|.*\|\s*$/.test(line);
const isSeparator = (line = "") => line.includes("|") && SEPARATOR.test(line);

/**
 * Complete Markdown tables that lost something: the line of dashes or the
 * start of the first row (only a part was selected), or that got blank lines
 * between their rows. Complete tables and other lines stay as they are.
 */
export function completeTables(lines: string[]): string[] {
	const fenced = fencedLines(lines);
	const out: string[] = [];
	for (let i = 0; i < lines.length; ) {
		const cut = i === 0 && lines[0].includes("|") && isPipeRow(lines[1]);
		if (fenced[i] || !(cut || isPipeRow(lines[i]))) {
			out.push(lines[i++]);
			continue;
		}
		const step = !lines[i + 1]?.trim() && isPipeRow(lines[i + 2]) ? 2 : 1;
		const table = [lines[i]];
		let end = i + 1;
		for (let at = i + step; at < lines.length; at += step) {
			const last = at === lines.length - 1 && /^\s*\|/.test(lines[at]);
			if (fenced[at] || !(isPipeRow(lines[at]) || last)) break;
			if (step === 2 && lines[at - 1].trim()) break;
			table.push(lines[at]);
			end = at + 1;
		}
		const fixed = completeTable(table, step === 2, i === 0);
		out.push(...(fixed ?? lines.slice(i, end)));
		i = end;
	}
	return out;
}

function completeTable(
	table: string[],
	spaced: boolean,
	isStart: boolean,
): string[] | null {
	const at = table.findIndex(isSeparator);
	const separator = at < 0 ? undefined : splitRow(table[at]);
	const rows = table.filter((_, i) => i !== at).map(splitRow);
	const columns = Math.max(
		separator?.length ?? 0,
		...rows.map((r) => r.length),
	);
	const short = columns - (rows[0]?.length ?? 0);
	if (at > 1 || columns < 2 || !rows.length) return null;
	if (at === 1 && !spaced && !short) return null;
	if (short && !isStart) return null;
	if (at < 0) {
		// Without the dashes, only rows that are clearly cells: `| a | b |`.
		const spacedCells = table
			.slice(1)
			.every((line) => /^\s*\|\s.*(\s\||[^|])\s*$/.test(line));
		const even = rows.slice(1, -1).every((row) => row.length === columns);
		if (rows.length < 2 || !spacedCells || !even) return null;
	}
	rows[0] = [...blanks(short), ...rows[0]];
	return markdownTable(
		rows,
		separator && [
			...Array(columns - separator.length).fill("---"),
			...separator,
		],
	);
}
