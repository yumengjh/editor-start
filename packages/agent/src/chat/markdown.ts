/**
 * The Markdown of an answer, as plain data. Only what models write: there is
 * no HTML in it, and a picture is only its address, for loading one would tell
 * its server what is in the address.
 */

export type Inline =
	| string
	| { kind: "strong" | "em" | "del"; inside: Inline[] }
	| { kind: "code"; text: string }
	/** LaTeX as it was written. Nothing here can draw it. */
	| { kind: "math"; text: string }
	| { kind: "link"; url: string; label: string }
	| { kind: "break" };

export interface Item {
	/** Undefined: no box in front of it. */
	checked?: boolean;
	blocks: Block[];
}

export type Block =
	| { kind: "heading"; level: number; inside: Inline[] }
	| { kind: "text"; inside: Inline[] }
	/** `lang`: as it was written, "" where nothing says it. */
	| { kind: "code"; lang: string; text: string }
	| { kind: "math"; text: string }
	| { kind: "quote"; blocks: Block[] }
	| { kind: "list"; start: number | null; items: Item[] }
	/** `source`: to be copied. */
	| { kind: "table"; align: Align[]; rows: Inline[][][]; source: string }
	| { kind: "rule" };

export type Align = "left" | "center" | "right" | null;

/** With the lines it was made of: one that has the same is the same. */
export interface Piece {
	raw: string;
	block: Block;
}

