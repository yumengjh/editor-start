import type { ComponentType } from "react";
import type { BlockTap, BlockViewProps, SlashItem } from "./blocks/registry";
import type { PageWords } from "./layout/follow";
import { toFencedJson } from "./markdown";
import { escapeHtml } from "./model/inline";
import { addPiece, type InlinePiece } from "./model/pieces";
import {
	type BlockSchema,
	extendSchema,
	registerSchema,
	type SchemaExtension,
} from "./model/schema";
import { addTextStyle, type TextStyle } from "./model/textStyles";
import type { Block, BlockProps, Marks, Run } from "./model/types";
import type {
	CustomItem,
	FolioAPI,
	IconSource,
	KeyboardToolbarContext,
} from "./options";
import type { Services } from "./services";
import type { RecordPart } from "./storage/parts";
import type { EditorChange } from "./store/store";

/* ------------------------------------------------------------------ */
/* Drawing                                                             */
/* ------------------------------------------------------------------ */

/** What a framework-free block renderer receives. */
export interface DomBlockContext<P extends BlockProps = BlockProps> {
	block: Block<P>;
	readOnly: boolean;
	editor: FolioAPI;
	/**
	 * Only for `compare`: the block as it was, `block` being what it is to
	 * become. Without it the block is new.
	 */
	was?: Block<P>;
	/**
	 * Only for `compare` of a block that lies over the text (`schema.floats`), in
	 * two columns: which of the two is drawn here. `block` and `was` are the same
	 * in both.
	 */
	side?: "before" | "after";
	/** Merge new props into the block (undoable). */
	update(props: Partial<P>): void;
	/** Select this block (e.g. on click) so it can be moved / deleted. */
	select(): void;
	/** Open a plugin's panel for this block, next to `anchor`. */
	openPanel(name: string, anchor?: Element, data?: unknown): void;
}

/** Returned by a DOM renderer to receive updates and clean up. */
export interface DomBlockInstance<P extends BlockProps = BlockProps> {
	update?(ctx: DomBlockContext<P>): void;
	/**
	 * Of a block that lies over the text (`schema.floats`): after each drawing of
	 * it, and whenever the text moved, by another width or by what was written.
	 */
	follow?(words: PageWords): void;
	destroy?(): void;
}

/** Fill `el`; what is returned hears about changes. */
export type DomRender<P extends BlockProps = BlockProps> = (
	el: HTMLElement,
	ctx: DomBlockContext<P>,
	// biome-ignore lint/suspicious/noConfusingVoidType: a renderer may return nothing
) => DomBlockInstance<P> | undefined | void;

/**
 * A slot in plain DOM. It is drawn again when its block changes. One that also
 * shows something else (the blocks below it, a setting of the plugin) says so
 * with `watch`: it is drawn again when that returns another value, compared
 * with `Object.is`. `watch` runs after every change of the document and after
 * `editor.refresh()`, so return a string or a number and keep it quick.
 */
export type DomSlot<P extends BlockProps = BlockProps> =
	| DomRender<P>
	| {
			render: DomRender<P>;
			watch(editor: FolioAPI, block: Block<P>): unknown;
	  };

/**
 * Places around a block that others can fill:
 * - `prefix`: before the text, instead of the type's own marker (text blocks);
 * - `end`: after the text, on its first line (text blocks);
 * - `below`: under the block, in line with its text;
 * - `after`: a row of its own after the block, which stays when the block is
 *   hidden.
 */
export type SlotName = "prefix" | "end" | "below" | "after";

/** How a type looks besides, or instead of, what it draws itself. */
export interface BlockLook<P extends BlockProps = BlockProps> {
	/** Extra class names on the block, for styles of your own. */
	className?(block: Block<P>): string;
	/**
	 * A toolbar for it, as pictures have one. Its buttons are among the plugin's
	 * `buttons`; `getTargets()` is the block. What all blocks have is elsewhere:
	 * to move it, copy it, take it away.
	 */
	toolbar?: BlockToolbar;
	/** Hint in an empty text block: text or a message key. */
	placeholder?(block: Block<P>): string;
	/** Slots in plain DOM… */
	slots?: Partial<Record<SlotName, DomSlot<P>>>;
	/** …or as React components, which may use the hooks of `/react`. */
	components?: Partial<Record<SlotName, ComponentType<BlockViewProps<P>>>>;
}

