/**
 * How diagrams are written and read, without drawing them. No DOM, and nothing
 * of Mermaid.
 */
export const TYPE = "mermaid";

export interface MermaidProps extends Record<string, unknown> {
	/** The source, without the fence around it. */
	code: string;
}

/** The parts of the editor's types that are used here. */
export interface Block {
	id: string;
	type: string;
	props: Record<string, unknown>;
	content?: { text: string }[];
}
export interface ParseContext<Made> {
	createBlock(type: string, props?: Record<string, unknown>): Made;
}

export const codeOf = ({ props }: { props: Record<string, unknown> }) =>
	typeof props.code === "string" ? props.code : "";

const OPENS = /^( {0,3})(`{3,}|~{3,})\s*mermaid\s*$/i;

function readFence(lines: string[], index: number) {
	const [, indent, fence] = OPENS.exec(lines[index]) ?? [];
	if (!fence) return null;
	const closes = new RegExp(`^ {0,3}${fence[0]}{${fence.length},}\\s*$`);
	let end = index + 1;
	while (end < lines.length && !closes.test(lines[end])) end++;
	const code = lines.slice(index + 1, end).map((line) => {
		const spaces = line.length - line.trimStart().length;
		return line.slice(Math.min(indent.length, spaces));
	});
	return {
		code: trimmed(code.join("\n")),
		next: Math.min(end + 1, lines.length),
	};
}

/** Without empty lines around it; the indent of the first line stays. */
export const trimmed = (code: string) =>
	code.replace(/\r\n?/g, "\n").replace(/^(?:[ \t]*\n)+|\s+$/g, "");

/** Of what someone typed or pasted, the source alone. */
export function bare(text: string): string {
	const code = trimmed(text);
	const lines = code.trimStart().split("\n");
	const found = readFence(lines, 0);
	return found && found.next === lines.length ? found.code : code;
}

export const mermaidFormat = {
	type: TYPE,
	content: false,
	defaults: (): MermaidProps => ({ code: "" }),
	parsers: [
		{
			// Before code blocks.
			priority: 110,
			interruptsParagraph: true,
			parse<Made>(lines: string[], index: number, ctx: ParseContext<Made>) {
				const found = readFence(lines, index);
				return (
					found && {
						blocks: [ctx.createBlock(TYPE, { code: found.code })],
						next: found.next,
					}
				);
			},
		},
	],
	plainText: (block: Block) => codeOf(block),
	toMarkdown(block: Block) {
		const code = codeOf(block);
		let fence = "```";
		while (code.includes(fence)) fence += "`";
		return `${fence}mermaid\n${code}${code && "\n"}${fence}`;
	},
	toHtml: (block: Block, ctx: { escapeHtml(text: string): string }) =>
		`<pre><code class="language-mermaid">${ctx.escapeHtml(codeOf(block))}</code></pre>`,
};

/** `installPlugin(mermaidFormats)`: diagrams are kept, and written as they were read. */
export const mermaidFormats = {
	name: TYPE,
	blocks: [
		{ type: TYPE, defaults: mermaidFormat.defaults, schema: mermaidFormat },
	],
};
