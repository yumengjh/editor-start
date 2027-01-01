import type { ReactNode } from "react";
import type { AnnotateAPI } from "./annotate";
import type { BodyFont, BuiltInFont } from "./bodyFont";
import type { CodeBlockOptions } from "./code/info";
import type { CoverAPI, CoverOptions } from "./cover";
import type { Cut } from "./edit/cut";
import type { DeepPartial, Messages, Translate } from "./i18n";
import type { PageLayout } from "./layout/map";
import type { MeasureOptions } from "./layout/measure";
import type { ImageOptions } from "./model/media";
import type { Block, BlockProps, Run, ViewMode } from "./model/types";
import type { DocumentOutline } from "./outline";
import type { FolioPlugin } from "./plugin";
import type { ReviewAPI, ReviewSettings } from "./review/types";
import type { RoomAPI } from "./room";
import type { Services } from "./services";
import type { SideAPI } from "./side";
import type { Skin } from "./skin";
import type { TextStats } from "./stats";
import type { EditorStorage } from "./storage/storage";
import type { EditorSelection } from "./store/selection";
import type {
	CommitOptions,
	EditorChange,
	EditorStore,
	Settings,
} from "./store/store";
import type { SuggestAPI } from "./suggest";
import type { SyncProvider, SyncSession, SyncStatus } from "./sync/http";
import type { Typography } from "./typography";
import type { ImageCompression } from "./ui/fileData";
import type { DocumentPlace } from "./ui/place";
import type { ShortcutGroup } from "./ui/shortcuts";
import type { VersionChanges } from "./versions/integration/controller";
import type { KVStore } from "./versions/store/kv";
import type { VirtualSwitch } from "./virtualConfig";

export type {
	AnnotateAPI,
	Annotation,
	AnnotationCard,
	AnnotationCardContext,
	EditorRange,
	Picking,
	Place as DocPlace,
} from "./annotate";
export type { CodeBlockOptions } from "./code/info";
export type {
	Cover,
	CoverAPI,
	CoverOptions,
	FloatPlace,
	OpenCover,
} from "./cover";
export type { AtWords, PageWords } from "./layout/follow";
export type {
	Box,
	Corner,
	Covered,
	Fit,
	Found,
	Near,
	PageLayout,
	PlacedBlock,
	PlacedCell,
	Side,
	Where,
} from "./layout/map";
export type { MeasureOptions } from "./layout/measure";
export type {
	PageBlock,
	PageMade,
	PageTool,
	ToolPage,
	ToolSkill,
} from "./model/pageTool";
export type { DocumentOutline } from "./outline";
export type { ReviewChange } from "./review/changes";
export type {
	ReviewAPI,
	ReviewDecision,
	ReviewLook,
	ReviewOptions,
	ReviewRecord,
	ReviewRecords,
	ReviewSet,
	ReviewSettings,
	ReviewState,
} from "./review/types";
export type { RoomAPI, RoomState, TextRoom } from "./room";
export type { OpenSide, SideAPI, SideLook, SidePanel } from "./side";
export type { Skin, SkinDefaults } from "./skin";
export type { SelectionStats, TextStats } from "./stats";
export type {
	SuggestAPI,
	Suggested,
	Suggester,
	SuggestPlace,
} from "./suggest";
export type { Typography, TypographyOptions } from "./typography";
export type { ImageCompression } from "./ui/fileData";
export type { IconName } from "./ui/icons";
export type { DocumentPlace } from "./ui/place";
export type { ShortcutGroup } from "./ui/shortcuts";
export type {
	VersionChanges,
	VersionEvent,
} from "./versions/integration/controller";
export type { KVStore, KVTransaction } from "./versions/store/kv";
export type {
	PreloadTiming,
	VirtualOptions,
	VirtualSwitch,
} from "./virtualConfig";

export type Theme = "light" | "dark" | "auto";

/**
 * An icon for a custom button: an SVG markup string (works everywhere) or,
 * from React, any element.
 */
export type IconSource = string | ReactNode;

/** How a button looks for the time being. */
export interface ButtonState {
	icon?: IconSource;
	/** A message key or literal text, like the button's own. */
	title?: string;
	label?: string;
	/**
	 * What it does goes on: a ring in place of the icon, filled from 0 to 1.
	 * True: it turns, for what nobody knows the length of.
	 */
	progress?: number | true;
}

/** A button you add to the header or a toolbar. */
export interface CustomItem {
	key: string;
	/** Tooltip / accessible name. A message key or literal text. */
	title: string;
	icon?: IconSource;
	/** Optional text shown next to the icon. */
	label?: string;
	onClick?(editor: FolioAPI, event: MouseEvent): void;
	/** Name of a plugin's panel that it opens, and closes when that is open. */
	panel?: string;
	/** Highlighted state, re-evaluated on every editor update. */
	active?(editor: FolioAPI): boolean;
	disabled?(editor: FolioAPI): boolean;
	/**
	 * How it looks now, where that is not always the same: another icon, other
	 * words, how far it is. What is left out is as above; null: all of it.
	 * Asked again on every editor update; call `editor.refresh()` when something
	 * of the plugin's own changed. Whether it can be pressed is up to `disabled`.
	 */
	state?(editor: FolioAPI): ButtonState | null;
	/** False: it is not there now, such as away from the blocks it is for. */
	visible?(editor: FolioAPI): boolean;
}

/** The `key` of a plugin's button, to put it where you want it in a list. */
export type PluginItemName = string & {};