/** What the toolbar over a block has while that block alone is selected. */
export interface BlockToolbar {
	/** The `key` of buttons of this plugin or others, and "|" between them. */
	items: readonly string[];
	/** What it goes over: a selector inside the block. Default: all of it. */
	frame?: string;
}

/** Changes to a block type that exists: how it is written, and how it looks. */
export interface BlockExtension<P extends BlockProps = BlockProps>
	extends SchemaExtension<P>,
		BlockLook<P> {}

/* ------------------------------------------------------------------ */
/* A new type                                                          */
/* ------------------------------------------------------------------ */

export interface BlockDefinition<P extends BlockProps = BlockProps>
	extends BlockLook<P> {
	/** Unique type name, e.g. "video" (letters, digits and "-"). */
	type: string;
	/** Default props of a new block. */
	defaults?: () => P;
	/**
	 * Markdown / HTML conversion and editing behaviour. Everything is
	 * optional: without `toMarkdown` the block round-trips losslessly as a
	 * ```block:<type> JSON fence. With `content: true` it is a text block: the
	 * editor draws the text, and `slots`, `className` and `placeholder` the rest.
	 */
	schema?: Partial<Omit<BlockSchema<P>, "type" | "defaults">>;
	/** Render with React… */
	component?: ComponentType<BlockViewProps<P>>;
	/** …or with plain DOM: fill `el`, optionally return update / destroy. */
	render?: DomRender<P>;
	/**
	 * Draws in a review what is about to change in the block, `ctx.was` being
	 * what it was. Without it both are shown, one beside the other. Every press
	 * reaches it. `ctx.update` goes on writing in what is proposed: it is still
	 * to be decided on. Say there all that is different: the card beside it then
	 * tells nothing of the props. One that lies over the text is also drawn by it
	 * in the history. There a frame is around each `[data-float-box]`; to tell
	 * what happened to a part of it, give each part a box of its own, with
	 * `data-float-state="added"`, `"removed"`, `"modified"` or `"was"` (where a
	 * modified one was). The last box is where one is taken to.
	 */
	compare?: DomRender<P>;
	/**
	 * What a finger's tap does. `"select"` (default): the first tap selects the
	 * block, so that it can be moved and deleted on a phone; the next ones reach
	 * its content. `"content"`: every tap does. Leave room beside the controls
	 * then, or call `ctx.select()`; the block cannot be selected otherwise.
	 * `"parts"`: what you draw with the attribute `data-live` answers the first
	 * tap, for buttons that are in plain sight; a tap on the rest selects.
	 */
	tap?: BlockTap;
	/** Entry in the "/" menu; false to hide it. */
	slash?:
		| false
		| {
				/** Message key or literal text. */
				label: string;
				icon?: IconSource;
				keywords?: string[];
				group?: SlashItem["group"];
				hint?: string;
				props?: Partial<P>;
				/** Text can be turned into it: for text blocks. */
				turnInto?: boolean;
		  };
}

/** The schema a definition stands for, with what it leaves out. */
export function schemaOf<P extends BlockProps>(
	def: BlockDefinition<P>,
): BlockSchema<P> {
	const text = def.schema?.content === true;
	return {
		content: false,
		toMarkdown: (block) => toFencedJson(block),
		toHtml: (block, ctx) =>
			`<div data-block="${escapeHtml(block.type)}">${text ? ctx.inlineHtml(block.content) : ""}</div>`,
		...(text ? null : { plainText: () => "" }),
		...def.schema,
		type: def.type,
		defaults: def.defaults ?? (() => ({}) as P),
	};
}

/* ------------------------------------------------------------------ */
/* Plugins                                                             */
/* ------------------------------------------------------------------ */

