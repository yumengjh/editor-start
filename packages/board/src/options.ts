import type {
	BoardBackground,
	BoardColor,
	BoardData,
	BoardElement,
	InkTool,
} from "./core/model";
import type { ChangeOrigin } from "./core/store";
import type { SvgOptions } from "./core/svg";
import type { DeepPartial, Messages } from "./locale";

export type BoardTheme = "light" | "dark" | "auto";

/** The groups of buttons in the bar at the bottom. */
export type BoardTool = "draw" | "sticky" | "shape" | "text" | "image";
export const BOARD_TOOLS: readonly BoardTool[] = [
	"draw",
	"sticky",
	"shape",
	"text",
	"image",
];

/** What the pointer does: arrange elements, or one of the drawing tools. */
export type PointerTool = "select" | InkTool | "eraser" | "lasso";

export interface BoardChange {
	/** Counts up with every change, including undo and redo. */
	revision: number;
	/** `"set"`: replaced by `setData()`. */
	origin: ChangeOrigin;
}

export interface BoardOptions {
	/** The board to start with, as `getData()` returned it. Checked on the way in. */
	data?: BoardData | null;
	/** `"zh"`, `"en"`, or left out: the language of the page. */
	locale?: string;
	/** Override any built-in text. */
	messages?: DeepPartial<Messages>;
	/** Default `"auto"`: follows the system. */
	theme?: BoardTheme;
	/** Look around only: pan, zoom and export. */
	readOnly?: boolean;
	/** Which tools to offer, in this order. Default: all. */
	tools?: readonly BoardTool[];
	/** Pattern of a board that has not chosen one. Default `"dots"`. */
	background?: BoardBackground;
	/** Keep the board in this browser (IndexedDB) under this name. */
	storageKey?: string;
	/** Store a picture and return its address. Default: inside the board, made smaller. */
	uploadImage?(file: File): Promise<string>;
	/**
	 * Take an exported picture, for example to share it. Default: the browser's
	 * download, which the web view of an app does not have.
	 */
	saveFile?(file: File): void | Promise<void>;
	/** After every finished edit. Read the board with `board.getData()`. */
	onChange?(change: BoardChange, board: Board): void;
	/** Shows a “Done” button and is called when it is pressed. */
	onDone?(board: Board): void;
	/** Ready to use; with `storageKey`, after the saved board is loaded. */
	onReady?(board: Board): void;
	/** Something failed that the user was told about, such as an upload. */
	onError?(error: unknown): void;
	/** Extra class on the root element. */
	className?: string;
}

/** What can change after mounting. */
export type BoardUpdate = Partial<Omit<BoardOptions, "data" | "storageKey">>;

export interface PngOptions {
	/** Pixels per board unit. Default 2, less for very large boards. */
	scale?: number;
	padding?: number;
	/** Default: the paper color of the theme. `null`: transparent. */
	background?: string | null;
}

export interface Board {
	/** The board's root element. */
	readonly root: HTMLElement;
	/** Counts up with every change; 0 for a board as it was loaded. */
	readonly revision: number;
	getData(): BoardData;
	/** Replace the board and forget its undo history. */
	setData(data: BoardData | null): void;
	/** Whether there is nothing on the board. */
	isEmpty(): boolean;
	/** Add elements on top, as one undo step. Returns their ids. */
	insert(elements: readonly BoardElement[]): string[];
	getSelection(): string[];
	setSelection(ids: readonly string[]): void;
	getTool(): PointerTool;
	setTool(tool: PointerTool): void;
	/** Color and width of a pen, for the next strokes. */
	setPen(tool: InkTool, style: { color?: BoardColor; size?: number }): void;
	undo(): void;
	redo(): void;
	/** Show everything. */
	zoomToFit(): void;
	getZoom(): number;
	setZoom(zoom: number): void;
	toSvg(options?: SvgOptions): string;
	toPng(options?: PngOptions): Promise<Blob>;
	/** Change options after mounting. */
	update(options: BoardUpdate): void;
	focus(): void;
	destroy(): void;
}