/** Built-in formatting-toolbar items; "|" draws a separator. */
export type ToolbarItemName =
	| "insert"
	| "painter"
	| "clearFormat"
	| "indent"
	| "outdent"
	| "blockType"
	| "fontSize"
	| "fontWeight"
	| "color"
	| "highlight"
	| "align"
	| "lineHeight"
	| "bold"
	| "italic"
	| "underline"
	| "strike"
	| "code"
	| "link"
	| "bulleted"
	| "numbered"
	| "todo"
	| "quote"
	| "callout"
	| "codeBlock"
	| "table"
	| "image"
	| "attachment"
	| "emoji"
	| "divider"
	| "undo"
	| "redo"
	| "|";
export type ToolbarItem = ToolbarItemName | CustomItem | PluginItemName;

/** Built-in header items; "|" draws a separator, "spacer" pushes the rest right. */
export type HeaderItemName =
	| "logo"
	| "title"
	| "mode"
	| "undo"
	| "redo"
	| "toolbar"
	| "outline"
	| "focus"
	| "file"
	| "history"
	| "settings"
	| "help"
	| "theme"
	| "|"
	| "spacer";
export type HeaderItem = HeaderItemName | CustomItem | PluginItemName;

export const DEFAULT_TOOLBAR: ToolbarItem[] = [
	"insert",
	"|",
	"undo",
	"redo",
	"painter",
	"clearFormat",
	"|",
	"blockType",
	"fontSize",
	"fontWeight",
	"|",
	"bold",
	"italic",
	"underline",
	"strike",
	"code",
	"|",
	"color",
	"highlight",
	"|",
	"align",
	"bulleted",
	"numbered",
	"indent",
	"lineHeight",
	"|",
	"todo",
	"link",
	"quote",
	"divider",
	"|",
	"table",
	"image",
	"attachment",
	"emoji",
	"codeBlock",
];

export const DEFAULT_HEADER: HeaderItem[] = [
	"logo",
	"title",
	"spacer",
	"mode",
	"spacer",
	"toolbar",
	"outline",
	"focus",
	"file",
	"history",
	"settings",
	"help",
	"|",
	"theme",
];

/** Built-in items of the toolbar over a selected image; "|" draws a separator. */
export type ImageToolbarItemName =
	/** Crop, turn, mirror. */
	| "edit"
	/** Three sizes and three places, in the toolbar itself. */
	| "layout"
	| "alignLeft"
	| "alignCenter"
	| "alignRight"
	| "alt"
	| "replace"
	| "view"
	| "download"
	| "|";
/** A button you add to the image toolbar; `onClick` also gets the image's block. */
export interface CustomImageItem extends Omit<CustomItem, "onClick" | "panel"> {
	onClick(editor: FolioAPI, event: MouseEvent, block: Block): void;
}
export type ImageToolbarItem = ImageToolbarItemName | CustomImageItem;

/** As many as fit on a phone: a row that has to be scrolled hides the last. */
export const DEFAULT_IMAGE_TOOLBAR: ImageToolbarItem[] = [
	"view",
	"edit",
	"layout",
	"|",
	"alt",
	"replace",
	"download",
];

export type { ImageOptions };

/** Where the caret is; the keyboard toolbar shows other buttons in each. */
export type KeyboardToolbarContext =
	| "text"
	/** Text is selected. */
	| "selection"
	| "list"
	| "table"
	| "code"
	/** Whole blocks are selected, such as an image. */
	| "block"
	/** The Markdown source editor. */
	| "source"
	/** Neither caret nor selection, and no keyboard: `restingToolbar`. */
	| "rest"
	/** Words are offered behind the caret, for which one pressed a button. */
	| "suggestion";
/** Built-in buttons of the keyboard toolbar; "format" opens the style panel. */
export type KeyboardToolbarItemName =
	| "format"
	/** Steps through heading 1, 2, 3 and back to a paragraph. */
	| "heading"
	| "h1"
	| "h2"
	| "h3"
	/** Copies the format; select text and tap again to apply it. */
	| "painter"
	| "bold"
	| "italic"
	| "underline"
	| "strike"
	| "code"
	| "highlight"
	| "link"
	| "clearFormat"
	| "bulleted"
	| "numbered"
	/** Makes a to-do; on a to-do, checks it off. */
	| "todo"
	| "quote"
	| "callout"
	| "codeBlock"
	| "indent"
	| "outdent"
	| "image"
	| "attachment"
	| "divider"
	| "emoji"
	| "undo"
	| "redo"
	| "addRow"
	| "addRowAbove"
	| "addColumn"
	| "addColumnLeft"
	| "deleteRow"
	| "deleteColumn"
	| "deleteTable"
	/** Opens the table's own panel: backgrounds, merging, rows, borders. */
	| "table"
	/** For the lines of code with the caret or the selection. */
	| "lineColor"
	| "wrap"
	| "lineNumbers"
	| "fold"
	| "copyCode"
	| "moveUp"
	| "moveDown"
	| "duplicate"
	| "copy"
	| "cut"
	| "copyMarkdown"
	/** The whole document as Markdown: text alone, no HTML goes along. */
	| "copyAll"
	/** Opens the panel to find something in the document. */
	| "find"
	/** Selects the whole block; its grips then take in the ones around it. */
	| "selectBlock"
	/** Selects every block: the phone's own "Select all" stops at one. */
	| "selectAll"
	/** Opens the kinds of block to turn the current or selected blocks into. */
	| "turnInto"
	| "delete"
	/** What to do with the words that are offered: only in "suggestion". */
	| "takeAll"
	| "takeWord"
	| "takeOther"
	| "takeNone";
export type KeyboardToolbarItem =
	| KeyboardToolbarItemName
	| CustomItem
	| PluginItemName;