/** Where among the other items; without either, or when it is not there, last. */
export interface Place {
	/** Name of a built-in item, or `key` of another button. */
	before?: string;
	after?: string;
	/**
	 * Takes the place of a built-in item that it does more than. While the button
	 * is not `visible` the built-in one is there; where a host's list has left
	 * that out, so is this.
	 */
	instead?: string;
}

/** A button of a plugin. Its `key` can also be used in the host's own lists. */
export interface PluginButton extends CustomItem {
	/** Every place it is offered in. */
	in: {
		/**
		 * The toolbar above the phone keyboard. Without `contexts`: in text, on
		 * selected text, in lists and for selected blocks.
		 */
		keyboard?: boolean | (Place & { contexts?: KeyboardToolbarContext[] });
		/** The formatting toolbar. */
		toolbar?: boolean | Place;
		/** The top bar. */
		header?: boolean | Place;
		/**
		 * The top right corner, for what opens a panel beside the document: last in
		 * the top bar; without one, at the right end of the formatting toolbar, or by
		 * itself, also where it is narrow: nothing else opens it on a phone.
		 * `"start"`: the top left corner instead, in the same way.
		 */
		corner?: boolean | "start";
		/** The floating toolbar over selected text. */
		inline?: boolean;
		/** The toolbar over a selected image, which is `getTargets()` then. */
		image?: boolean | Place;
		/**
		 * The toolbar over a selected block of these types, of whichever plugin,
		 * "image" and "sticker" too. One without a toolbar gets one.
		 */
		block?: Place & { types: readonly string[] };
		/** The menu of the handle beside a block. */
		menu?: boolean;
	};
}

/**
 * A style of text with a menu in the toolbar, and a row in the "Aa" panel of a
 * phone. In a host's list of tools it goes by its `key`.
 */
export interface PluginTextStyle extends TextStyle {
	/** Message key or literal text, like those below. */
	title: string;
	/** For none of them, e.g. "Default font". */
	reset: string;
	/** Each is shown in the style that it is. */
	choices(editor: FolioAPI): {
		value: string;
		label: string;
		/** A heading above the first of its group. */
		group?: string;
		/** Beside it, e.g. that it is missing here. */
		note?: string;
	}[];
	/** Which of them a text has. Default: the one that is its value. */
	current?(value: string): string[];
	toolbar?: Place;
	/**
	 * In the toolbar one icon with an arrow beside it, like the colors, in place
	 * of a menu with words: a press gives a text what was chosen last. It is in
	 * the toolbar over selected text too. The panel of a phone goes on with
	 * `choices`.
	 */
	palette?: {
		/** What it gives before anything was chosen. */
		usual: string;
		/** Shows what a press gives. */
		icon(value: string): IconSource;
		/** What stands in each field, drawn in the style. Message key or text. */
		sample: string;
		rows: {
			label: string;
			values: { value: string; label: string }[];
		}[];
	};
}

/** An entry in the "/" menu and the "+" panel that is not a block type. */
export interface PluginSlashItem {
	id: string;
	/** Message key or literal text. */
	label: string;
	icon?: IconSource;
	keywords?: string[];
	group?: SlashItem["group"];
	hint?: string;
	/** The "/…" that was typed is gone, and the caret is where it was. */
	run(editor: FolioAPI): void;
}

/** What a panel is given, anew whenever the document or the caret moves on. */
export interface PanelContext {
	editor: FolioAPI;
	/** What it is about: the blocks it was opened for, or those at the caret. */
	blocks: Block[];
	/** Whatever `openPanel` was given. */
	data: unknown;
	/** Close it; on a phone the keyboard comes back. */
	close(): void;
}

/**
 * A small window that opens from a button. On a phone, while the keyboard is
 * up, it is one of the keyboard toolbar's panels; elsewhere it floats next to
 * its button. The caret stays where it is as long as the panel has no field.
 */
