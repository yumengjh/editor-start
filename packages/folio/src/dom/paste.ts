import { lengthOf, textOf } from "../model/inline";
import { createBlock } from "../model/schema";
import type { Block, Run } from "../model/types";
import { BLOCKS_MIME } from "../store/commands";
import { htmlToBlocks } from "./pasteHtml";
import {
	cleanText,
	looksLikeMarkdown,
	surelyMarkdown,
	textToBlocks,
} from "./pasteText";

export { blocksToRuns } from "./pasteHtml";

export const isMarkdownFile = (file: File) =>
	/\.(md|markdown|txt)$/i.test(file.name);

export type PastePayload =
	| { kind: "blocks"; blocks: Block[] }
	| { kind: "text"; text: string }
	| { kind: "files"; files: File[] };

/** Blocks copied from an editor; null when the data is something else. */
function ownBlocks(json: string): Block[] | null {
	try {
		const blocks: unknown = JSON.parse(json);
		const valid =
			Array.isArray(blocks) &&
			blocks.length > 0 &&
			blocks.every(
				(b) =>
					typeof b?.type === "string" &&
					typeof b.props === "object" &&
					b.props !== null &&
					(b.content === undefined ||
						(Array.isArray(b.content) &&
							b.content.every((r: Run) => typeof r?.text === "string"))),
			);
		return valid ? (blocks as Block[]) : null;
	} catch {
		return null;
	}
}

/** Text without formatting: from the clipboard, or put in at once by a phone keyboard. */
export function textPayload(source: string): PastePayload | null {
	const text = cleanText(source).replace(/^\n+|\n+$/g, "");
	if (!text) return null;
	const oneLine = !text.includes("\n");
	if (oneLine && /^https?:\/\/\S+$/.test(text.trim()))
		return { kind: "text", text };
	const blocks = textToBlocks(text);
	// A plain line keeps its spaces.
	if (oneLine && blocks[0]?.type === "paragraph" && !looksLikeMarkdown(text))
		return { kind: "text", text };
	return blocks.length ? { kind: "blocks", blocks } : { kind: "text", text };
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
function editorLanguage(data: DataTransfer, html: string): string | null {
	const vscode = data.getData("vscode-editor-data");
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

function codePayload(source: string, language: string): PastePayload | null {
	const code = cleanText(source).replace(/^\n+|\s+$/g, "");
	if (!code.includes("\n")) return code ? { kind: "text", text: code } : null;
	if (
		/^(markdown|mdx|plaintext)$/.test(language) ||
		(!language && surelyMarkdown(code))
	)
		return textPayload(code);
	return {
		kind: "blocks",
		blocks: [createBlock("code", { code, language })],
	};
}

/* ------------------------------------------------------------------ */
/* HTML or text                                                        */
/* ------------------------------------------------------------------ */

const FORMATTED =
	/<(h[1-6]|ul|ol|li|table|blockquote|pre|strong|b|em|i|code|hr|s|del|u|dl)[\s>]|font-weight:\s*(bold|[6-9]00)|font:[^;"']*\bbold\b|font-style:\s*italic|line-through|mso-list/i;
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

/** Decide how clipboard data should land in the editor. */
export function readClipboard(data: DataTransfer): PastePayload | null {
	const own = ownBlocks(data.getData(BLOCKS_MIME));
	if (own) return { kind: "blocks", blocks: own };
	const html = data.getData("text/html");
	const text = data.getData("text/plain");
	const files = Array.from(data.files);
	if (files.length) {
		// Office apps add a picture of what was copied; "copy image" adds an <img>.
		if (html && files.every((file) => file.type.startsWith("image/"))) {
			const blocks = htmlToBlocks(html);
			if (blocks.some((b) => b.type === "table" || lengthOf(b.content) > 0))
				return { kind: "blocks", blocks };
		}
		return { kind: "files", files };
	}
	const language = editorLanguage(data, html);
	if (language !== null && text) return codePayload(text, language);
	const formatted = FORMATTED.test(html);
	// Markdown source shown on a page: its text says more than its HTML.
	const source = !formatted && looksLikeMarkdown(cleanText(text));
	if (html && !source && (formatted || STRUCTURED.test(html))) {
		const blocks = htmlToBlocks(html);
		if (blocks.length && !isSqueezed(blocks, html, text))
			return { kind: "blocks", blocks };
	}
	return textPayload(text);
}