export type KeyboardToolbarItems = Record<
	KeyboardToolbarContext,
	KeyboardToolbarItem[]
>;

/**
 * About six buttons fit before scrolling. Style, undo and redo keep their
 * places (4 to 6) while writing; what deletes comes after the scroll.
 */
export const DEFAULT_KEYBOARD_TOOLBAR: KeyboardToolbarItems = {
	text: [
		"heading",
		"todo",
		"bulleted",
		"format",
		"undo",
		"redo",
		"selectBlock",
		"selectAll",
		"image",
		"numbered",
		"bold",
		"quote",
		"indent",
		"outdent",
		"attachment",
		"moveUp",
		"moveDown",
		"duplicate",
		"delete",
		"painter",
		"emoji",
	],
	selection: [
		"bold",
		"highlight",
		"format",
		"copy",
		"cut",
		"selectBlock",
		"bulleted",
		"numbered",
		"selectAll",
		"underline",
		"link",
		"strike",
		"heading",
		"code",
		"italic",
		"clearFormat",
		"painter",
		"undo",
		"redo",
	],
	// Another kind of list first. Levels come right after; Backspace at the
	// start of an item goes back a level too.
	list: [
		"bulleted",
		"numbered",
		"todo",
		"format",
		"undo",
		"redo",
		"indent",
		"outdent",
		"selectBlock",
		"selectAll",
		"bold",
		"heading",
		"moveUp",
		"moveDown",
		"image",
		"duplicate",
		"delete",
		"painter",
		"emoji",
	],
	table: [
		"addRow",
		"addColumn",
		"table",
		"format",
		"undo",
		"redo",
		"selectBlock",
		"bold",
		"selectAll",
		"addRowAbove",
		"addColumnLeft",
		"deleteRow",
		"deleteColumn",
		"moveUp",
		"moveDown",
		"deleteTable",
		"emoji",
	],
	code: [
		"outdent",
		"indent",
		"lineColor",
		"undo",
		"redo",
		"selectBlock",
		"wrap",
		"lineNumbers",
		"copyCode",
		"fold",
		"selectAll",
		"moveUp",
		"moveDown",
		"duplicate",
		"delete",
	],
	// The lists and the format only for blocks with text.
	block: [
		"bulleted",
		"numbered",
		"moveUp",
		"moveDown",
		"copy",
		"delete",
		"bold",
		"italic",
		"underline",
		"strike",
		"highlight",
		"format",
		"turnInto",
		"selectAll",
		"duplicate",
		"cut",
		"undo",
		"redo",
		"copyMarkdown",
	],
	source: [
		"heading",
		"todo",
		"bulleted",
		"format",
		"undo",
		"redo",
		"bold",
		"link",
		"image",
		"numbered",
		"indent",
		"outdent",
		"code",
		"quote",
		"emoji",
	],
	// Only what needs no caret.
	rest: ["todo", "find", "copyAll", "undo", "redo"],
	suggestion: ["takeAll", "takeWord", "takeOther", "takeNone"],
};

/** One tab of the emoji panel. */
export interface EmojiGroup {
	/** A message key or literal text. */
	label: string;
	/** Text to insert, on its own or with search words (the first is the tooltip). */
	emojis: (string | { emoji: string; keywords?: string })[];
}

/** One sticker of a pack: a picture or GIF of the user's. */
export interface StickerItem {
	id: string;
	/** An address, also `data:` or `blob:`; the document gets its own copy of these two. */
	src: string;
	name: string;
}
export interface StickerPack {
	id: string;
	label: string;
	stickers: StickerItem[];
}
/**
 * Gets a PNG, its longest side at most 1600px, and returns the picture in the
 * same proportions with everything but the subject transparent. `null`: there
 * is no subject. Throw when it did not work; the user can try again.
 * `signal` stops when the user goes back meanwhile.
 */
export type StickerCutout = (
	image: Blob,
	context: { signal: AbortSignal },
) => Promise<Blob | null>;

/** Where stickers come from: keeping and arranging the packs is the host's part. */
export interface StickerOptions {
	/** Asked for each time the panel shows them. */
	packs(): Promise<StickerPack[]> | StickerPack[];
	/**
	 * Keep new pictures; without it there is no "add" button. A file's name
	 * without its ending is the name the user gave the sticker.
	 */
	add?(files: File[], packId?: string): Promise<void> | void;
	/**
	 * Keep another name for one of them. With it a plugin, such as an
	 * assistant, can name stickers that have no name that says anything.
	 */
	rename?(id: string, name: string): Promise<void> | void;
	/** Crop, cut out and shrink pictures before `add` gets them. Default true. */
	edit?: boolean;
	/**
	 * Find the subject of a picture, by whatever you have: the system, a model,
	 * a service. Without it there is no button for that. See `StickerCutout`.
	 */
	cutout?: StickerCutout;
	/**
	 * That screen is open. `close` goes back as its own button does: for an app
	 * whose back button does not reach the page. It says whether the screen
	 * closed: the user may stay, to keep changes.
	 */
	onOpen?(close: () => Promise<boolean>): void;
	/** It closed, however that happened. */
	onClose?(): void;
	/**
	 * Open your own screen to arrange them; without it there is no button.
	 * The panel asks for the packs again when the promise resolves.
	 */
	manage?(): Promise<void> | void;
}

export const ALL_MODES: ViewMode[] = ["wysiwyg", "split", "source", "preview"];