export interface PluginPanel {
	/** For screen readers: a message key or literal text. */
	title: string;
	/**
	 * Always next to its button, for what is about the page and not the text at
	 * the caret: a phone's keyboard goes away for it. Default false.
	 */
	floats?: boolean;
	/**
	 * For a panel to type in that changes what it opened next to, such as the
	 * source of a formula. It stays beside that while it grows or the page is
	 * scrolled, and nothing else is selected; on a phone it lies on the keyboard
	 * as wide as the screen, with what it is about in view above it. What may be
	 * too tall for that can go by `var(--fo-following-room)`, the height that is
	 * left beside the panel. Its first
	 * field has the focus. `anchor` may be left out for a block that was only just
	 * put in. Whatever closes it calls `destroy`: keep there what was typed.
	 */
	follows?: boolean;
	/** Fill `el`… */
	render?(
		el: HTMLElement,
		ctx: PanelContext,
		// biome-ignore lint/suspicious/noConfusingVoidType: a renderer may return nothing
	): { update?(ctx: PanelContext): void; destroy?(): void } | undefined | void;
	/** …or draw it with React. */
	component?: ComponentType<PanelContext>;
}

/** Something typed that turns into something else, as "- " turns into a list. */
export interface InputRule {
	/** Looked for right before the caret, at the end of what was typed. */
	match: RegExp;
	/** Block types it works in. Default: all with text. */
	types?: string[];
	/**
	 * What becomes of it: the match is replaced by `text` (default: nothing) and
	 * the block gets `type` and `props`. Null: nothing happens. Undoing brings
	 * back what was typed.
	 */
	apply(
		match: RegExpMatchArray,
		block: Block,
	): {
		type?: string;
		props?: BlockProps;
		text?: string;
		/** Once that is done, such as to open a panel for the block. */
		after?(editor: FolioAPI, id: string): void;
	} | null;
}

/** One piece in the text of an editor, for as long as something is open for it. */
export interface PieceHandle {
	/** Its source in the document; "" for one that is yet to be written. */
	readonly text: string;
	/** The block that it is in. */
	readonly blockId: string;
	/** Where it is on the screen. */
	readonly element: HTMLElement;
	/** Draw it as this instead; the document stays as it is. Null: as it is there. */
	draft(text: string | null): void;
	/** Write it into the document, as one step to undo. "" takes it out. */
	write(text: string): void;
	/**
	 * Back to the text, with the caret behind it. Where nobody was writing before,
	 * as after a tap on a phone, the keyboard does not come up for that.
	 */
	leave(): void;
}

/** Something in the middle of a text that is one thing, such as a formula. */
export interface PluginPiece extends InlinePiece {
	/** The styles of what `view` draws: the page's do not reach it in the editor. */
	css?: string;
	/** Someone pressed it, or asked for it with `editor.openPiece`. */
	open?(editor: FolioAPI, piece: PieceHandle): void;
}

/** What is on the clipboard, or was put in at once by a phone keyboard. */
export interface PastedData {
	/** "" where there is none, like `text`. */
	html: string;
	text: string;
	files: readonly File[];
	/** Another format, by its MIME type; "" when it is not there. */
	getData(type: string): string;
}

/** What to paste: blocks, or text that goes into the line. */
export type Pasted =
	| {
			blocks: Block[];
			/**
			 * The same without what was only guessed. It goes in first, as an undo
			 * step of its own: undo brings it back, and undo again takes it out.
			 */
			plain?: Block[];
	  }
	| { text: string };

/** What a plugin needs to make blocks, with the types that this editor has. */
export interface PasteTools {
	editor: FolioAPI;
	createBlock(type: string, props?: BlockProps, content?: Run[]): Block;
	parseMarkdown(markdown: string): Block[];
	/** Whether text has Markdown other than list markers, which any text may have. */
	isMarkdown(text: string): boolean;
	/** The text of blocks for a place that holds only text, like a table cell. */
	toRuns(blocks: readonly Block[]): Run[];
	/** Colour, size and the like, from the `style` of a span that is the editor's own. */
	marksOf(style: string): Marks;
	/**
	 * What a plugin with `inline` makes of this element of the page, such as a
	 * formula: put it in the text, and leave out what is in the element.
	 */
	pieceOf(element: Element): Run | null;
}

/** What is put on the clipboard, besides the editor's own format. */
export interface CopiedData {
	/** Markdown; from `editor.copy()` without its signs. */
	text: string;
	html: string;
}

