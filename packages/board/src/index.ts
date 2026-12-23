/**
 * Yueboard: an infinite canvas for handwriting, notes, shapes and pictures.
 * Plain DOM, no dependencies.
 *
 * ```ts
 * import { createBoard } from "@yumg/yueboard";
 * import "@yumg/yueboard/style.css";
 * const board = createBoard("#board", { storageKey: "my-board" });
 * ```
 */
import type { Board, BoardOptions } from "./options";
import { BoardView } from "./view/view";

export {
	type BoardBlockContext,
	type BoardBlockOptions,
	type BoardBlockProps,
	boardBlock,
} from "./block";
export {
	type BoardBackground,
	type BoardColor,
	type BoardData,
	type BoardElement,
	emptyBoard,
	type ImageElement,
	type InkElement,
	type InkTool,
	type LineElement,
	type LineEnd,
	newId,
	readBoard,
	SHAPE_KINDS,
	type ShapeElement,
	type ShapeKind,
	type Side,
	type StickyElement,
	type TextAlign,
	type TextElement,
} from "./core/model";
export { type InkPoint, packPoints, unpackPoints } from "./core/points";
export { boardToSvg, type SvgOptions } from "./core/svg";
export type { Messages } from "./locale";
export { type OpenBoardOptions, openBoard } from "./open";
export {
	BOARD_TOOLS,
	type Board,
	type BoardChange,
	type BoardOptions,
	type BoardTheme,
	type BoardTool,
	type BoardUpdate,
	type PngOptions,
	type PointerTool,
} from "./options";

/** Mount a board into an element, which gives it its size. */
export function createBoard(
	target: HTMLElement | string,
	options: BoardOptions = {},
): Board {
	const host =
		typeof target === "string"
			? document.querySelector<HTMLElement>(target)
			: target;
	if (!host)
		throw new Error(`Yueboard: mount target not found: ${String(target)}`);
	return new BoardView(host, options);
}
