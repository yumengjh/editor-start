/**
 * The Markdown of an answer, as plain data. Only what models write: there is
 * no HTML in it, and a picture is only its address, for loading one would tell
 * its server what is in the address.
 */

export type Inline =
	| string
	| { kind: "strong" | "em" | "del"; inside: Inline[] }
	| { kind: "code"; text: string }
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
	| { kind: "code"; text: string }
	| { kind: "quote"; blocks: Block[] }
	| { kind: "list"; start: number | null; items: Item[] }
	| { kind: "table"; align: Align[]; rows: Inline[][][] }
	| { kind: "rule" };

export type Align = "left" | "center" | "right" | null;

/** With the lines it was made of: one that has the same is the same. */
export interface Piece {
	raw: string;
	block: Block;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))??(?:[ \t]+#+)?[ \t]*$/;
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const QUOTE = /^ {0,3}> ?/;
const ITEM = /^( *)([-*+]|\d{1,9}[.)])(?:[ \t]+(.*)|)$/;
const DIVIDER = /^ *\|? *:?-+:? *(?:\| *:?-+:? *)*\|? *$/;
const MOST_DEEP = 12;

const isBlank = (line: string) => !line.trim();
const indentOf = (line: string) => /^ */.exec(line)?.[0].length ?? 0;

/** `open`: more is on its way, and what is begun at the end counts as done. */
export function parse(text: string, open = false): Piece[] {
	const lines = text.replace(/\r\n?/g, "\n").replace(/\t/g, "    ").split("\n");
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

/** Where the block that begins there is over. */
function endOf(lines: string[], from: number): number {
	const first = lines[from];
	const fence = FENCE.exec(first)?.[1];
	let at = from + 1;
	if (fence) {
		for (; at < lines.length; at++) {
			const other = lines[at].trim();
			if (
				other.length >= fence.length &&
				other === fence[0].repeat(other.length)
			)
				return at + 1;
		}
		return at;
	}
	if (HEADING.test(first) || RULE.test(first)) return at;
	if (QUOTE.test(first)) {
		while (at < lines.length && QUOTE.test(lines[at])) at++;
		return at;
	}
	const item = ITEM.exec(first);
	if (item) return endOfList(lines, from, item);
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
	if (fence) {
		const last = lines[lines.length - 1].trim();
		const closed = lines.length > 1 && last.startsWith(fence);
		return {
			kind: "code",
			text: lines.slice(1, closed ? -1 : undefined).join("\n"),
		};
	}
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
	if (isTable(lines, 0)) return tableOf(lines, open);
	return {
		kind: "text",
		inside: inlineOf(lines.map((line) => line.trimStart()).join("\n"), open),
	};
}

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
			const [head, ...rest] = part;
			const box = /^\[([ xX])\](?: +|$)/.exec(head);
			const inner = rest.filter((line) => !isBlank(line)).map(indentOf);
			const cut = inner.length ? Math.min(...inner) : 0;
			const blocks = blocksOf(
				[
					box ? head.slice(box[0].length) : head,
					...rest.map((line) => line.slice(cut)),
				],
				open && i === parts.length - 1,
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
	const align = cellsOf(lines[1]).map((cell): Align => {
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
	return { kind: "table", align, rows };
}

/* --------------------------------- words -------------------------------- */

const WEB = /^https?:\/\/[^\s<>"'`，。；：！？、（）【】《》「」]+/i;
const LINK =
	/^!?\[((?:[^\][\\]|\\.|\[[^\][]*\])*)\]\(\s*(<[^>\n]*>|(?:[^\s()\\]|\\.|\([^\s()]*\))*)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/;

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
			words += ticks;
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
		if (
			(char === "h" || char === "H") &&
			!/[a-z0-9]/i.test(text[at - 1] ?? "")
		) {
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
			const run = text.slice(at).match(/^(\*+|_+|~+)/)?.[0] ?? char;
			words += run;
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
		const closes =
			(count === width || count === 3 || (size === 3 && count >= 3)) &&
			!/\s/.test(text[end - 1]) &&
			(char !== "_" || !isLetter(text[end + count]));
		if (closes) {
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
	// Only two of them: one alone is more often a sum or a list to come.
	if (!open || width !== 2 || char === "_") return null;
	const left = text.slice(from).replace(/\*+$|~+$/, "");
	return left ? { kind, text: left, end: text.length, open: true } : null;
}

/* ------------------------------ without marks ---------------------------- */

const plain = (inside: Inline[]): string =>
	inside
		.map((part) => {
			if (typeof part === "string") return part;
			if (part.kind === "break") return "\n";
			if (part.kind === "code") return part.text;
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