/** `versions` in detail. */
export interface VersionsOptions {
	/** Automatic versions and safe points. Default true. */
	auto?: boolean;
	/**
	 * Where versions are kept, instead of a database of the browser's for each
	 * `storageKey`. One store can hold the versions of all documents; blocks
	 * that are the same are stored once. Pass the same object on every render.
	 * `@yumg/yueditor/versions` has a store in memory, and
	 * `StoredVersionStore` to list and remove versions without an editor. Not
	 * used when `sync` keeps the versions on a server.
	 */
	store?: KVStore;
	/**
	 * Which document of the `store` this is. Default: `storageKey`. What the
	 * user has written in a proposed change is kept under it as well.
	 */
	docId?: string;
	/**
	 * Tells of versions of this document that something else put into the
	 * `store` or took out of it, such as a sync: an open history shows it. Pass
	 * the same function on every render. Returns what ends it.
	 */
	changes?: VersionChanges;
	/**
	 * The history opened, over the whole editor. `close` is for the back button
	 * of a phone, for example: a menu that is open in it, or the choice of
	 * several versions, closes first. Returns whether the history closed.
	 */
	onOpen?(close: () => boolean): void;
	/** The history closed, in any way. */
	onClose?(): void;
}

/** A finger that is still down, in CSS pixels of the window. */
export interface PanelFinger {
	/** `pointerId` of its events. */
	id: number;
	x: number;
	y: number;
}

/** What a page does itself with the popovers of the keyboard toolbar. */
export interface KeyboardPanelHooks {
	/**
	 * A press on the button of a panel, while none is open: the page still looks
	 * as it will behind the panel. `name` is the panel's `data-panel`.
	 */
	press?(name: string): void;
	/**
	 * It opens, already in its place. `finger` opened it by holding its button
	 * and may go on to something in it. What this returns runs as it closes.
	 */
	open?(panel: HTMLElement, finger?: PanelFinger): undefined | (() => void);
}

export interface FolioOptions {
	/* ------------------------------- content ------------------------------- */
	/** Initial Markdown. */
	defaultValue?: string;
	/**
	 * Controlled Markdown. When it changes and differs from the editor's
	 * content the document is updated (undo history is kept).
	 */
	value?: string;
	/** Initial document as blocks (wins over `defaultValue`). */
	defaultBlocks?: Block[];
	/**
	 * Called after every document change. `change` has the new `revision`,
	 * its `origin` and, when cheap to know, the changed `blockIds`; it does
	 * not carry the Markdown: call `editor.getMarkdown()` when you need it
	 * (it serializes on demand, so avoid it on every keystroke of a huge
	 * document).
	 */
	onChange?(change: EditorChange, editor: FolioAPI): void;
	/**
	 * How much a docked panel (`openSide()`) takes at the right, in px; 0 when
	 * there is none. For what the page itself has over that side.
	 */
	onSide?(width: number): void;
	/**
	 * A plugin takes over the page for a while (`openCover()`), such as to draw
	 * on it: for the back button of a phone.
	 */
	cover?: CoverOptions;
	/** Called once the editor is mounted. */
	onReady?(editor: FolioAPI): void;

	/* -------------------------------- modes -------------------------------- */
	/** Controlled view mode. */
	mode?: ViewMode;
	defaultMode?: ViewMode;
	/** Modes offered by the mode switch (default: all four). */
	modes?: ViewMode[];
	onModeChange?(mode: ViewMode): void;

	/* ----------------------------- appearance ------------------------------ */
	/** Controlled theme; "auto" follows the OS. */
	theme?: Theme;
	defaultTheme?: Theme;
	onThemeChange?(theme: Theme): void;
	/**
	 * A whole look from outside, such as `floatGlass` of `@yumg/float-glass`:
	 * the name its stylesheet is scoped to, its icons, and the options it
	 * counts on. It can change while the editor is open. Light and dark stay
	 * with `theme`.
	 */
	skin?: Skin;
	/** Initial display settings (width, font, outline, focus mode…). */
	settings?: Partial<Settings>;
	/** Extra class on the root element. */
	className?: string;
	/**
	 * "page" (default): a document workspace that fills its container's
	 * height, with page margins. "compact": an input-like box for comments,
	 * replies and short forms: bordered, small margins, and its height
	 * follows the content between `--fo-min-height` (default 6rem) and
	 * `--fo-max-height` (default none), set on the root or a parent.
	 * Compact editors default their virtualization switches to `false`.
	 */
	layout?: "page" | "compact";
	/**
	 * The line between the top bars (header, format toolbar) and the text.
	 * `false` hides it, so a compact comment box reads as one box.
	 * Default `true`.
	 */
	toolbarDivider?: boolean;

	/* -------------------------------- text --------------------------------- */
	/** "zh", "en" (default) or a locale added with `registerLocale`. */
	locale?: string;
	/** Override any built-in text, e.g. `{ blocks: { h1: "Title" } }`. */
	messages?: DeepPartial<Messages>;
	/** Plug in your own i18n; return undefined to keep the built-in text. */
	translate?(
		key: string,
		vars?: Record<string, string | number>,
	): string | undefined;
	/**
	 * Hint shown in an empty paragraph, such as "写下你的评论…". `false` turns
	 * off the hints of every block (headings, lists and quotes too); left out,
	 * each block shows its built-in hint (change those with `messages.placeholder`).
	 */
	placeholder?: string | false;

