/**
 * The board as a block of the Yueditor document editor:
 *
 * ```ts
 * import { defineBlock } from "@yumg/yueditor";
 * import { boardBlock } from "@yumg/yueboard/block";
 * defineBlock(boardBlock());
 * ```
 *
 * Only the picture is drawn at first; the board itself is downloaded when one
 * is opened, or when the pointer comes near.
 *
 * It only relies on the shape `defineBlock` expects, so neither package
 * depends on the other.
 */
import { type BoardData, isTextual, readBoard } from "./core/model";
import { boardToSvg, escapeXml } from "./core/svg";
import { messagesFor } from "./locale";
import type { OpenBoardOptions } from "./open";
import type { BoardTheme } from "./options";
import { icons } from "./ui/icons";

/**
 * What the block keeps in the document. Not an interface: those cannot be
 * passed as the editor's `Record<string, unknown>`.
 */
export type BoardBlockProps = { data: BoardData | null };

/** The parts of the editor's block context that are used here. */
export interface BoardBlockContext {
	block: { id: string; props: BoardBlockProps };
	readOnly: boolean;
	editor: { getTheme?(): BoardTheme };
	update(props: Partial<BoardBlockProps>): void;
}

export interface BoardBlockOptions
	extends Pick<
		OpenBoardOptions,
		| "locale"
		| "messages"
		| "tools"
		| "background"
		| "uploadImage"
		| "saveFile"
		| "onOpen"
		| "onClose"
		| "onError"
	> {
	/** Type name in the document, after "block:". Default `"board"`. */
	type?: string;
	/** Name in the "/" menu: text, or a key of the editor's messages. */
	label?: string;
}

const loadBoard = () => import("./open");

const pictures = new WeakMap<object, string>();

/** The drawing for a page; `currentColor` follows the page's theme. */
function pictureOf(data: unknown): string {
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

export function boardBlock(options: BoardBlockOptions = {}) {
	const { type = "board", label, ...boardOptions } = options;
	const texts = () => messagesFor(options.locale, options.messages);

	return {
		type,
		defaults: (): BoardBlockProps => ({ data: null }),
		schema: {
			type,
			content: false,
			defaults: (): BoardBlockProps => ({ data: null }),
			// On one line: a drawing is not for reading in the source.
			toMarkdown: (block: { props: BoardBlockProps }) =>
				`\`\`\`block:${type}\n${JSON.stringify({ props: block.props })}\n\`\`\``,
			toHtml: (block: { props: BoardBlockProps }) =>
				`<figure data-block="${escapeXml(type)}" style="margin:1em 0">${pictureOf(block.props.data)}</figure>`,
			// Notes and labels count as text and can be searched for.
			plainText: (block: { props: BoardBlockProps }) =>
				readBoard(block.props.data)
					.elements.filter(isTextual)
					.map((el) => el.text)
					.filter(Boolean)
					.join("\n"),
		},
		render(el: HTMLElement, first: BoardBlockContext) {
			let ctx = first;
			let open = false;
			let shown: { data: unknown; readOnly: boolean } | null = null;
			const preview = document.createElement("button");
			preview.type = "button";
			preview.className = "yb-embed";
			preview.dataset.interactive = "";
			el.append(preview);

			const show = () => {
				const { data } = ctx.block.props;
				if (shown?.data === data && shown.readOnly === ctx.readOnly) return;
				shown = { data, readOnly: ctx.readOnly };
				const m = texts();
				const svg = pictureOf(data);
				preview.dataset.empty = String(!svg);
				preview.disabled = ctx.readOnly && !svg;
				preview.setAttribute(
					"aria-label",
					ctx.readOnly ? m.block.view : m.block.edit,
				);
				preview.innerHTML =
					svg ||
					`<span class="yb-embed-icon">${icons.board}</span><span>${escapeXml(ctx.readOnly ? m.board : m.block.empty)}</span>`;
			};

			const start = async () => {
				const { openBoard } = await loadBoard();
				let saved = 0;
				const store = () => {
					if (ctx.readOnly || board.revision === saved) return;
					saved = board.revision;
					ctx.update({ data: board.getData() });
				};
				// Closing the page must not lose the drawing.
				const hidden = () => {
					if (document.visibilityState === "hidden") store();
				};
				const board = openBoard({
					...boardOptions,
					data: ctx.block.props.data,
					theme: ctx.editor.getTheme?.() ?? "auto",
					readOnly: ctx.readOnly,
					from: preview,
					onDone: store,
					onClose: () => {
						open = false;
						document.removeEventListener("visibilitychange", hidden);
						options.onClose?.();
					},
				});
				document.addEventListener("visibilitychange", hidden);
			};
			preview.addEventListener("click", () => {
				if (open) return;
				open = true;
				start().catch((error) => {
					open = false;
					options.onError?.(error);
				});
			});
			// A failed download is tried again by the click.
			preview.addEventListener(
				"pointerenter",
				() => void loadBoard().catch(() => {}),
				{ once: true },
			);

			show();
			return {
				update(next: BoardBlockContext) {
					ctx = next;
					show();
				},
			};
		},
		slash: {
			label: label ?? texts().board,
			icon: icons.board,
			keywords: texts().block.keywords.split(" ").concat("board", "画板"),
			group: "media" as const,
		},
	};
}
