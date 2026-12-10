import "../blocks/schemas";
import { parseMarkdown, serializeHtml } from "../markdown";
import { sectionStarts } from "../markdown/sections";
import { escapeHtml, safeHref } from "../model/inline";
import type { Block } from "../model/types";
import { highlightCode } from "../ui/highlight";

export type RenderHtmlInput =
	| { markdown: string; blocks?: undefined }
	| { blocks: readonly Block[]; markdown?: undefined };

export interface RenderHtmlOptions {
	highlight?: boolean;
	links?: { target?: string; rel?: string };
	/** Wrap and emit at most this many leading sections. Omit for plain HTML. */
	maxSections?: number;
}

export interface RenderHtmlResult {
	html: string;
	/** Number of sections emitted, or one for a nonempty unsectioned document. */
	sections: number;
	truncated: boolean;
}

const ENTITIES: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	nbsp: "\u00a0",
};

/** Decode one layer of text or attribute escaping from the serializer. */
function decodeHtml(text: string): string {
	return text.replace(
		/&(#(?:x[\da-f]+|\d+)|[a-z]+);/gi,
		(match, entity: string) => {
			if (!entity.startsWith("#"))
				return Object.hasOwn(ENTITIES, entity) ? ENTITIES[entity] : match;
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
const LANGUAGE = /language-([\w+#-]+)/;

function enhanceHtml(html: string, options: RenderHtmlOptions): string {
	if (options.highlight !== false && html.includes("<pre")) {
		html = html.replace(
			CODE,
			(_tag, open: string, attrs: string, text: string, close: string) => {
				let language = "";
				for (const [, name, double, single, bare] of attrs.matchAll(
					ATTRIBUTES,
				)) {
					if (name.toLowerCase() !== "class") continue;
					const classes = decodeHtml(double ?? single ?? bare ?? "");
					language = LANGUAGE.exec(classes)?.[1] ?? "";
					break;
				}
				return open + highlightCode(decodeHtml(text), language) + close;
			},
		);
	}
	if (!html.includes("<a")) return html;
	const target = options.links?.target ?? "_blank";
	const rel = options.links?.rel ?? "noreferrer noopener";
	const linkAttrs =
		(target ? ` target="${escapeHtml(target)}"` : "") +
		(rel ? ` rel="${escapeHtml(rel)}"` : "");
	return html.replace(LINKS, (tag, attrs: string | undefined) => {
		if (attrs === undefined) return tag;
		let href = false;
		const kept = [];
		for (const [attribute, name, double, single, bare] of attrs.matchAll(
			ATTRIBUTES,
		)) {
			switch (name.toLowerCase()) {
				case "target":
				case "rel":
					break;
				case "href": {
					href = true;
					const value = decodeHtml(double ?? single ?? bare ?? "")
						.replace(/[\t\n\r]/g, "")
						.trim();
					kept.push(
						safeHref(value) === "#" && value !== "#" ? ' href="#"' : attribute,
					);
					break;
				}
				default:
					kept.push(attribute);
			}
		}
		return href ? `<a${kept.join("")}${linkAttrs}>` : tag;
	});
}

/** Serialize a document without mounting a renderer or accessing the DOM. */
export function renderToHtml(
	input: RenderHtmlInput,
	options: RenderHtmlOptions = {},
): RenderHtmlResult {
	const fromMarkdown = input.markdown !== undefined;
	const blocks = fromMarkdown ? parseMarkdown(input.markdown) : input.blocks;
	if (options.maxSections === undefined) {
		const html = enhanceHtml(serializeHtml(blocks as Block[]), options);
		return { html, sections: html ? 1 : 0, truncated: false };
	}
	// Client-side Markdown uses the same positional ids when adopting SSR sections.
	if (fromMarkdown) {
		for (let i = 0; i < blocks.length; i++) blocks[i].id = `m${i}`;
	}
	const starts = sectionStarts(blocks);
	const sections = Math.min(
		starts.length,
		Math.max(0, Math.floor(options.maxSections || 0)),
	);
	const html: string[] = [];
	for (let i = 0; i < sections; i++) {
		const from = starts[i];
		const attrs =
			"fo-preview-section" +
			(i === 0 ? " fo-preview-first" : "") +
			(i === starts.length - 1 ? " fo-preview-last" : "");
		const content = serializeHtml(
			blocks.slice(from, starts[i + 1] ?? blocks.length),
		);
		html.push(
			`<div class="${attrs}" data-key="${escapeHtml(blocks[from].id)}">${enhanceHtml(content, options)}</div>`,
		);
	}
	return { html: html.join(""), sections, truncated: sections < starts.length };
}