	/* -------------------------------- chrome ------------------------------- */
	/** Top bar: true (default items), false, or your own item list. */
	header?: boolean | HeaderItem[];
	/** Formatting toolbar: true (default items), false, or your own item list. */
	toolbar?: boolean | ToolbarItem[];
	/**
	 * Where the formatting toolbar is: over the text or under it. Default "top";
	 * a skin may have its own default.
	 */
	toolbarPlacement?: "top" | "bottom";
	/**
	 * Toolbar above the phone keyboard. "auto" (default) shows it on devices
	 * whose main pointer is a finger, where it replaces the floating toolbar
	 * and, on narrow screens, the formatting toolbar. `true` always shows it,
	 * `false` never. Pass lists to change the buttons of some contexts.
	 */
	keyboardToolbar?: boolean | "auto" | Partial<KeyboardToolbarItems>;
	/**
	 * Where that toolbar's panels (insert, text style, emoji, turn into) open.
	 * "keyboard" (default): in the place of the keyboard. "popover": above the
	 * toolbar, out of their button, while the keyboard stays. With too little
	 * room above the toolbar, as on a phone held sideways, a popover takes the
	 * keyboard's place too.
	 */
	keyboardPanels?: "keyboard" | "popover";
	/**
	 * For what CSS cannot do with those popovers, such as choosing in them with
	 * the finger that opened them. Not called for panels in the keyboard's place.
	 */
	onKeyboardPanel?: KeyboardPanelHooks;
	/**
	 * Pulling that toolbar down with a finger puts the keyboard away, like its
	 * last button. Default true.
	 */
	keyboardPullDown?: boolean;
	/**
	 * While the keyboard is away, a short toolbar stays at the bottom of the
	 * editor with what needs no caret: insert, a to-do, a picture, undo and
	 * what plugins put there. Where the keyboard toolbar takes the place of the
	 * formatting toolbar, that is on phones; not in a `compact` editor. Its
	 * buttons are `keyboardToolbar.rest`. Default true.
	 */
	restingToolbar?: boolean;
	/**
	 * Zooming the page by touch inside the editor. "pinch" (default): only
	 * with two fingers; tapping buttons quickly or opening a field never
	 * zooms. `false`: not at all, for apps. `true`: whatever the browser does.
	 * Without `true`, `maximum-scale=1` is added to the page's viewport on
	 * iPhones and iPads while the editor is there: code may be under 16px.
	 */
	touchZoom?: boolean | "pinch";
	/**
	 * Mixed Chinese and Latin text. Default true: a small gap where Chinese
	 * meets Latin letters or digits. It changes how text looks, never the text.
	 * Pass `{ autospace, punctuation }` to choose; `false` leaves it all to the
	 * browser. Browsers that know no such spacing show the text as before.
	 */
	typography?: Typography;
	/**
	 * A font for emoji, by its CSS name, so that they look the same on every
	 * device: Android's come with `@yumg/yueditor-emoji` as "Folio Emoji".
	 * Default: the device's own emoji. The text's fonts stay as they are.
	 */
	emojiFont?: string;
	/**
	 * The fonts for the text in the display settings: built-in ones by name,
	 * and your own. Default: all of `BUILT_IN_FONTS`. The one in use is
	 * `settings.font`; set it with `setSettings({ font })` when a document
	 * has its own.
	 */
	fonts?: readonly (BuiltInFont | BodyFont)[];
	/**
	 * Called the first time a font other than "sans" is used, to bring its
	 * files: `() => import("@yumg/yuedoc-fonts/style.css")`. The text is there
	 * at once in what the device has, and changes when they are.
	 */
	loadFont?(id: string): unknown;
	/**
	 * Code blocks that do not say themselves whether long lines wrap and lines
	 * are numbered. Default: neither; long lines scroll, as on GitHub. Each
	 * block has buttons for both, kept in its Markdown.
	 */
	codeBlock?: CodeBlockOptions;
	/** Word count / status line at the bottom. Default true. */
	statusbar?: boolean;
	/** Logo in the header: SVG markup / element, or false. */
	logo?: IconSource | false;

	/* ------------------------------- behaviour ----------------------------- */
	readOnly?: boolean;
	/**
	 * Render nearby blocks only. `true` always enables it and `false` disables it.
	 * `"auto"` and `{ after, preload, preloadAfter, overscan }` enable it above
	 * `after` blocks (default 300). Defaults to `"idle"` preloading above 200
	 * blocks and overscan of 1 viewport before and 2 after. `"hover"` loads on
	 * render, as the block view has no dedicated preload button.
	 */
	virtualize?: VirtualSwitch;
	/**
	 * Source and split modes: edit the Markdown in an editor that renders only
	 * the lines near the viewport (CodeMirror, downloaded with source mode)
	 * instead of a plain textarea. `true` always enables it and `false` uses
	 * the textarea. `"auto"` and `{ after, preload, preloadAfter }` enable it
	 * above `after` blocks (default 1,000). Defaults to `"hover"` preloading.
	 * Idle preloading defaults to `after`. CodeMirror controls its own overscan.
	 * The editor is chosen when source or split mode opens.
	 */
	virtualSource?: VirtualSwitch;
	/**
	 * Preview mode: render nearby sections only. `true` always enables it and
	 * `false` renders the full document. `"auto"` and
	 * `{ after, preload, preloadAfter, overscan }` enable it above `after`
	 * blocks (default 300). Defaults to `"idle"` preloading above `after` and
	 * overscan of 1 viewport before and 2 after.
	 */
	virtualPreview?: VirtualSwitch;
	/** "/" block menu; pass item ids to offer only those blocks. Default true. */
	slashMenu?: boolean | string[];
	/** Floating toolbar on text selection. Default true. */
	inlineToolbar?: boolean;
	/** Drag handle and "+" button beside blocks. Default true. */
	blockHandles?: boolean;
	/** "# ", "- ", "> ", "```"… turn into blocks while typing. Default true. */
	markdownShortcuts?: boolean;
	/** Editor-wide shortcuts (Ctrl+S, Ctrl+/, Ctrl+Shift+1–4). Default true. */
	shortcuts?: boolean;
	/** Accept dropped .md files as a document import. Default true. */
	dropImport?: boolean;

