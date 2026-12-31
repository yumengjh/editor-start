/**
 * The board as a document has it: in Markdown, in HTML and as text. It has
 * nothing of the view, for it also runs where there is no page (the renderer
 * for Rust servers runs it in QuickJS).
 */
import { describe } from "./core/describe";
import { type BoardData, isTextual, readBoard } from "./core/model";
import { boardToSvg, escapeXml } from "./core/svg";

/**
 * What the block keeps in the document. Not an interface: those cannot be
 * passed as the editor's `Record<string, unknown>`.
 */
export type BoardBlockProps = { data: BoardData | null };

type Block = { props: BoardBlockProps };

const pictures = new WeakMap<object, string>();

/** The drawing for a page; `currentColor` follows the page's theme. */
export function pictureOf(data: unknown): string {
	if (typeof data !== "object" || data === null) return "";
	let svg = pictures.get(data);
	if (svg === undefined) {
		const board = readBoard(data);
		svg = board.elements.length
			? boardToSvg(board, { ink: "currentColor", padding: 12 }).replace(
					"<svg ",
					// Inline, so that exported HTML needs no stylesheet.
					'<svg style="display:block;max-width:100%;max-height:36rem;height:auto;margin:0 auto" ',
				)
			: "";
		pictures.set(data, svg);
	}
	return svg;
}

export const boardSchema = (type: string) => ({
	type,
	content: false,
	defaults: (): BoardBlockProps => ({ data: null }),
	// On one line: a drawing is not for reading in the source.
	toMarkdown: (block: Block) =>
		`\`\`\`block:${type}\n${JSON.stringify({ props: block.props })}\n\`\`\``,
	toHtml: (block: Block) =>
		`<figure data-block="${escapeXml(type)}" style="margin:1em 0">${pictureOf(block.props.data)}</figure>`,
	describe: (block: Block) => {
		const { elements } = readBoard(block.props.data);
		return elements.length
			? [{ text: "A board, with these on it:" }, ...describe(elements)]
			: [];
	},
	// Notes and labels count as text and can be searched for.
	plainText: (block: Block) =>
		readBoard(block.props.data)
			.elements.filter(isTextual)
			.map((el) => el.text)
			.filter(Boolean)
			.join("\n"),
});
