import { escapeHtml, safeHref } from "../model/inline";
import { safeFileHref } from "../model/media";
import type { LinkOptions } from "./options";

export type Highlighter = (code: string, lang: string) => string;

export interface EnhanceOptions {
	highlight: Highlighter | null;
	links?: LinkOptions;
}

export function linkAttributes(links: LinkOptions | undefined) {
	if (links === false) return null;
	return {
		target: links?.target ?? "_blank",
		rel: links?.rel ?? "noreferrer noopener",
	};
}

const LANGUAGE = /language-([\w+#-]+)/;

export function codeLanguage(className: string): string {
	return LANGUAGE.exec(className)?.[1] ?? "";
}

/** Neutralize unsafe URLs while preserving the decoded value of safe ones. */
export function safeLinkHref(href: string): string {
	// biome-ignore lint/suspicious/noControlCharactersInRegex: Match browser URL preprocessing before checking the scheme.
	const normalized = href.replace(/^[\u0000-\u0020]+|[\t\n\r]/g, "");
	// Attachments stored in the document: opaque bytes the browser downloads.
	if (safeFileHref(normalized) === normalized) return href;
	return safeHref(normalized) === "#" && normalized.trim() !== "#" ? "#" : href;
}

const ENTITIES: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	nbsp: "\u00a0",
	colon: ":",
	Tab: "\t",
	NewLine: "\n",
};

/** Decode one layer of text or attribute escaping from the serializer. */
function decodeHtml(text: string): string {
	return text.replace(
		/&(#(?:x[\da-f]+|\d+);?|[a-z]+;)/gi,
		(match, entity: string) => {
			if (!entity.startsWith("#")) {
				const name = entity.slice(0, -1);
				return Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : match;
			}
			const hex = entity[1].toLowerCase() === "x";
			const code = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
			return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff)
				? String.fromCodePoint(code)
				: "\ufffd";
		},
	);
}

// Quoted attribute values are consumed as a whole, even if they contain > or =.
const ATTRIBUTES =
	/\s+([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>`=]+)))?/g;
const CODE =
	/(<pre(?=[\s>])(?:[^"'<>]|"[^"]*"|'[^']*')*>\s*<code(?=[\s>])((?:[^"'<>]|"[^"]*"|'[^']*')*)>)([^<]*)(<\/code>)/gi;
const LINKS = /<!--[\s\S]*?-->|<a(?=[\s>])((?:[^"'<>]|"[^"]*"|'[^']*')*)>/gi;

/** Highlight code blocks and enhance links in serialized HTML. */
export function enhanceHtml(html: string, options: EnhanceOptions): string {
	const highlight = options.highlight;
	if (highlight) {
		html = html.replace(
			CODE,
			(_tag, open: string, attrs: string, text: string, close: string) => {
				let language = "";
				for (const [, name, double, single, bare] of attrs.matchAll(
					ATTRIBUTES,
				)) {
					if (name.toLowerCase() !== "class") continue;
					language = codeLanguage(decodeHtml(double ?? single ?? bare ?? ""));
					break;
				}
				return open + highlight(decodeHtml(text), language) + close;
			},
		);
	}
	const links = linkAttributes(options.links);
	const linkAttrs =
		(links?.target ? ` target="${escapeHtml(links.target)}"` : "") +
		(links?.rel ? ` rel="${escapeHtml(links.rel)}"` : "");
	return html.replace(LINKS, (tag, attrs: string | undefined) => {
		if (attrs === undefined) return tag;
		let hasHref = false;
		const updated = attrs.replace(
			ATTRIBUTES,
			(attribute, name: string, double, single, bare) => {
				switch (name.toLowerCase()) {
					case "target":
					case "rel":
						return links ? "" : attribute;
					case "href": {
						hasHref = true;
						const href = decodeHtml(double ?? single ?? bare ?? "");
						return safeLinkHref(href) === href ? attribute : ' href="#"';
					}
					default:
						return attribute;
				}
			},
		);
		return hasHref ? `${tag.slice(0, 2)}${updated}${linkAttrs}>` : tag;
	});
}