/** What a plugin shows while the editor is not there yet: `FolioPlugin.loading`. */
export interface LoadingView {
	/**
	 * The editor is there, and the element is gone. What is to go on over the
	 * editor for a moment has a place of its own in the page.
	 */
	ready?(editor: FolioAPI): void;
	/** It is over, at the latest: the editor was taken away. May come twice. */
	destroy?(): void;
}

/** Return false to let the key do what it does otherwise. */
export type KeyCommand = (
	editor: FolioAPI,
	event: KeyboardEvent,
	// biome-ignore lint/suspicious/noConfusingVoidType: most commands return nothing
) => boolean | void;

interface SettingsRow {
	/** Message key or literal text. */
	label: string;
	/** Return false to leave it out for now; asked whenever they are shown. */
	visible?(editor: FolioAPI): boolean;
}

/** A row of the editor's settings that leads to the plugin's own. */
export interface PluginSettingsLink extends SettingsRow {
	/** How it stands there now, in a word or two; asked whenever it is shown. */
	value?(editor: FolioAPI): string | undefined;
	open(editor: FolioAPI): void;
}

/** One with a few things to choose from right there, as the width of the page. */
export interface PluginSettingsChoice extends SettingsRow {
	/** `label`: message key or literal text, a word. */
	choices: readonly { value: string; label: string }[];
	/** Which it is now: asked again after every change of the document. */
	value(editor: FolioAPI): string;
	choose(editor: FolioAPI, value: string): void;
}

export type PluginSettings = PluginSettingsLink | PluginSettingsChoice;

/**
 * Everything one feature adds to an editor, in one object: pass it in the
 * `plugins` option. Create it once, outside of rendering; the same object can
 * serve several editors, and keeps what belongs to one of them in `setup`.
 */
