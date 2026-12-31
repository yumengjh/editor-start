/**
 * How formulas are written and read, without drawing them: for what only reads
 * and writes documents, such as a server for agents. No DOM, no KaTeX.
 */

export const TYPE = "math";
export const MARK = "x-math";

export interface MathProps extends Record<string, unknown> {
	/** The LaTeX source, without the signs around it. */
	tex: string;
}

/** The parts of the editor's types that are used here. */
export interface Block {
	id: string;
	type: string;
	props: Record<string, unknown>;
}
export interface ParseContext<Made> {
	createBlock(type: string, props?: Record<string, unknown>): Made;
}

export const texOf = ({ props }: { props: Record<string, unknown> }) =>
	typeof props.tex === "string" ? props.tex : "";

/** Of what someone typed or pasted, the source alone. */
export function bare(text: string): string {
	const tex = text.trim();
	const [, inside] =
		/^\$\$([\s\S]*?)\$\$$/.exec(tex) ??
		/^\\\[([\s\S]*?)\\\]$/.exec(tex) ??
		/^\\\(([\s\S]*?)\\\)$/.exec(tex) ??
		/^\$([^$]+)\$$/.exec(tex) ??
		[];
	return (inside ?? tex).trim();
}

/** Letters and signs of Chinese, which stand beside a formula and not in one. */
const HAN = /[\u3000-\u9fff\uff00-\uffef]/;
const isWords = (text: string) => HAN.test(text) && !text.includes("\\");
const isLatin = (char: string | undefined) =>
	char !== undefined && /[A-Za-z0-9]/.test(char);

const isNth = (text: string, after: string) =>
	/^[a-zA-Z]$/.test(text) && /^(th|st|nd|rd|s)(?![A-Za-z0-9])/.test(after);

/** Where `sign` closes what began before `from`; not one with a backslash. */
function closing(src: string, sign: string, from: number) {
	for (let at = from; at < src.length; at++) {
		if (src[at] === "\n") return -1;
		if (src.startsWith(sign, at)) return at;
		if (src[at] === "\\") at++;
	}
	return -1;
}

/**
 * A formula inside a text that begins at `at`: `$x$`, `$$x$$` or `\(x\)`.
 * "$5 to $10" is money: no space inside the signs, no letter or digit around,
 * but for "$n$th".
 */
export function readInline(src: string, at: number) {
	const two = src.slice(at, at + 2);
	if (two === "$$" || two === "\\(") {
		if (two === "$$" && src[at - 1] === "$") return null;
		const end = closing(src, two === "$$" ? "$$" : "\\)", at + 2);
		const text = end < 0 ? "" : src.slice(at + 2, end).trim();
		if (!text || isWords(text)) return null;
		return { text, end: end + 2 };
	}
	if (two[0] !== "$" || !two[1] || /\s/.test(two[1])) return null;
	if (src[at - 1] === "$" || isLatin(src[at - 1])) return null;
	const end = closing(src, "$", at + 1);
	if (end < 0 || /\s/.test(src[end - 1])) return null;
	const text = src.slice(at + 1, end);
	if (isLatin(src[end + 1]) && !isNth(text, src.slice(end + 1, end + 4)))
		return null;
	return isWords(text) ? null : { text, end: end + 1 };
}

/** Between dollar signs, which most programs read; where they would not do, `\(…\)`. */
export function writeInline(
	text: string,
	{ before, after }: { before: string; after: string },
) {
	const written = `$${text}$`;
	const beside = `${before}${written}${after}`;
	const found = readInline(beside, before.length);
	return found?.text === text && found.end === before.length + written.length
		? written
		: `\\(${text}\\)`;
}

const OPENS = /^ {0,3}(\$\$|\\\[)(.*)$/;

/** A formula on lines of its own that begins at `lines[index]`. */
function readBlock(lines: string[], index: number) {
	const [, opens, more] = OPENS.exec(lines[index]) ?? [];
	if (!opens) return null;
	const closes = opens === "$$" ? "$$" : "\\]";
	const first = more.trim();
	const at = first.indexOf(closes);
	if (at >= 0) {
		const tex = first.slice(0, at).trim();
		// Words go on after it, or it is a bracket with a backslash.
		if (at !== first.length - closes.length || !tex) return null;
		if (opens === "\\[" && !/[\\^_{}=+*/<>|\d-]|^\S$/.test(tex)) return null;
		return { tex, next: index + 1 };
	}
	const inside = first ? [first] : [];
	for (let next = index + 1; next < lines.length; next++) {
		const line = lines[next].trimEnd();
		if (line.endsWith(closes)) {
			const last = line.slice(0, -closes.length);
			if (last.trim()) inside.push(last);
			return { tex: inside.join("\n").trim(), next: next + 1 };
		}
		// An empty line ends a paragraph, and with it what only looked like one.
		if (first && !line.trim()) return null;
		inside.push(line);
	}
	return null;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*(?:math|latex-math)\s*$/;

function readFence(lines: string[], index: number) {
	const [, fence] = FENCE.exec(lines[index]) ?? [];
	if (!fence) return null;
	let end = index + 1;
	while (end < lines.length && !lines[end].trim().startsWith(fence)) end++;
	return {
		tex: lines
			.slice(index + 1, end)
			.join("\n")
			.trim(),
		next: Math.min(end + 1, lines.length),
	};
}

export const mathFormat = {
	type: TYPE,
	content: false,
	defaults: (): MathProps => ({ tex: "" }),
	parsers: [
		{
			// Before code blocks, for the fence.
			priority: 110,
			interruptsParagraph: true,
			sign: /^ {0,3}(?:\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\])/m,
			parse<Made>(lines: string[], index: number, ctx: ParseContext<Made>) {
				const found = readFence(lines, index) ?? readBlock(lines, index);
				if (!found) return null;
				return {
					blocks: [ctx.createBlock(TYPE, { tex: found.tex })],
					next: found.next,
				};
			},
		},
	],
	plainText: (block: Block) => texOf(block),
	toMarkdown(block: Block) {
		// An empty line would end it for other programs.
		const tex = texOf(block)
			.replace(/\n\s*\n/g, "\n")
			.trim();
		if (!/\$\$/.test(tex)) return `$$\n${tex}${tex && "\n"}$$`;
		let fence = "```";
		while (tex.includes(fence)) fence += "`";
		return `${fence}math\n${tex}\n${fence}`;
	},
	toHtml: (block: Block, ctx: { escapeHtml(text: string): string }) =>
		`<p>${ctx.escapeHtml(texOf(block))}</p>`,
};

export const pieceFormat = {
	key: MARK,
	starts: "$\\",
	read: readInline,
	write: writeInline,
} as const;

/** `installPlugin(mathFormats)`: formulas are kept, and written as they were read. */
export const mathFormats = {
	name: TYPE,
	blocks: [{ type: TYPE, defaults: mathFormat.defaults, schema: mathFormat }],
	inline: [pieceFormat],
};
