/** Which of the formats on the clipboard says most, and what it says. */
import type { Block, Pasted, PastedData, PasteTools, Run } from "./editor";
import { htmlToBlocks } from "./html";
import { lengthOf, textOf } from "./runs";
import { readSource, withoutSource } from "./source";
import { cleanText, readLines, surelyMarkdown, textToBlocks } from "./text";

export interface ReadOptions {
	/** Turn HTML that is written as text into what it says. */
	source: boolean;
	/** Look for structure in text that has lost all formatting. */
	guess: boolean;
}

/** Text without formatting: from the clipboard, or put in at once by a phone keyboard. */
function readText(
	source: string,
	tools: PasteTools,
	options: ReadOptions,
): Pasted | null {
	const text = cleanText(source).replace(/^\n+|\n+$/g, "");
	if (!text) return null;
	const oneLine = !text.includes("\n");
	if (oneLine && /^https?:\/\/\S+$/.test(text.trim())) return { text };
	const html = options.source ? readSource(text, tools) : null;
	if (html) return html;
	const { blocks: read, guessed } = readLines(
		text,
		tools,
		options.guess && !oneLine,
	);
	const finished = (all: Block[]) =>
		options.source ? withoutSource(all, tools) : all;
	const blocks = finished(read);
	const same = blocks.length === 1 && blocks[0] === read[0];
	// A plain line keeps its spaces.
	if (
		oneLine &&
		same &&
		blocks[0].type === "paragraph" &&
		!tools.isMarkdown(text)
	)
		return { text };
	if (!blocks.length) return { text };
	return guessed
		? { blocks, plain: finished(textToBlocks(text, tools)) }
		: { blocks };
}

/* ------------------------------------------------------------------ */
/* Code editors                                                        */
/* ------------------------------------------------------------------ */

/** VS Code's names for languages that are written differently after ```. */
const EDITOR_LANGUAGES: Record<string, string> = {
	javascriptreact: "jsx",
	typescriptreact: "tsx",
	shellscript: "bash",
	"objective-c": "objectivec",
};

/** Text copied in a code editor: the language, "" if unknown, or null for other sources. */
function editorLanguage({ html, getData }: PastedData): string | null {
	const vscode = getData("vscode-editor-data");
	if (vscode) {
		try {
			const mode = (JSON.parse(vscode) as { mode?: unknown }).mode;
			if (typeof mode === "string") return EDITOR_LANGUAGES[mode] ?? mode;
		} catch {
			/* not from VS Code */
		}
	}
	const outer = html
		.replace(/<!--.*?-->|<\/?(html|head|body|meta)\b[^>]*>/gis, "")
		.match(/^\s*<div style=(?:"([^"]*)"|'([^']*)')/i);
	const style = outer?.[1] ?? outer?.[2] ?? "";
	return /white-space:\s*pre/i.test(style) &&
		/font-family:[^;]*(mono|menlo|consolas|courier)/i.test(style) &&
		!/<(p|h[1-6]|ul|ol|table|a|strong)[\s>]/i.test(html)
		? ""
		: null;
}

function readCode(
	source: string,
	language: string,
	tools: PasteTools,
	options: ReadOptions,
): Pasted | null {
	const code = cleanText(source).replace(/^\n+|\s+$/g, "");
	const text = /^(markdown|mdx|plaintext)$/.test(language);
	if (text || (!language && surelyMarkdown(code)))
		return readText(code, tools, options);
	if (!code.includes("\n")) return code ? { text: code } : null;
	return { blocks: [tools.createBlock("code", { code, language })] };
}

/* ------------------------------------------------------------------ */
/* HTML or text                                                        */
/* ------------------------------------------------------------------ */

const FORMATTED =
	/<(h[1-6]|ul|ol|li|table|blockquote|pre|strong|b|em|i|code|hr|s|del|u|dl)[\s>]|font-weight:\s*(bold|[6-9]00)|font:[^;"']*\bbold\b|font-style:\s*italic|line-through|mso-list|<span[^>]*\sdata-type=|<math[\s>]|class=["'](?:katex|mjx)|data-subtype=/i;
const STRUCTURED = /<(p|br|a|img|figure|details)[\s/>]/i;

const filledLines = (text: string) =>
	text.split("\n").filter((line) => line.trim()).length;

function linesOf(block: Block): number {
	if (block.type === "code") return filledLines(String(block.props.code));
	if (block.type === "table")
		return (block.props.rows as Run[][][])
			.flat()
			.reduce((n, cell) => n + Math.max(1, filledLines(textOf(cell))), 0);
	return Math.max(1, filledLines(textOf(block.content)));
}

/**
 * Whether the HTML lost line breaks that the text still has. Text with links
 * or formatting must lose many: small labels in a line are lines in the text.
 */
function isSqueezed(blocks: Block[], html: string, text: string) {
	if (/katex|mathjax|<math/i.test(html)) return false;
	const expected = filledLines(cleanText(text));
	const found = blocks.reduce((n, block) => n + linesOf(block), 0);
	const formatted = blocks.some(
		(b) => b.type !== "paragraph" || b.content?.some((run) => run.marks),
	);
	return formatted
		? expected >= 8 && found * 4 <= expected
		: expected >= 2 && found * 2 <= expected;
}

/** Null leaves it to the editor. */
export function read(
	data: PastedData,
	tools: PasteTools,
	options: ReadOptions,
): Pasted | null {
	const { html, text, files } = data;
	const finished = (blocks: Block[]) =>
		options.source ? withoutSource(blocks, tools) : blocks;
	if (files.length) {
		// Office apps add a picture of what was copied; "copy image" adds an <img>.
		if (!html || !files.every((file) => file.type.startsWith("image/")))
			return null;
		const blocks = htmlToBlocks(html, tools);
		return blocks.some((b) => b.type === "table" || lengthOf(b.content) > 0)
			? { blocks: finished(blocks) }
			: null;
	}
	const language = editorLanguage(data);
	if (language !== null && text)
		return readCode(text, language, tools, options);
	const formatted = FORMATTED.test(html);
	// Source shown on a page: its text says more than its HTML.
	const source =
		!formatted &&
		(tools.isMarkdown(cleanText(text)) ||
			(options.source && readSource(cleanText(text), tools) !== null));
	if (html && !source && (formatted || STRUCTURED.test(html))) {
		const blocks = htmlToBlocks(html, tools);
		if (blocks.length && !isSqueezed(blocks, html, text))
			return { blocks: finished(blocks) };
	}
	return readText(text, tools, options);
}
