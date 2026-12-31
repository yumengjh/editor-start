/**
 * A pen for the whole page of the Yueditor document editor: press the button,
 * and one draws over the text instead of writing in it.
 *
 * ```ts
 * import { createEditor } from "@yumg/yueditor";
 * import { pageInk } from "@yumg/yueboard/page";
 * import "@yumg/yueboard/style.css";
 *
 * createEditor("#editor", { plugins: [pageInk()] });
 * ```
 *
 * The pens are those of the board; what draws is downloaded with the first
 * press. A page that only shows documents takes `pageInkReader` from
 * `@yumg/yueboard/reader`.
 */
import { type DeepPartial, type Messages, messagesFor } from "./locale";
import type { BoardTool } from "./options";
import {
	INK_TYPE,
	type InkItem,
	type InkProps,
	type InkStroke,
	inkSchema,
} from "./page/data";
import { drawTools } from "./page/draw";
import type { PageEditor } from "./page/editor";
import { handMenu, handStyle } from "./page/hand";
import type { Kept } from "./page/mode";
import { compareInk, drawInk } from "./page/view";
import { icons } from "./ui/icons";
import { newPens } from "./ui/tray";

export type { InkItem, InkProps, InkStroke };

/** Among the buttons of a bar, as the editor's `Place`. */
type Place = { before?: string; after?: string };

export interface PageInkOptions {
	/**
	 * What the ＋ beside the pens adds. Default: notes, shapes, text and pictures;
	 * with none of them there is no ＋.
	 */
	tools?: readonly Exclude<BoardTool, "draw">[];
	/** Override any built-in text. */
	messages?: DeepPartial<Messages>;
	/** Where its button is in the formatting toolbar; false: nowhere. */
	toolbar?: boolean | Place;
	/**
	 * Where it is on a phone: in the bar above the keyboard, and in the one that
	 * stays without it. False: nowhere.
	 */
	keyboard?: boolean | Place;
	/**
	 * Where the menu for what is drawn around words is in the formatting toolbar.
	 * False: there is none, there and on a phone; what a text has is still drawn.
	 */
	marks?: boolean | Place;
	/** Shortcut, as in the editor's `keys`; false for none. Default "Mod-Shift-d". */
	shortcut?: string | false;
	/** The part that draws could not be downloaded, or a stroke not be kept. */
	onError?(error: unknown): void;
}

const NAME = "page-ink";
const KEY = "pageInk";

const loadMode = () => import("./page/mode");

export function pageInk(options: PageInkOptions = {}) {
	const {
		tools = ["sticky", "shape", "text", "image"],
		toolbar = { after: "highlight" },
		keyboard = { after: "todo" },
		marks = { after: "highlight" },
		shortcut = "Mod-Shift-d",
		onError = (error: unknown) => console.error("[yueboard]", error),
	} = options;
	const texts = (locale: string) => {
		const { page } = messagesFor(locale, options.messages);
		return { [KEY]: page };
	};
	const kept: Kept = { pens: newPens(), tool: "pen" };

	const isOpen = (editor: PageEditor) => editor.getCover() === NAME;
	/** Pressed again before it was there: not twice. */
	let loading = false;
	const toggle = async (editor: PageEditor) => {
		if (isOpen(editor)) return editor.closeCover();
		if (loading || editor.isReadOnly()) return;
		loading = true;
		try {
			const { PageDrawing } = await loadMode();
			const drawing = new PageDrawing(editor, {
				name: NAME,
				title: `${KEY}.title`,
				kept,
				tools,
				messages: options.messages,
				onError,
			});
			editor.openCover(drawing.cover());
		} catch (error) {
			onError(error);
		} finally {
			loading = false;
		}
	};
	const run = (editor: PageEditor) => void toggle(editor);

	return {
		name: NAME,
		messages: { zh: texts("zh"), en: texts("en") },
		textStyles: [marks ? handMenu(KEY, marks) : handStyle],
		blocks: [
			{
				type: INK_TYPE,
				defaults: inkSchema.defaults,
				schema: { ...inkSchema, pageTools: drawTools(KEY) },
				render: drawInk,
				compare: compareInk,
				slash: false as const,
			},
		],
		buttons: [
			{
				key: KEY,
				title: `${KEY}.draw`,
				icon: icons.draw,
				onClick: run,
				active: isOpen,
				in: {
					toolbar,
					keyboard: keyboard && {
						...(typeof keyboard === "object" ? keyboard : {}),
						contexts: ["rest" as const, "text" as const],
					},
				},
			},
		],
		keys: shortcut ? { [shortcut]: { label: `${KEY}.draw`, run } } : {},
	};
}
