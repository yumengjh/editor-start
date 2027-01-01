import type { CodeBlockOptions } from "../code/info";
import type { ParagraphIndent } from "../markdown";
import type { ImageOptions } from "../model/media";
import type { Block } from "../model/types";
import type { Typography } from "../typography";
import type { VirtualSwitch } from "../virtualConfig";

export type RenderTheme = "light" | "dark" | "auto";

/** Attributes given to links with an href. `false` preserves target and rel. */
export type LinkOptions = { target?: string; rel?: string } | false;

export interface RenderCodeOptions extends CodeBlockOptions {
	/** The wrap and copy buttons on code blocks. Default true. */
	tools?: boolean;
}

/** The document: Markdown or blocks, one of the two. */
export type RenderContent =
	| { markdown: string; blocks?: undefined }
	| { blocks: readonly Block[]; markdown?: undefined };

export interface RenderSettings {
	/** Default "auto": follows the OS. */
	theme?: RenderTheme;
	/**
	 * What blocks write their own words and dates in, "zh" or "en", as the
	 * editor's `locale`; also the `lang` of the root. Default: the `lang` around
	 * it, on a server "en".
	 */
	locale?: string;
	/**
	 * As wide as the editor's page, with its room around the text: for a page
	 * that is only the document. Default false: as wide as what it is in.
	 */
	page?: boolean;
	/** Extra class names on the renderer's root element (`.folio-view`). */
	className?: string;
	/**
	 * Highlight code blocks. Default true. The highlighter is downloaded only
	 * when the document has a code block.
	 */
	highlight?: boolean;
	/**
	 * Code blocks: whether long lines wrap and lines are numbered where the
	 * document does not say (as the editor's `codeBlock`), and the buttons.
	 */
	codeBlock?: RenderCodeOptions;
	/**
	 * Render only the sections near the viewport. Default "auto": above
	 * `VIRTUAL_PREVIEW_DEFAULTS.after` (300) blocks. `preload: "idle"`
	 * downloads the sectioned renderer in idle time once the document is
	 * longer than `preloadAfter`; there is no mode button to hover here, so
	 * `preload: "hover"` behaves like `false` (download when needed).
	 * `overscan` is in viewport heights.
	 */
	virtualize?: VirtualSwitch;
	/**
	 * Images open large over the page when they are pressed, with zoom and the
	 * document's other images beside them. Default true; `false` leaves presses
	 * to the page, as does a listener that calls `preventDefault`. An object as
	 * the editor's `images`: how to save one, and a back button. The code is
	 * downloaded with the first one.
	 */
	images?: boolean | ImageOptions;
	/** Default `{ target: "_blank", rel: "noreferrer noopener" }`, as the editor's preview. */
	links?: LinkOptions;
	/**
	 * Mixed Chinese and Latin text, as the editor's `typography`. Default true:
	 * a small gap where they meet. `false`: as the browser does it.
	 */
	typography?: Typography;
	/**
	 * An indented paragraph moves in its first line ("first", default) or all
	 * of its lines ("all"), as the editor's setting `paragraphIndent`.
	 */
	paragraphIndent?: ParagraphIndent;
	/**
	 * The font of the text, as the editor's `settings.font`: one of
	 * `BUILT_IN_FONTS`. For another, set `font-family` on `className`.
	 */
	font?: string;
	/** How heavy headings are, as the editor's `settings.headingWeight`: 300, 400, 500 or 700 (default). */
	headingWeight?: number;
	/** A font for emoji, by its CSS name, as the editor's `emojiFont`. Default: the device's own. */
	emojiFont?: string;
	/**
	 * What scrolls. Default "self": the renderer's root is the scroll
	 * container (give its parent a height). "window": the page scrolls (an
	 * article page). An element: that ancestor scrolls.
	 */
	scroller?: HTMLElement | "self" | "window";
	/** Called once the first content is on screen. */
	onReady?(view: RenderHandle): void;
}

export type RenderOptions = RenderContent & RenderSettings;

/** Partial options for `update`: giving `markdown` or `blocks` replaces the content. */
export type RenderUpdate = Partial<RenderSettings> & {
	markdown?: string;
	blocks?: readonly Block[];
};

/** One heading of the document. */
export interface RenderOutlineItem {
	/** The heading block's id (positional, `m<index>`, for Markdown input). */
	id: string;
	level: number;
	text: string;
}

export interface RenderHandle {
	/** Change options; only those given change. */
	update(options: RenderUpdate): void;
	/** Scroll a heading (outline index or block id) to the top; false when there is none. */
	scrollToHeading(idOrIndex: string | number): boolean;
	getOutline(): RenderOutlineItem[];
	/** Remove the rendering and stop listening. */
	destroy(): void;
}
