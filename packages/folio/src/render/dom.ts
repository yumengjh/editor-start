/**
 * Helpers for enhancing rendered DOM and building the renderer's root markup.
 * The highlighter is a separate chunk loaded on demand.
 */

import { emojiFontStyle } from "../emojiFont";
import { escapeHtml } from "../model/inline";
import { pageClassOf } from "../model/schema";
import type { Block } from "../model/types";
import { headingWeightOf } from "../model/weight";
import { type Typography, typographyAttributes } from "../typography";
import { type CodeToolLabels, enhanceCode, type Highlighter } from "./code";
import { linkAttributes, safeLinkHref } from "./enhance";
import type { LinkOptions, RenderCodeOptions, RenderTheme } from "./options";

let highlighter: Highlighter | null = null;
let loading: Promise<Highlighter> | null = null;

/** The highlighter, if it has been loaded. */
export function loadedHighlighter(): Highlighter | null {
	return highlighter;
}

/**
 * Download the code highlighter (once). The browser renderer does this by
 * itself when a document has code; on a server, call it before rendering
 * `<FolioView>` to get highlighted code in the server HTML.
 */
export function loadHighlighter(): Promise<Highlighter> {
	loading ??= import("../ui/highlight").then(
		(module) => {
			highlighter = module.highlightCode;
			return highlighter;
		},
		(error: unknown) => {
			loading = null;
			throw error;
		},
	);
	return loading;
}

/** The language of the page there; "" where it does not say. */
export const langOf = (root: ParentNode): string =>
	(root instanceof Element ? root.closest("[lang]") : null)?.getAttribute(
		"lang",
	) ?? "";

/** Buttons speak the page's language, Chinese or English. */
export const isChinese = (root: ParentNode): boolean =>
	/^zh\b/i.test(langOf(root));

function toolLabels(root: ParentNode): CodeToolLabels {
	return isChinese(root)
		? {
				wrap: "自动换行",
				copy: "复制代码",
				fold: "折叠代码",
				unfold: (lines) => `展开 ${lines} 行`,
			}
		: {
				wrap: "Wrap lines",
				copy: "Copy code",
				fold: "Fold code",
				unfold: (lines) => `Show ${lines} lines`,
			};
}

/**
 * Highlight the code and set the link attributes inside rendered HTML.
 * Code that already holds elements was highlighted before (by the server).
 * Returns whether code was left unhighlighted for want of a highlighter.
 */
export function enhanceElement(
	root: ParentNode,
	options: {
		highlight: boolean;
		links?: LinkOptions;
		codeBlock?: RenderCodeOptions;
	},
): boolean {
	const { codeBlock } = options;
	const waiting = enhanceCode(root, {
		highlight: options.highlight ? (highlighter ?? undefined) : null,
		options: codeBlock,
		tools: codeBlock?.tools === false ? undefined : toolLabels(root),
	});
	const links = linkAttributes(options.links);
	for (const a of root.querySelectorAll<HTMLAnchorElement>("a[href]")) {
		const href = a.getAttribute("href");
		if (href !== null) {
			const safe = safeLinkHref(href);
			if (safe !== href) a.setAttribute("href", safe);
		}
		if (links) {
			if (links.target) a.target = links.target;
			else a.removeAttribute("target");
			if (links.rel) a.rel = links.rel;
			else a.removeAttribute("rel");
		}
	}
	return waiting;
}

/* ------------------------------------------------------------------ */
/* Markup of the renderer                                              */
/* ------------------------------------------------------------------ */

/** Class of the renderer's root element. */
export const ROOT_CLASS = "folio-view";
/** Class of the server-rendered stand-in for the sections not rendered. */
export const PLACEHOLDER_CLASS = "fo-view-placeholder";

/** With what the document itself asks for its page. */
export function rootClassName(
	className: string | undefined,
	blocks: readonly Block[],
): string {
	return [ROOT_CLASS, className, pageClassOf(blocks)].filter(Boolean).join(" ");
}

/** Inline styles of the root: a "self" scroller scrolls without any stylesheet. */
export function rootStyle(scroller: "self" | "window" | "element"): string {
	return scroller === "self" ? "height:100%;overflow:auto" : "";
}

/** The renderer's markup around an article's inner HTML (`virtual`: sections). */
export function shellMarkup(
	inner: string,
	blocks: readonly Block[],
	options: {
		theme?: RenderTheme;
		className?: string;
		scroller?: "self" | "window" | "element";
		typography?: Typography;
		font?: string;
		headingWeight?: number;
		emojiFont?: string;
		locale?: string;
		page?: boolean;
		virtual: boolean;
	},
): string {
	const scroller = options.scroller ?? "self";
	const emoji = emojiFontStyle(options.emojiFont);
	const style = [rootStyle(scroller), emoji].filter(Boolean).join(";");
	const typography = Object.entries(typographyAttributes(options.typography))
		.map(([name, value]) => (value ? ` ${name}="${value}"` : ""))
		.join("");
	const weight = headingWeightOf(options.headingWeight);
	return `<div class="${escapeHtml(rootClassName(options.className, blocks))}" data-theme="${escapeHtml(options.theme ?? "auto")}" data-scroller="${escapeHtml(scroller)}"${options.font ? ` data-font="${escapeHtml(options.font)}"` : ""}${weight ? ` data-heading-weight="${weight}"` : ""}${typography}${emoji ? ' data-emoji-font=""' : ""}${options.locale ? ` lang="${escapeHtml(options.locale)}"` : ""}${options.page ? ' data-page=""' : ""} data-folio-ssr=""${
		style ? ` style="${escapeHtml(style)}"` : ""
	}><article class="fo-preview${options.virtual ? " fo-preview-virtual" : ""}">${inner}</article></div>`;
}
