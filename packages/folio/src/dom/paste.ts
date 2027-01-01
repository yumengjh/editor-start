import type { Block, Run } from "../model/types";
import type { Pasted, PastedData } from "../plugin";
import { BLOCKS_MIME } from "../store/commands";
import { htmlToBlocks } from "./pasteHtml";
import { cleanText, looksLikeMarkdown, textToBlocks } from "./pasteText";

export { blocksToRuns } from "./blockText";

export const isMarkdownFile = (file: File) =>
	/\.(md|markdown|txt)$/i.test(file.name);

export type PastePayload =
	| {
			kind: "blocks";
			blocks: Block[];
			/** The same without what a plugin guessed: see `Pasted`. */
			plain?: Block[];
	  }
	| { kind: "text"; text: string }
	| { kind: "files"; files: File[] };

/** What the plugins make of it; null when they leave it to the editor. */
export type PasteReader = (data: PastedData) => Pasted | null;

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

function given(pasted: Pasted | null): PastePayload | null {
	if (!pasted) return null;
	if ("text" in pasted)
		return pasted.text ? { kind: "text", text: pasted.text } : null;
	const { blocks, plain } = pasted;
	if (!blocks.length) return null;
	return plain?.length
		? { kind: "blocks", blocks, plain }
		: { kind: "blocks", blocks };
}

function plainPayload(source: string): PastePayload | null {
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

/** Text without formatting: put in at once by a phone keyboard. */
export function textPayload(
	text: string,
	read: PasteReader,
): PastePayload | null {
	const data = { html: "", text, files: [], getData: () => "" };
	return given(read(data)) ?? plainPayload(text);
}

const FORMATTED =
	/<(h[1-6]|ul|ol|li|table|blockquote|pre|img|strong|b|em|i|a|code|hr|s|del|u)[\s>]/i;

/** Decide how clipboard data should land in the editor. */
export function readClipboard(
	data: DataTransfer,
	read: PasteReader,
): PastePayload | null {
	const own = ownBlocks(data.getData(BLOCKS_MIME));
	if (own) return { kind: "blocks", blocks: own };
	const html = data.getData("text/html");
	const text = data.getData("text/plain");
	const files = Array.from(data.files);
	const wanted = given(
		read({ html, text, files, getData: (type) => data.getData(type) }),
	);
	if (wanted) return wanted;
	if (files.length) return { kind: "files", files };
	// Without formatting the text says as much, and has its line breaks.
	if (FORMATTED.test(html)) {
		const blocks = htmlToBlocks(html);
		if (blocks.length) return { kind: "blocks", blocks };
	}
	return plainPayload(text);
}