export interface FolioPlugin {
	/** Unique, e.g. "todo". */
	name: string;
	/**
	 * New types, as for `defineBlock`. How types are written and read is the
	 * same for the whole page, because a document must mean the same everywhere.
	 */
	// biome-ignore lint/suspicious/noExplicitAny: each type has its own props
	blocks?: BlockDefinition<any>[];
	/** Changes to types that exist, by name; "*" for all of them. */
	// biome-ignore lint/suspicious/noExplicitAny: each type has its own props
	extend?: Record<string, BlockExtension<any>>;
	/**
	 * Its texts by language, e.g. `{ en: { todo: { today: "Today" } } }`, used as
	 * `t("todo.today")`. The host's `messages` and `translate` go first.
	 */
	messages?: Record<string, Record<string, unknown>>;
	/**
	 * Styles of text that the editor does not have, such as the font. One without
	 * `choices` has no menu: it is only read, drawn and written.
	 */
	textStyles?: (PluginTextStyle | TextStyle)[];
	/**
	 * Things in a text that are one thing each: the caret steps over them, and a
	 * press opens them. Typing the end of its Markdown makes one. In the text of a
	 * block it is a run whose text is its source, with its `key` as a mark.
	 */
	inline?: PluginPiece[];
	/** Sizes of text, in pixels, that have a name: listed before the others. */
	sizes?(editor: FolioAPI): { size: number; label: string }[];
	/**
	 * How a block is set that says nothing about it itself, where that is not the
	 * editor's own: for what the toolbars show as chosen.
	 */
	blockStyle?(
		block: Block,
		editor: FolioAPI,
	):
		| { align?: "left" | "center" | "right" | "justify"; lineHeight?: number }
		| undefined;
	/**
	 * It shows the headings itself: the editor's own list of them, its button and
	 * its row in the settings are left out. For a button in the place of that one:
	 * `in: { header: { instead: "outline" } }`.
	 */
	outline?: boolean;
	buttons?: PluginButton[];
	/** Opened by a button's `panel`, by `editor.openPanel` or from a slot. */
	panels?: Record<string, PluginPanel>;
	slash?: PluginSlashItem[];
	inputRules?: InputRule[];
	/**
	 * Shortcuts, e.g. `"Mod-Shift-d"`; `Mod` is ⌘ on Apple's devices and Ctrl
	 * elsewhere. They go before the editor's own. With a `label` (message key or
	 * text) the shortcut is listed in the help.
	 */
	keys?: Record<string, KeyCommand | { label: string; run: KeyCommand }>;
	/**
	 * A part of its own in the help, for a plugin with many: those of `keys` that
	 * have a label, then `items`, which its cards and panels take themselves.
	 * Without it the former are listed among the editor's.
	 */
	keyHelp?: {
		/** Message key or literal text. */
		title: string;
		items?: { keys: string | string[]; label: string }[];
	};
	/**
	 * Read what is pasted in a way of its own, before the editor does. Null
	 * leaves it to the next plugin, and at last to the editor. Not asked for
	 * blocks that were copied from an editor.
	 */
	readPasted?(data: PastedData, tools: PasteTools): Pasted | null | undefined;
	/** Blocks about to be pasted. Return them, changed or not. */
	transformPasted?(blocks: Block[], editor: FolioAPI): Block[];
	/**
	 * Blocks about to become HTML: for the preview, a file, `getHTML()` and what
	 * is copied, which may be a part of the document. Say in their text what the
	 * editor only draws, such as a number. The document is not changed. Return as
	 * many, with the same ids, and the same object where nothing is different: a
	 * long preview only makes those anew that are not.
	 */
	forHtml?(blocks: readonly Block[], editor: FolioAPI): readonly Block[];
	/**
	 * What is copied, for other programs: return it, changed or not. `blocks` are
	 * those it was made of. Markdown that was asked for by name stays as it is.
	 */
	transformCopied?(
		copied: CopiedData,
		blocks: readonly Block[],
		editor: FolioAPI,
	): CopiedData;
	/**
	 * Fills the place of the editor until that is there, instead of the words
	 * "Loading the editor…" or the host's `fallback`: in the browser, when it
	 * takes longer than 0.3 s. `label` says the same in words, and is there for
	 * screen readers already. Null leaves it to the next plugin, and at last to
	 * the words. While the editor's own code is fetched there are no plugins.
	 */
	loading?(
		element: HTMLElement,
		context: { label: string },
	): LoadingView | null | undefined;
	/**
	 * What it keeps in `editor.storage`, in parts that a user can tell apart: to
	 * choose what goes into a file, and what is taken out of one. What it does
	 * not list is offered as the rest of its data. See `createTransfer`.
	 */
	data?: RecordPart[];
	/**
	 * What it does for other plugins, found there with `editor.use(name)`. Called
	 * whenever one asks; undefined: not in this editor. The first of `plugins`
	 * that does it is taken.
	 */
	provides?: {
		[Name in keyof Services]?: (editor: FolioAPI) => Services[Name] | undefined;
	};
	/**
	 * Rows at the end of the editor's settings: something to choose, or a way to
	 * the plugin's own.
	 * A host with a page of settings of its own can take them from there.
	 */
	settings?: PluginSettings[];
	/** After every change of the document. */
	onChange?(change: EditorChange, editor: FolioAPI): void;
	/** Once for each editor, before it is first seen. Return how to clean up. */
	// biome-ignore lint/suspicious/noConfusingVoidType: a plugin may have nothing to clean up
	setup?(editor: FolioAPI): (() => void) | undefined | void;
}

/** Only for its types: returns the plugin as it is. */
export const definePlugin = (plugin: FolioPlugin): FolioPlugin => plugin;

const installed = new WeakSet<FolioPlugin>();

/**
 * Teach this page a plugin's block types without an editor, to convert or
 * render documents that have them. Editors do it with their own `plugins`.
 */
export function installPlugin(plugin: FolioPlugin) {
	if (installed.has(plugin)) return;
	installed.add(plugin);
	for (const style of plugin.textStyles ?? []) addTextStyle(style);
	for (const piece of plugin.inline ?? []) addPiece(piece);
	for (const def of plugin.blocks ?? []) registerSchema(schemaOf(def));
	for (const [type, extension] of Object.entries(plugin.extend ?? {}))
		extendSchema(type, extension);
}