	/* ----------------------------- integration ----------------------------- */
	/**
	 * Autosave the document in IndexedDB and keep display settings in localStorage.
	 * Leave out to manage persistence yourself with `onChange`.
	 */
	storageKey?: string;
	/**
	 * Where the document, its versions and all that plugins keep go to; default:
	 * this browser. Make one with `createEditorStorage` of
	 * `@yumg/yueditor/storage`, for all editors of the page. Read at mount.
	 */
	storage?: EditorStorage;
	/**
	 * Version history (header button, Ctrl/⌘+Alt/⌥+Shift+H, `saveVersion()`…).
	 * Versions are saved automatically after a pause in editing, every 30
	 * minutes of editing, when the page is hidden, and before the document is
	 * replaced as a whole or in bulk; you can also save, name, compare and
	 * restore them. Kept in IndexedDB under `storageKey`, otherwise in memory
	 * until the page closes. Default true; `{ auto: false }` keeps only the
	 * versions you save yourself, and `{ store, docId }` keeps them in a
	 * database of yours.
	 */
	versions?: boolean | VersionsOptions;
	/** For changes shown with `editor.review`, and a version brought back one change at a time. */
	review?: ReviewSettings;
	/**
	 * Sync the document with a server, e.g.
	 * `sync: createHttpSync({ url: "/api/yueditor", docId: "post-42" })`.
	 * Edits are pushed about a second after typing stops and changes from
	 * elsewhere are pulled on focus and every 30 seconds; conflicts keep both
	 * versions by default. With `storageKey` the last synced state is kept in
	 * IndexedDB, so edits made offline survive a reload. Read at mount: pass a
	 * new provider object to reconnect.
	 */
	sync?: SyncProvider;
	/** Called when the sync status changes (see `sync`). */
	onSyncStatus?(status: SyncStatus, editor: FolioAPI): void;
	/**
	 * Ctrl/⌘+S. Defaults to saving to `storageKey` when set. Read the
	 * document with `editor.getMarkdown()` or `editor.getBlocks()`.
	 */
	onSave?(editor: FolioAPI): void;
	/**
	 * Store a pasted / dropped / picked image and return its address. The
	 * image shows at once with its progress; a rejected promise offers a
	 * retry. Default: a data URL inside the document. Users can also give the
	 * address of an image they host themselves.
	 */
	uploadImage?(file: File): Promise<string>;
	/**
	 * Shrink large images first. Default: on for data URLs, off with
	 * `uploadImage`; set it to use it with both (`true`, or the limits) or
	 * with neither (`false`).
	 */
	compressImages?: boolean | ImageCompression;
	/** Toolbar over a selected image: true (default items), false, or your own list. */
	imageToolbar?: boolean | ImageToolbarItem[];
	/** Saving images, and a back button for what shows them large. */
	images?: ImageOptions;
	/**
	 * Attachments: files other than images, pasted, dropped or picked.
	 * `maxSize` is in bytes (default 10 MB without `uploadFile`, otherwise no
	 * limit). Default true.
	 */
	attachments?: boolean | { maxSize?: number };
	/** Store an attached file and return its address. Default: a data URL. */
	uploadFile?(file: File): Promise<string>;
	/** Emoji panel (toolbar and "/" menu): true, false, or your own groups. Default true. */
	emojis?: boolean | EmojiGroup[];
	/** The user's stickers, a second part of the emoji panel. Default: none. */
	stickers?: StickerOptions;
	/**
	 * What features of their own add: block types and changes to them, buttons,
	 * panels, "/" items, shortcuts, input rules, texts. Create the objects once,
	 * outside of rendering; the list may change while the editor is open.
	 */
	plugins?: readonly FolioPlugin[];
	/** Confirmation for destructive file actions. Default: window.confirm. */
	confirm?(message: string): boolean | Promise<boolean>;
}

/** A saved version of the document (see the `versions` option). */
export interface FolioVersion {
	id: string;
	/** When it was saved, in milliseconds since the epoch. */
	createdAt: number;
	/** "manual": saved by the user or `saveVersion()`; "auto": saved automatically. */
	kind: "manual" | "auto";
	name?: string;
	/** A description of the version. */
	note?: string;
	/** Pinned versions (like named and manual ones) are never pruned. */
	pinned: boolean;
	/** Why an automatic version was saved. */
	trigger?:
		| "idle"
		| "interval"
		| "before-import"
		| "before-restore"
		| "before-bulk"
		| "session-end";
	blocks: number;
	characters: number;
}

/** What `updateBlocks` changes; what is left out stays. */
export interface BlockChange {
	/** Another type. The text stays where the new type has text. */
	type?: string;
	/** Merged into the props; `undefined` takes one away. */
	props?: BlockProps;
	/** The text. */
	content?: Run[];
}

export interface OpenPanelOptions {
	/**
	 * What it opens next to. On a phone, while the keyboard toolbar is there, it
	 * opens with the toolbar instead. Default: the first block it is about. As a
	 * function for a panel that `follows` something which may be drawn anew.
	 */
	anchor?: Element | (() => Element | null | undefined);
	/** The blocks it is about. Default: those at the caret or selected, always. */
	blockIds?: string[];
	/** Handed to the panel as it is. */
	data?: unknown;
}