// With more of them in the same line it is code between words.
const FENCE = /^ {0,3}(`{3,}(?!.*`)|~{3,})/;
const LANG = /^\{?\.?(?:lang(?:uage)?-)?([a-z][^\s{},:;=]*)/i;
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))??(?:[ \t]+#+)?[ \t]*$/;
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const QUOTE = /^ {0,3}> ?/;
const ITEM = /^( *)([-*+]|\d{1,9}[.)])(?:[ \t]+(.*)|)$/;
const DIVIDER = /^ *\|? *:?-+:? *(?:\| *:?-+:? *)*\|? *$/;
const MATH = /^ {0,3}(\$\$|\\\[)(.*)$/;
/** Brackets are escaped as well: only with these in them they hold LaTeX. */
const LATEX = /\\[a-z]|[\^_=]/i;
/** At the end of what comes in, it may still become something else. */
const UNDECIDED =
	/(?:^|\n)(?:[-*_+]{1,3}|#{1,6}|`{1,2}|~{1,2}|\d{1,2}[.)]?|\|[^\n]*(?:\n[ |:-]*)?)$/;
const MOST_DEEP = 12;

const isBlank = (line: string) => !line.trim();
const indentOf = (line: string) => /^ */.exec(line)?.[0].length ?? 0;

/** Whether the line ends what such a fence began. */
export function closes(line: string, fence: string): boolean {
	const other = line.trim();
	return (
		other.length >= fence.length && other === fence[0].repeat(other.length)
	);
}

/** Tabs are spaces, but not in code: that is copied from here. */
function linesOf(text: string): string[] {
	let fence = "";
	return text
		.replace(/\r\n?/g, "\n")
		.split("\n")
		.map((line) => {
			if (fence) {
				if (closes(line, fence)) fence = "";
				return line;
			}
			const plain = line.replace(/\t/g, "    ");
			// One with a margin is in a list, and loses its margin by counting.
			if (plain[0] !== " ") fence = FENCE.exec(plain)?.[1] ?? "";
			return plain;
		});
}

/** `open`: more is on its way, and what is begun at the end counts as done. */
export function parse(text: string, open = false): Piece[] {
	const lines = linesOf(text);
	const pieces: Piece[] = [];
	let at = 0;
	while (at < lines.length) {
		if (isBlank(lines[at])) {
			at++;
			continue;
		}
		const end = endOf(lines, at);
		const raw = lines.slice(at, end).join("\n");
		pieces.push({
			raw,
			block: blockOf(lines.slice(at, end), open && end >= lines.length, 0),
		});
		at = end;
	}
	return pieces;
}

function blocksOf(lines: string[], open: boolean, deep: number): Block[] {
	const blocks: Block[] = [];
	let at = 0;
	while (at < lines.length) {
		if (isBlank(lines[at])) {
			at++;
			continue;
		}
		const end = endOf(lines, at);
		blocks.push(
			blockOf(lines.slice(at, end), open && end >= lines.length, deep),
		);
		at = end;
	}
	return blocks;
}

const isTable = (lines: string[], at: number) =>
	lines[at].includes("|") &&
	at + 1 < lines.length &&
	lines[at + 1].includes("-") &&
	lines[at + 1].includes("|") &&
	DIVIDER.test(lines[at + 1]);

const endsOf = (opens: string) =>
	opens === "$$" ? "$$" : opens === "\\[" ? "\\]" : "\\)";

/** Where LaTeX with lines of its own is over; 0: there is none. */
function endOfMath(lines: string[], from: number): number {
	const [, opens, more] = MATH.exec(lines[from]) ?? [];
	if (!opens) return 0;
	const ends = endsOf(opens);
	const first = more.trim();
	const at = first.indexOf(ends);
	if (at >= 0) {
		const whole = at === first.length - ends.length;
		return whole && (opens === "$$" || LATEX.test(first.slice(0, at)))
			? from + 1
			: 0;
	}
	for (let next = from + 1; next < lines.length; next++) {
		if (lines[next].trimEnd().endsWith(ends)) return next + 1;
		if (first && isBlank(lines[next])) return 0;
	}
	// Alone in its line it is like a fence.
	return first ? 0 : lines.length;
}

/** Where the block that begins there is over. */
function endOf(lines: string[], from: number): number {
	const first = lines[from];
	const fence = FENCE.exec(first)?.[1];
	let at = from + 1;
	if (fence) {
		for (; at < lines.length; at++) if (closes(lines[at], fence)) return at + 1;
		return at;
	}
	if (HEADING.test(first) || RULE.test(first)) return at;
	if (QUOTE.test(first)) {
		while (at < lines.length && QUOTE.test(lines[at])) at++;
		return at;
	}
	const item = ITEM.exec(first);
	if (item) return endOfList(lines, from, item);
	const math = endOfMath(lines, from);
	if (math) return math;
	if (isTable(lines, from)) {
		at++;
		while (at < lines.length && lines[at].includes("|")) at++;
		return at;
	}
	while (at < lines.length && !isBlank(lines[at]) && !begins(lines, at)) at++;
	return at;
}

/** Something else than more of the same text. */
function begins(lines: string[], at: number): boolean {
	const line = lines[at];
	const item = ITEM.exec(line);
	return (
		FENCE.test(line) ||
		HEADING.test(line) ||
		RULE.test(line) ||
		QUOTE.test(line) ||
		// "2025. " at the start of a line is mostly a year.
		Boolean(item?.[3] && (!/\d/.test(item[2]) || /^1\D$/.test(item[2]))) ||
		endOfMath(lines, at) > 0 ||
		isTable(lines, at)
	);
}

const isOrdered = (item: RegExpExecArray) => /\d/.test(item[2]);

function endOfList(lines: string[], from: number, first: RegExpExecArray) {
	const margin = first[1].length;
	let at = from + 1;
	for (; at < lines.length; at++) {
		const line = lines[at];
		if (isBlank(line)) {
			let next = at + 1;
			while (next < lines.length && isBlank(lines[next])) next++;
			if (next >= lines.length) return at;
			const item = ITEM.exec(lines[next]);
			const goesOn =
				indentOf(lines[next]) > margin + 1 ||
				(item &&
					!RULE.test(lines[next]) &&
					isOrdered(item) === isOrdered(first));
			if (!goesOn) return at;
			at = next - 1;
			continue;
		}
		if (indentOf(line) > margin + 1) continue;
		const item = ITEM.exec(line);
		if (item && !RULE.test(line)) {
			if (isOrdered(item) !== isOrdered(first)) return at;
			continue;
		}
		// Text without its margin still belongs to the item before.
		if (isBlank(lines[at - 1]) || begins(lines, at)) return at;
	}
	return at;
}

function blockOf(lines: string[], open: boolean, deep: number): Block {
	const [first] = lines;
	const fence = FENCE.exec(first)?.[1];
	if (fence) return codeOf(lines, fence, open);
	const heading = HEADING.exec(first);
	if (heading)
		return {
			kind: "heading",
			level: heading[1].length,
			inside: inlineOf(heading[2] ?? "", open),
		};
	if (RULE.test(first)) return { kind: "rule" };
	if (deep < MOST_DEEP) {
		if (QUOTE.test(first))
			return {
				kind: "quote",
				blocks: blocksOf(
					lines.map((line) => line.replace(QUOTE, "")),
					open,
					deep + 1,
				),
			};
		if (ITEM.test(first)) return listOf(lines, open, deep);
	}
	const text = lines.map((line) => line.trimStart()).join("\n");
	const opens = MATH.exec(first)?.[1];
	if (opens) {
		const begun =
			open &&
			!text.includes(endsOf(opens), opens.length) &&
			(opens === "$$" || LATEX.test(text.slice(opens.length)));
		if (begun || endOfMath(lines, 0) === lines.length)
			return { kind: "math", text: withoutEnds(text, opens, open) };
	}
	if (isTable(lines, 0) || (open && isHalfTable(lines)))
		return tableOf(lines, open);
	return {
		kind: "text",
		inside: inlineOf(open ? text.replace(UNDECIDED, "") : text, open),
	};
}

function codeOf(lines: string[], fence: string, open: boolean): Block {
	const [first, ...rest] = lines;
	const last = rest[rest.length - 1];
	if (last !== undefined) {
		const half = last.trim();
		const begun = open && half && fence.startsWith(half);
		if (closes(last, fence) || begun) rest.pop();
	}
	const margin = indentOf(first);
	const info = first.trim().slice(fence.length).trim();
	return {
		kind: "code",
		// Its name is there once the line is.
		lang: open && lines.length === 1 ? "" : (LANG.exec(info)?.[1] ?? ""),
		text: rest
			.map((line) => line.slice(Math.min(margin, indentOf(line))))
			.join("\n"),
	};
}

/** What stands between the two marks of LaTeX. */
function withoutEnds(text: string, opens: string, open: boolean): string {
	const ends = endsOf(opens);
	const inside = text.trim().slice(opens.length).trimEnd();
	if (inside.endsWith(ends)) return inside.slice(0, -ends.length).trim();
	return (
		open && inside.endsWith(ends[0]) ? inside.slice(0, -1) : inside
	).trim();
}

/** Its first line, and not all of the second. */
const isHalfTable = (lines: string[]) =>
	/^ *\| *[^|\s]/.test(lines[0]) &&
	(lines.length === 1 || (lines.length === 2 && /^[ |:-]*$/.test(lines[1])));

function listOf(lines: string[], open: boolean, deep: number): Block {
	const margin = indentOf(lines[0]);
	const start = /\d+/.exec(ITEM.exec(lines[0])?.[2] ?? "");
	const parts: string[][] = [];
	for (const line of lines) {
		const item = indentOf(line) <= margin + 1 ? ITEM.exec(line) : null;
		if (item) {
			parts.push([item[3] ?? ""]);
			continue;
		}
		parts[parts.length - 1].push(line);
	}
	return {
		kind: "list",
		start: start && Number(start[0]),
		items: parts.map((part, i) => {
			const isLast = open && i === parts.length - 1;
			const [written, ...rest] = part;
			// Half of a box is none yet.
			const half = isLast && !rest.length && /^\[[ xX]?\]?$/.test(written);
			const head = half && !/^\[[ xX]\]$/.test(written) ? "" : written;
			const box = /^\[([ xX])\](?: +|$)/.exec(head);
			const inner = rest.filter((line) => !isBlank(line)).map(indentOf);
			const cut = inner.length ? Math.min(...inner) : 0;
			const blocks = blocksOf(
				[
					box ? head.slice(box[0].length) : head,
					...rest.map((line) => line.slice(cut)),
				],
				isLast,
				deep + 1,
			);
			return box ? { checked: box[1] !== " ", blocks } : { blocks };
		}),
	};
}

function cellsOf(line: string): string[] {
	const cells: string[] = [];
	let cell = "";
	const text = line.trim().replace(/^\|/, "");
	for (let i = 0; i < text.length; i++) {
		if (text[i] === "\\" && text[i + 1] === "|") {
			cell += "|";
			i++;
		} else if (text[i] === "|") {
			cells.push(cell.trim());
			cell = "";
		} else cell += text[i];
	}
	if (cell.trim()) cells.push(cell.trim());
	return cells;
}

function tableOf(lines: string[], open: boolean): Block {
	const divider = cellsOf(lines[1] ?? "");
	// As many as there will be.
	if (open && lines.length <= 2)
		while (divider.length < cellsOf(lines[0]).length) divider.push("");
	const align = divider.map((cell): Align => {
		const left = cell.startsWith(":");
		const right = cell.endsWith(":");
		if (left && right) return "center";
		return right ? "right" : left ? "left" : null;
	});
	const rows = [lines[0], ...lines.slice(2)].map((line, i, all) => {
		const cells = cellsOf(line);
		return align.map((_, column) =>
			inlineOf(
				cells[column] ?? "",
				open && i === all.length - 1 && column === cells.length - 1,
			),
		);
	});
	return { kind: "table", align, rows, source: lines.join("\n").trim() };
}

/* --------------------------------- words -------------------------------- */

const WEB = /^https?:\/\/[^\s<>"'`，。；：！？、（）【】《》「」]+/i;
const LINK =
	/^!?\[((?:[^\][\\]|\\.|\[[^\][]*\])*)\]\(\s*(<[^>\n]*>|(?:[^\s()\\]|\\.|\([^\s()]*\))*)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/;

/** A link of which the end is still to come. */
const HALF_LINK = /^!?\[(?!\^)((?:[^\][\\\n]|\\.)*)(?:\](?:\([^()\n]*)?)?$/;
/** Names have marks in them that mean nothing: "@a_b_". */
const MENTION = /^[@＠][^\s@＠`[\]()<>|"'，。；：！？、（）【】《》“”「」]+/;
const isLatin = (char: string | undefined) =>
	char !== undefined && /[a-z0-9]/i.test(char);

/** Nothing but the web and mail can be opened. */
export const isAddress = (url: string) => /^(https?:\/\/|mailto:)/i.test(url);

export function inlineOf(text: string, open = false): Inline[] {
	const out: Inline[] = [];
	let words = "";
	const push = (part: Inline) => {
		if (words) out.push(words);
		words = "";
		out.push(part);
	};
	let at = 0;
	while (at < text.length) {
		const char = text[at];
		const rest = text.slice(at);
		if (char === "$" || /^\\[([]/.test(rest)) {
			const math = mathAt(text, at, open);
			if (math) {
				push({ kind: "math", text: math.text });
				at = math.end;
				continue;
			}
		}
		if (char === "\\") {
			if (text[at + 1] === "\n") {
				push({ kind: "break" });
				at += 2;
				continue;
			}
			const next = text[at + 1];
			const escapes = next !== undefined && /[!-/:-@[-`{-~]/.test(next);
			words += escapes ? next : char;
			at += escapes ? 2 : 1;
			continue;
		}
		// Every line one begins is one: models mean it so.
		if (char === "\n") {
			words = words.trimEnd();
			push({ kind: "break" });
			at++;
			while (text[at] === " ") at++;
			continue;
		}
		if (char === "`") {
			const ticks = /^`+/.exec(rest)?.[0] ?? "`";
			const end = endOfTicks(text, at + ticks.length, ticks.length);
			if (end >= 0 || (open && rest.length > ticks.length)) {
				const inner = text.slice(at + ticks.length, end < 0 ? undefined : end);
				push({ kind: "code", text: inner.replace(/\n/g, " ").trim() || inner });
				at = end < 0 ? text.length : end + ticks.length;
				continue;
			}
			// At the end something is only about to begin.
			if (!open || rest.length > ticks.length) words += ticks;
			at += ticks.length;
			continue;
		}
		if (char === "[" || (char === "!" && text[at + 1] === "[")) {
			const link = LINK.exec(rest);
			if (link) {
				const url = link[2].replace(/^<|>$/g, "").replace(/\\(.)/g, "$1");
				const label = plain(inlineOf(link[1])).trim();
				if (isAddress(url)) push({ kind: "link", url, label });
				else words += label || url;
				at += link[0].length;
				continue;
			}
			// What it says is shown already, without its marks.
			const half = open && !isLatin(text[at - 1]) && HALF_LINK.exec(rest);
			if (half) {
				words += plain(inlineOf(half[1], true));
				break;
			}
		}
		if (
			(char === "@" || char === "＠") &&
			!/[a-z0-9._-]/i.test(text[at - 1] ?? "")
		) {
			const name = MENTION.exec(rest)?.[0];
			if (name) {
				words += name;
				at += name.length;
				continue;
			}
		}
		if (char === "<") {
			const web = /^<((?:https?:\/\/|mailto:)[^\s<>]+)>/i.exec(rest);
			if (web) {
				push({ kind: "link", url: web[1], label: "" });
				at += web[0].length;
				continue;
			}
			const line = /^<br\s*\/?>/i.exec(rest);
			if (line) {
				push({ kind: "break" });
				at += line[0].length;
				continue;
			}
		}
		if ((char === "h" || char === "H") && !isLatin(text[at - 1])) {
			const url = WEB.exec(rest)?.[0].replace(/[.,;:!?*_~)\]]+$/, "");
			if (url && url.length > 8) {
				push({ kind: "link", url, label: "" });
				at += url.length;
				continue;
			}
		}
		if (char === "*" || char === "_" || char === "~") {
			const mark = marked(text, at, open);
			if (mark) {
				push({ kind: mark.kind, inside: inlineOf(mark.text, mark.open) });
				at = mark.end;
				continue;
			}
			const run = /^(\*+|_+|~+)/.exec(rest)?.[0] ?? char;
			if (!open || run.length < rest.length) words += run;
			at += run.length;
			continue;
		}
		words += char;
		at++;
	}
	if (words) out.push(words);
	return out;
}

function endOfTicks(text: string, from: number, count: number): number {
	for (let at = text.indexOf("`", from); at >= 0; at = text.indexOf("`", at)) {
		let end = at;
		while (text[end] === "`") end++;
		if (end - at === count) return at;
		at = end;
	}
	return -1;
}

/** LaTeX between words: `$x$`, `$$x$$`, `\(x\)` and `\[x\]`. */
function mathAt(text: string, at: number, open: boolean) {
	const two = text.slice(at, at + 2);
	if (two[0] === "$" && two !== "$$") {
		const end = text.indexOf("$", at + 1);
		const inside = text.slice(at + 1, end);
		if (
			end < 0 ||
			// Money, and names in a shell.
			/^\s|\s$|\n|^[\d.,]+(?:\s+[a-z]{2}|$)/i.test(inside) ||
			isLatin(text[at - 1]) ||
			isLatin(text[end + 1]) ||
			(/[\u3000-\u9fff\uff00-\uffef]/.test(inside) && !inside.includes("\\"))
		)
			return null;
		return { text: inside, end: end + 1 };
	}
	const close = text.indexOf(endsOf(two), at + 2);
	if (close < 0 && !open) return null;
	const end = close < 0 ? text.length : close + 2;
	const inside = withoutEnds(text.slice(at, end), two, open);
	if (!inside || (two === "\\[" && !LATEX.test(inside))) return null;
	return { text: inside, end };
}

const isLetter = (char: string | undefined) =>
	char !== undefined && /[\p{L}\p{N}]/u.test(char);

/**
 * What stands between two marks of the same kind. Simpler than the standard,
 * and kinder to Chinese, which has no spaces around what is bold.
 */
function marked(text: string, at: number, open: boolean) {
	const char = text[at];
	let size = 1;
	while (text[at + size] === char) size++;
	if (char === "~" ? size !== 2 : size > 3) return null;
	const inside = at + size;
	if (inside >= text.length || /\s/.test(text[inside])) return null;
	if (char === "_" && isLetter(text[at - 1])) return null;
	// *** is both.
	const width = size === 3 ? 2 : size;
	const kind =
		char === "~"
			? ("del" as const)
			: width === 2
				? ("strong" as const)
				: ("em" as const);
	const from = at + width;
	for (let end = inside; end < text.length; end++) {
		if (text[end] === "\\") {
			end++;
			continue;
		}
		if (text[end] === "`") {
			const ticks = /^`+/.exec(text.slice(end))?.[0].length ?? 1;
			const close = endOfTicks(text, end + ticks, ticks);
			end = (close < 0 ? end : close) + ticks - 1;
			continue;
		}
		if (text[end] !== char) continue;
		let count = 1;
		while (text[end + count] === char) count++;
		const ends =
			(count === width || count === 3 || (size === 3 && count >= 3)) &&
			!/\s/.test(text[end - 1]) &&
			(char !== "_" || !isLetter(text[end + count])) &&
			// "2*3*4" is a sum.
			!(size === 1 && isLatin(text[at - 1]) && isLatin(text[end + count]));
		if (ends) {
			const over =
				size === 3 && count >= 3 ? 1 : count === 3 ? count - width : 0;
			const last = end + over;
			return {
				kind,
				text: text.slice(from, last),
				end: last + width,
				open: false,
			};
		}
		end += count - 1;
	}
	if (!open || char === "_" || (width === 1 && isLatin(text[at - 1])))
		return null;
	// Another one that does not end it: then this one means nothing either.
	if (text.indexOf(char.repeat(width), inside) >= 0) return null;
	const left = text.slice(from).replace(/\*+$|~+$/, "");
	return left ? { kind, text: left, end: text.length, open: true } : null;
}

/* ------------------------------ without marks ---------------------------- */

/** The words alone. */
export const plain = (inside: Inline[]): string =>
	inside
		.map((part) => {
			if (typeof part === "string") return part;
			if (part.kind === "break") return "\n";
			if (part.kind === "code" || part.kind === "math") return part.text;
			if (part.kind === "link")
				return part.label && part.label !== part.url
					? `${part.label} ${part.url}`
					: part.url;
			return plain(part.inside);
		})
		.join("");

const plainBlock = (block: Block): string => {
	switch (block.kind) {
		case "heading":
		case "text":
			return plain(block.inside);
		case "code":
		case "math":
			return block.text;
		case "quote":
			return block.blocks.map(plainBlock).join("\n");
		case "list":
			return block.items
				.map((item) => item.blocks.map(plainBlock).join("\n"))
				.join("\n");
		case "table":
			return block.rows.map((row) => row.map(plain).join(", ")).join("\n");
		case "rule":
			return "";
	}
};

/** To be read aloud. */
export const plainOf = (text: string): string =>
	parse(text)
		.map((piece) => plainBlock(piece.block))
		.filter(Boolean)
		.join("\n");

/* ------------------------------ code in colour --------------------------- */

export type Look =
	| "comment"
	| "string"
	| "number"
	| "keyword"
	| "constant"
	| "fn"
	| "type"
	| "tag"
	| "inserted"
	| "deleted";

export interface Coloured {
	text: string;
	look: Look | null;
}

/** So much is left as it is: it would be read again with every word. */
const MOST_COLOURED = 20_000;

/** `id|label|other names`; the label only where it is another. */
const LANGUAGES = `
bash|Shell|sh shell zsh fish console terminal shellscript
c||h
cpp|C++|c++ cc hpp
csharp|C#|c# cs
css|CSS|
dart|Dart|
diff|Diff|patch
go|Go|golang
html|HTML|htm
ini|INI|conf env properties
java|Java|
javascript|JavaScript|js mjs cjs node
json|JSON|jsonc json5
jsx|JSX|
kotlin|Kotlin|kt
less|Less|
markdown|Markdown|md mdx
php|PHP|
python|Python|py python3
rust|Rust|rs
scala|Scala|
scss|SCSS|sass
sql|SQL|mysql postgres postgresql sqlite
svelte|Svelte|
swift|Swift|
toml|TOML|
tsx|TSX|
typescript|TypeScript|ts mts cts
vue|Vue|
xml|XML|svg
yaml|YAML|yml`;

const byName = new Map<string, { id: string; label: string }>();
for (const row of LANGUAGES.trim().split("\n")) {
	const [id, label, names] = row.split("|");
	const language = { id, label: label || id.toUpperCase() };
	for (const name of [id, ...names.split(" ")])
		if (name) byName.set(name, language);
}

/** What to call it: "TypeScript" for `ts`, others as they were written. */
export function labelOf(lang: string): string {
	const name = lang.toLowerCase();
	if (/^(?:text|txt|plain|plaintext|none)$/.test(name)) return "";
	return byName.get(name)?.label ?? lang.slice(0, 24);
}

const SLASHES = String.raw`\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)`;
const HASH = String.raw`#[^\n]*`;
const DOUBLE = String.raw`"(?:\\[\s\S]|[^"\\\n])*"?`;
const SINGLE = String.raw`'(?:\\[\s\S]|[^'\\\n])*'?`;
const TICKS = "`(?:\\\\[\\s\\S]|[^`\\\\])*`?";
const RAW = "`[^`]*`?";
const TRIPLE = String.raw`"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)`;
const NUMBER = String.raw`\b(?:0[xXbBoO][\da-fA-F_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)[a-zA-Z]*`;
const WORD = String.raw`[A-Za-z_$][\w$]*`;

/** `word`: what it is depends on which one. */
type Rule = [look: Look | "word", pattern: string];

interface Grammar {
	rules: Rule[];
	words?: string;
	/** Any case will do. */
	any?: boolean;
	/** "#" within a word begins no comment. */
	spaced?: boolean;
}

const CONSTANTS = new Set(
	"true false null undefined None True False nil NaN this self".split(" "),
);

const GRAMMARS: Record<string, Grammar> = {
	js: {
		rules: [
			["comment", SLASHES],
			["string", `${DOUBLE}|${SINGLE}|${TICKS}`],
			["number", NUMBER],
			["word", WORD],
		],
		words:
			"abstract as async await break case catch class const continue debugger declare default delete do else enum export extends finally for from function get if implements import in instanceof interface keyof let namespace new of private protected public readonly return satisfies set static super switch throw try type typeof var void while with yield",
	},
	json: {
		rules: [
			["constant", String.raw`"(?:\\[\s\S]|[^"\\\n])*"(?=\s*:)`],
			["comment", SLASHES],
			["string", DOUBLE],
			["number", NUMBER],
			["word", WORD],
		],
	},
	python: {
		rules: [
			["comment", HASH],
			["string", `${TRIPLE}|${DOUBLE}|${SINGLE}`],
			["fn", String.raw`@[A-Za-z_][\w.]*`],
			["number", NUMBER],
			["word", WORD],
		],
		words:
			"and as assert async await break case class continue def del elif else except finally for from global if import in is lambda match nonlocal not or pass raise return try while with yield",
	},
	bash: {
		rules: [
			["comment", HASH],
			["string", String.raw`"(?:\\[\s\S]|[^"\\])*"?|'[^'\n]*'?`],
			["type", String.raw`\$(?:\w+|\{[^}\n]*\}?|[@#?$!*-])`],
			["word", String.raw`[\w./-]+`],
		],
		words:
			"case cd do done echo elif else esac eval exec exit export fi for function if in local read return set shift source sudo then trap unset until while",
		spaced: true,
	},
	css: {
		rules: [
			["comment", String.raw`\/\*[\s\S]*?(?:\*\/|$)`],
			["string", `${DOUBLE}|${SINGLE}`],
			["keyword", String.raw`@[\w-]+|!important\b`],
			["constant", String.raw`#[\da-fA-F]{3,8}\b`],
			["constant", String.raw`[\w-]+(?=\s*:[^{};]*[;}])`],
			["number", String.raw`-?\b\d+(?:\.\d+)?(?:[a-z]+\b|%)?`],
			["word", String.raw`-{0,2}[A-Za-z_][\w-]*`],
		],
	},
	sql: {
		rules: [
			["comment", String.raw`--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)`],
			["string", `'[^']*'?|"[^"]*"?`],
			["number", NUMBER],
			["word", WORD],
		],
		words:
			"add all alter and as asc between by case constraint create cross default delete desc distinct drop else end exists foreign from full group having if in index inner insert into is join key left like limit not null offset on or order outer primary references returning right select set table then union unique update values view when where with",
		any: true,
	},
	rust: {
		rules: [
			["comment", SLASHES],
			["string", String.raw`"(?:\\[\s\S]|[^"\\])*"?|'(?:\\[^\n']+|[^'\\\n])'`],
			["type", String.raw`'[a-z_]\w*`],
			["fn", String.raw`[a-z_]\w*!(?=[(\[{ ])`],
			["number", NUMBER],
			["word", WORD],
		],
		words:
			"as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref return static struct super trait type unsafe use where while",
	},
	go: {
		rules: [
			["comment", SLASHES],
			["string", `${DOUBLE}|${SINGLE}|${RAW}`],
			["number", NUMBER],
			["word", WORD],
		],
		words:
			"break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var",
	},
	/** The many that look like C. */
	other: {
		rules: [
			["comment", SLASHES],
			["string", `${DOUBLE}|${SINGLE}`],
			[
				"keyword",
				String.raw`#(?:include|define|if|ifdef|ifndef|else|endif|pragma)\b`,
			],
			["number", NUMBER],
			["word", WORD],
		],
		words:
			"abstract async await bool boolean break byte case catch char class const constexpr continue default defer delete do double echo else enum extends extern final finally float for foreach fun func function guard if implements import in include inline instanceof int interface internal is let long namespace new object operator override package private protected public return sealed short signed sizeof static string struct super switch template throw throws trait try typedef typename union unsigned use using val var virtual void volatile when while",
	},
	keys: {
		rules: [
			["comment", HASH],
			["string", `${DOUBLE}|${SINGLE}`],
			["constant", String.raw`[\w.-]+(?=\s*[:=](?:\s|$))`],
			["type", String.raw`[&*][\w-]+`],
			["word", String.raw`[\w.$-]+`],
		],
		spaced: true,
	},
};

const GRAMMAR_OF: Record<string, string> = {
	javascript: "js",
	jsx: "js",
	typescript: "js",
	tsx: "js",
	json: "json",
	python: "python",
	bash: "bash",
	css: "css",
	scss: "css",
	less: "css",
	sql: "sql",
	rust: "rust",
	go: "go",
	yaml: "keys",
	toml: "keys",
	ini: "keys",
};
for (const id of "c cpp csharp dart java kotlin php scala swift".split(" "))
	GRAMMAR_OF[id] = "other";

type Push = (text: string, look: Look | null) => void;

/** Made when the first code of its kind is there. */
const made = new Map<string, { rule: RegExp; words: Set<string> }>();

function colourBy(name: string, text: string, push: Push) {
	const { rules, words = "", any, spaced } = GRAMMARS[name];
	let ready = made.get(name);
	if (!ready) {
		ready = {
			rule: new RegExp(rules.map(([, one]) => `(${one})`).join("|"), "g"),
			words: new Set(words.split(" ")),
		};
		made.set(name, ready);
	}
	const { rule } = ready;
	rule.lastIndex = 0;
	let done = 0;
	for (let match = rule.exec(text); match; match = rule.exec(text)) {
		const { index } = match;
		const [all, ...groups] = match;
		const found = rules[groups.findIndex((group) => group !== undefined)][0];
		const before = text[index - 1];
		if (spaced && all[0] === "#" && before && /[^\s;(]/.test(before)) {
			rule.lastIndex = index + 1;
			continue;
		}
		let look: Look | null = null;
		if (found !== "word") look = found;
		else if (ready.words.has(any ? all.toLowerCase() : all)) look = "keyword";
		else if (CONSTANTS.has(all)) look = "constant";
		else if (text[index + all.length] === "(") look = "fn";
		if (!look) continue;
		push(text.slice(done, index), null);
		push(all, look);
		done = index + all.length;
	}
	push(text.slice(done), null);
}

const TAG =
	/<!--[\s\S]*?(?:-->|$)|<[!?][^>]*>?|(<\/?([A-Za-z][\w:.-]*))((?:"[^"]*"|'[^']*'|[^<>"'])*)(>?)/g;
const ATTRIBUTE = /("[^"]*"|'[^']*')|[^\s"'=<>/]{1,60}(?=\s*=)/g;

function colourMarkup(text: string, push: Push) {
	let done = 0;
	TAG.lastIndex = 0;
	for (let match = TAG.exec(text); match; match = TAG.exec(text)) {
		const [all, opens, name, inside, ends] = match;
		push(text.slice(done, match.index), null);
		done = match.index + all.length;
		if (!opens) {
			push(all, "comment");
			continue;
		}
		push(opens, "tag");
		let at = 0;
		for (const part of inside.matchAll(ATTRIBUTE)) {
			const from = part.index ?? 0;
			push(inside.slice(at, from), null);
			push(part[0], part[1] ? "string" : "constant");
			at = from + part[0].length;
		}
		push(inside.slice(at), null);
		push(ends, "tag");
		const holds = /^(script|style)$/i.exec(name)?.[1].toLowerCase();
		if (!holds || opens[1] === "/" || !ends || inside.endsWith("/")) continue;
		const close = text.toLowerCase().indexOf(`</${holds}`, done);
		const end = close < 0 ? text.length : close;
		colourBy(holds === "style" ? "css" : "js", text.slice(done, end), push);
		done = end;
		TAG.lastIndex = end;
	}
	push(text.slice(done), null);
}

/**
 * The code in pieces, each with what it is; all of them together are the code
 * again. No parser: it knows comments, strings, numbers and some words, and
 * that is enough to read by. The editor has one that knows more, but does not
 * hand it out.
 */
export function coloured(text: string, lang: string): Coloured[] {
	const pieces: Coloured[] = [];
	const push: Push = (piece, look) => {
		if (!piece) return;
		const last = pieces[pieces.length - 1];
		if (last?.look === look) last.text += piece;
		else pieces.push({ text: piece, look });
	};
	const id = byName.get(lang.toLowerCase())?.id ?? "";
	if (text.length > MOST_COLOURED) push(text, null);
	else if (/^(?:html|xml|vue|svelte)$/.test(id)) colourMarkup(text, push);
	else if (id === "diff")
		for (const line of text.match(/[^\n]*\n|[^\n]+/g) ?? [])
			push(
				line,
				/^\+(?!\+\+)/.test(line)
					? "inserted"
					: /^-(?!--)/.test(line)
						? "deleted"
						: null,
			);
	else if (GRAMMAR_OF[id]) colourBy(GRAMMAR_OF[id], text, push);
	else push(text, null);
	return pieces;
}
