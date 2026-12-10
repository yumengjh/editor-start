/**
 * Helpers shared by the browser renderer and its server markup: code
 * highlighting and link attributes, on strings (server, no DOM) or on
 * elements (browser), and the renderer's root markup. The highlighter is a
 * separate chunk loaded on demand.
 */
import { escapeHtml } from "../model/inline";
import type { LinkOptions, RenderTheme } from "./options";

export type Highlighter = (code: string, lang: string) => string;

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

export const DEFAULT_LINKS = {
	target: "_blank",
	rel: "noreferrer noopener",
} as const;

function linkAttributes(links: LinkOptions | undefined) {
	if (links === false) return null;
	return {
		target: links?.target ?? DEFAULT_LINKS.target,
		rel: links?.rel ?? DEFAULT_LINKS.rel,
	};
}

/** Language of a code element, from its `language-*` class. */
const LANGUAGE = /language-([\w+#-]+)/;

/* ------------------------------------------------------------------ */
/* Strings                                                             */
/* ------------------------------------------------------------------ */

const ENTITIES: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	nbsp: " ",
};

function decodeEntities(html: string): string {
	return html.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (match, name: string) => {
		if (name[0] === "#") {
			const code =
				name[1] === "x" || name[1] === "X"
					? Number.parseInt(name.slice(2), 16)
					: Number.parseInt(name.slice(1), 10);
			return Number.isFinite(code) ? String.fromCodePoint(code) : match;
		}
		return ENTITIES[name.toLowerCase()] ?? match;
	});
}

const CODE_BLOCK = /<pre><code((?:\s[^>]*)?)>([^<]*)<\/code><\/pre>/g;
const LINK = /<a(\s[^>]*?)?>/g;

/** Highlight code blocks and set link attributes in serialized HTML. */
export function enhanceHtml(
	html: string,
	options: { highlight: Highlighter | null; links?: LinkOptions },
): string {
	let out = html;
	const highlight = options.highlight;
	if (highlight && out.includes("<pre><code")) {
		out = out.replace(CODE_BLOCK, (_match, attrs: string, text: string) => {
			const lang = attrs.match(LANGUAGE)?.[1] ?? "";
			return `<pre><code${attrs}>${highlight(decodeEntities(text), lang)}</code></pre>`;
		});
	}
	const links = linkAttributes(options.links);
	if (links && out.includes("<a")) {
		out = out.replace(LINK, (match, attrs: string | undefined) => {
			const rest = (attrs ?? "")
				.replace(/\s(?:target|rel)="[^"]*"/g, "")
				.trimEnd();
			if (!/\shref=/.test(rest)) return match;
			let tag = `<a${rest}`;
			if (links.target) tag += ` target="${escapeHtml(links.target)}"`;
			if (links.rel) tag += ` rel="${escapeHtml(links.rel)}"`;
			return `${tag}>`;
		});
	}
	return out;
}

/* ------------------------------------------------------------------ */
/* Elements                                                            */
/* ------------------------------------------------------------------ */

/**
 * Highlight the code and set the link attributes inside rendered HTML.
 * Code that already holds elements was highlighted before (by the server).
 * Returns whether code was left unhighlighted for want of a highlighter.
 */
export function enhanceElement(
	root: ParentNode,
	options: { highlight: boolean; links?: LinkOptions },
): boolean {
	let waiting = false;
	if (options.highlight) {
		for (const code of root.querySelectorAll<HTMLElement>("pre > code")) {
			if (code.firstElementChild) continue;
			if (!highlighter) {
				waiting = true;
				break;
			}
			const lang = code.className.match(LANGUAGE)?.[1] ?? "";
			code.innerHTML = highlighter(code.textContent ?? "", lang);
		}
	}
	const links = linkAttributes(options.links);
	if (links) {
		for (const a of root.querySelectorAll<HTMLAnchorElement>("a[href]")) {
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

export function rootClassName(className: string | undefined): string {
	return className ? `${ROOT_CLASS} ${className}` : ROOT_CLASS;
}

/** Inline styles of the root: a "self" scroller scrolls without any stylesheet. */
export function rootStyle(scroller: "self" | "window" | "element"): string {
	return scroller === "self" ? "height:100%;overflow:auto" : "";
}

/** The renderer's markup around an article's inner HTML (`virtual`: sections). */
export function shellMarkup(
	inner: string,
	options: {
		theme?: RenderTheme;
		className?: string;
		scroller?: "self" | "window" | "element";
		virtual: boolean;
	},
): string {
	const scroller = options.scroller ?? "self";
	const style = rootStyle(scroller);
	return `<div class="${escapeHtml(rootClassName(options.className))}" data-theme="${options.theme ?? "auto"}" data-scroller="${scroller}" data-folio-ssr=""${
		style ? ` style="${style}"` : ""
	}><article class="fo-preview${options.virtual ? " fo-preview-virtual" : ""}">${inner}</article></div>`;
}