export interface EditorMenuItem {
	/** A message key or literal text. */
	label: string;
	icon?: IconSource;
	danger?: boolean;
	disabled?: boolean;
	/** The menu is closed by then, and the caret where it was. */
	run(): void;
}

/** A menu that the editor draws and places like its own. */
export interface OpenMenuOptions {
	/** The button that it opens from, and that closes it again. */
	anchor: Element;
	/** For screen readers: a message key or literal text. */
	label: string;
	items: readonly EditorMenuItem[];
	/** However it closes; before the `run` of what was chosen. */
	onClose?(): void;
}

/** Imperative handle of an editor instance. */
export interface CopyOptions {
	/**
	 * - `"rich"` (default): as it looks. An editor takes the same blocks, others
	 *   the formatting, and those without any the text alone;
	 * - `"markdown"`: Markdown source, as text;
	 * - `"text"`: the text alone, without Markdown signs.
	 */
	format?: "rich" | "markdown" | "text";
	/** Default: the whole document. */
	ids?: readonly string[];
}

export interface FolioAPI
	extends AnnotateAPI,
		CoverAPI,
		RoomAPI,
		SideAPI,
		SuggestAPI {
	readonly store: EditorStore;
	/** The editor's root element (null before mount / after destroy). */
	readonly root: HTMLElement | null;
	/**
	 * For what lies over the whole page, such as a drawer: an element outside of
	 * the editor with its theme, its look and its fonts. Put yours in it, and take
	 * it away again; menus are in it too, with a `z-index` of 50 and more.
	 */
	readonly layer: HTMLElement;
	/** The sync session when the `sync` option is set: status, `pull()`, `flush()`. */
	readonly sync: SyncSession | null;
	/** Changes someone proposes, shown in the text to accept or reject. */
	readonly review: ReviewAPI;
	/** Where a plugin keeps what is to last. */
	readonly storage: EditorStorage;
	/** The option: which document it is, for what belongs to that one. */
	readonly storageKey: string | undefined;
	/**
	 * What another plugin does, such as `use("assistant")`; undefined where none
	 * does. Ask when it is needed, not once at the start.
	 */
	use<Name extends keyof Services>(name: Name): Services[Name] | undefined;
	readonly t: Translate;
	/** The `locale` option, to write dates and numbers by. */
	readonly locale: string;

	/** The document as Markdown, generated on demand and cached until the next change. */
	getMarkdown(): string;
	/** Replace the document. `history: false` also clears undo. */
	setMarkdown(markdown: string, options?: { history?: boolean }): void;
	getBlocks(): Block[];
	setBlocks(blocks: Block[], options?: { history?: boolean }): void;
	getHTML(): string;
	/**
	 * Whether a pasted or picked file is still being stored. Its block has no
	 * address until then, so check this before publishing the document.
	 */
	isUploading(): boolean;
	/** Document title (first heading or first line). */
	getTitle(): string;

	getMode(): ViewMode;
	setMode(mode: ViewMode): void;
	getTheme(): Theme;
	setTheme(theme: Theme): void;
	getSettings(): Settings;
	setSettings(patch: Partial<Settings>): void;

	focus(position?: "start" | "end"): void;
	undo(): void;
	redo(): void;
	getBlock(id: string): Block | undefined;
	/** Whether it lies over the text: it is not between the blocks before and after it. */
	floats(block: Block): boolean;
	/** The selected blocks, or the one with the caret, or that had it last. */
	getTargets(): Block[];
	/**
	 * Change blocks in one undo step. With a function, what it returns for each
	 * (null: nothing). The caret and the keyboard stay as they are.
	 */
	updateBlocks(
		ids: readonly string[],
		change: BlockChange | ((block: Block) => BlockChange | null),
		options?: CommitOptions,
	): void;
	/**
	 * Bring a block into view, and out of hiding: to the middle, or the top. In the
	 * source and the preview to the top in either case. A heading that is brought
	 * to the top is the `current` one of `subscribeOutline` until somebody scrolls,
	 * also where the page ends before it gets there.
	 */
	scrollToBlock(id: string, align?: "center" | "start"): void;
	/**
	 * Where one is reading, in any of the views: the block at the top and how much
	 * of it is above. Null at the very beginning. It can be kept: on a screen of
	 * another width it is the same place in the text.
	 */
	getPlace(): DocumentPlace | null;
	/**
	 * Go there without touching the caret, so no keyboard comes up. In a plugin's
	 * `setup` it is where the document opens: nothing of the beginning is seen.
	 * For some seconds it stays there while pictures load, until somebody scrolls.
	 * False: the block is not there any more.
	 */
	goToPlace(place: DocumentPlace): boolean;
	/**
	 * For an outline of your own: the headings and which one is in view, now and
	 * whenever that changes, in every view; returns an unsubscribe function. Go to
	 * one with `scrollToBlock(id, "start")`.
	 */
	subscribeOutline(listener: (outline: DocumentOutline) => void): () => void;
	/** Words, characters and minutes to read, of all of it and of what is selected. */
	getStats(): TextStats;
	/**
	 * For a counter of your own: the counts now and whenever they change, also
	 * by selecting; returns an unsubscribe function.
	 */
	subscribeStats(listener: (stats: TextStats) => void): () => void;
	isReadOnly(): boolean;
	/**
	 * Open the piece of a plugin beside the caret, by its `key`. Where there is
	 * none, the selected text becomes one, or a new one goes to the caret. False
	 * when nobody writes in a text.
	 */
	openPiece(key: string): boolean;
	/** Open a panel of a plugin, by its name; from its own `anchor`, close it. */
	openPanel(name: string, options?: OpenPanelOptions): void;
	/** Close whichever panel of a plugin is open. */
	closePanel(): void;
	/**
	 * Open a menu at a button. It stays on the screen and looks like the menus of
	 * the editor, whatever the skin; there is one at a time. Returns what closes
	 * it. From the button of the one that is open it only closes that.
	 */
	openMenu(options: OpenMenuOptions): () => void;
	/**
	 * Leave blocks out of the editor's view, such as what is folded. They stay in
	 * the document, its Markdown and the preview, and the caret steps over them.
	 * Each `owner` (a plugin's name) has its own list; a new one replaces it.
	 */
	setHidden(owner: string, ids: Iterable<string>): void;
	/** Not shown now. The block with the caret always is. */
	isHidden(id: string): boolean;
	/** Have slots and buttons look again, after a change outside the document. */
	refresh(): void;
	/** Insert a block after the current one (or at the end); returns its id. */
	insertBlock(type: string, props?: BlockProps): string;
	/** Convert the current / selected blocks; toggles back to text. */
	setBlockType(type: string, props?: BlockProps): void;
	/** Toggle an inline mark on the selected text, or all text of the selected blocks. */
	toggleMark(mark: "bold" | "italic" | "underline" | "strike" | "code"): void;
	/**
	 * The editor-managed selection: a text range across blocks or a block
	 * range. Null while the browser's own selection (inside one block, or a
	 * caret) is in use.
	 */
	getSelection(): EditorSelection | null;
	/**
	 * Select text across blocks (each end is a block id and a text offset),
	 * or a range of blocks; null clears it. A text range inside one block
	 * becomes the browser's selection in that block.
	 */
	setSelection(selection: EditorSelection | null): void;

	/**
	 * Copy the document, or those of its blocks in `ids`; also on a plain http
	 * page. Call it while a press is handled. Resolves to false when the browser
	 * does not allow it.
	 */
	copy(options?: CopyOptions): Promise<boolean>;
	/** Download the document as .md or .html. */
	download(format: "md" | "html"): void;
	/** The same file, for the host to share or save in its own way. */
	getFile(format: "md" | "html"): File;
	/** Start an empty document, once the user agreed: undo ends there. */
	newDocument(): Promise<void>;
	/**
	 * Keep a picture the way the host asked (`uploadImage`), or inside the
	 * document; resolves to the `src` for an image block.
	 */
	storeImage(file: File): Promise<string>;
	/**
	 * Where words and blocks are, what is beside them, and where there is room for
	 * something: for whoever puts things over the text without a person who points.
	 * It lays the blocks out unseen, so it does not matter whether they are on the
	 * screen, or in the document yet (`blocks`), nor which mode is shown; with
	 * `width`, as a phone shows them. Give `around` in a long document.
	 */
	measure(options?: MeasureOptions): Promise<PageLayout>;
	/** The addresses of the pictures in a block of any type. */
	getPictures(block: Block): string[];
	/**
	 * Another address for a picture, in every block that has it. Not a step of
	 * its own: undo and redo have it as well.
	 */
	replacePicture(from: string, to: string): void;
	/** Open the file picker to import Markdown. */
	openImport(): void;
	openHelp(): void;
	/** What the help lists, for a list of your own. */
	getShortcuts(): ShortcutGroup[];
	/**
	 * Open the find panel, as Ctrl/⌘F does: for a button of your own, on phones
	 * above all. Shown in the "wysiwyg" and "split" modes.
	 */
	openFind(): void;
	/**
	 * Select the whole document as blocks, as pressing Ctrl/⌘A twice does: for a
	 * button of your own. Only in the "wysiwyg" and "split" modes, and not when
	 * read-only.
	 */
	selectAll(): void;

	/**
	 * Save the document as a version, named or not. Rejects when version
	 * history is turned off.
	 */
	saveVersion(name?: string): Promise<FolioVersion>;
	/** Whether version history is on; without it these reject. */
	readonly hasVersions: boolean;
	/** All versions of the document, newest first. */
	listVersions(): Promise<FolioVersion[]>;
	/** What the document was in a version; undefined when there is none with this id. */
	getVersion(id: string): Promise<Block[] | undefined>;
	/** The user's stickers, as the option `stickers` has them; undefined without it. */
	readonly stickers: StickerOptions | undefined;
	/**
	 * Cut, turn or mirror a picture without showing anything: a new file, and
	 * the document is as it was. Rejects with an error whose `reason` is
	 * "fixed" for a GIF or SVG, "unreadable" where the picture cannot be
	 * fetched, or "cut" with what is wrong about `cut` in `message`.
	 */
	cropImage(src: string, cut: Cut): Promise<File>;
	/** Open the version history panel. */
	openHistory(): void;
	/**
	 * Restore the document to a version as one undo step. The current
	 * document is saved as a version first (unless automatic versions are
	 * off). Resolves false when the document already matches the version.
	 */
	restoreVersion(id: string): Promise<boolean>;
	/**
	 * Name, describe or pin a version (empty text clears the name or note).
	 * Named and pinned versions are kept however old. Resolves undefined when
	 * there is no such version.
	 */
	updateVersion(
		id: string,
		patch: { name?: string; note?: string; pinned?: boolean },
	): Promise<FolioVersion | undefined>;
	/** Delete a version, automatic or manual. */
	deleteVersion(id: string): Promise<void>;
	/** A version as Markdown. */
	exportVersion(id: string): Promise<string>;

	/**
	 * Listen to document changes (same payload as `onChange`); returns an
	 * unsubscribe function.
	 */
	subscribe(listener: (change: EditorChange) => void): () => void;
}
