import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { generateBlocks } from "../../bench/genDoc";
import { serializeHtml } from "../markdown";
import { HtmlSections, joinSections } from "../markdown/sections";
import { FolioView } from "../render-react";
import { highlightCode } from "../ui/highlight";
import { blocksOfMarkdown, hasCodeBlock, outlineOf } from "./content";
import { loadHighlighter } from "./dom";
import { enhanceHtml } from "./enhance";
import { renderShell } from "./shell";

const MARKDOWN = [
	"# Title",
	"",
	"Text with a [link](https://example.com) & <b>.",
	"",
	"```ts",
	'const a = "<x>" && 1; // note',
	"```",
	"",
	"## Second",
	"",
	"```",
	"plain & simple",
	"```",
].join("\n");

describe("content", () => {
	it("gives Markdown blocks positional ids, the same on every parse", () => {
		const a = blocksOfMarkdown(MARKDOWN);
		const b = blocksOfMarkdown(MARKDOWN);
		expect(a.map((block) => block.id)).toEqual(a.map((_, i) => `m${i}`));
		expect(serializeHtml(a)).toBe(serializeHtml(b));
	});

	it("lists headings and finds code", () => {
		const blocks = blocksOfMarkdown(MARKDOWN);
		expect(outlineOf(blocks)).toEqual([
			{ id: "m0", level: 1, text: "Title" },
			{ id: "m3", level: 2, text: "Second" },
		]);
		expect(hasCodeBlock(blocks)).toBe(true);
		expect(hasCodeBlock(blocksOfMarkdown("just text"))).toBe(false);
	});
});

/** The names of the languages, which code blocks get in any case. */
const named = (html: string) =>
	html
		.replace(/<pre>(?=<code class)/g, '<pre data-language-name="TypeScript">')
		.replace(/<pre>/g, '<pre data-language-name="">');

describe("enhanceHtml", () => {
	const html = serializeHtml(blocksOfMarkdown(MARKDOWN));

	it("only names the languages without a highlighter and with links: false", () => {
		expect(enhanceHtml(html, { highlight: null, links: false })).toBe(
			named(html),
		);
	});

	it("highlights code blocks as the DOM enhancement does", () => {
		const out = enhanceHtml(html, { highlight: highlightCode, links: false });
		expect(out).toContain(
			`<pre data-language-name="TypeScript"><code class="language-ts">${highlightCode('const a = "<x>" && 1; // note', "ts")}</code></pre>`,
		);
		expect(out).toContain(
			`<pre data-language-name=""><code>${highlightCode("plain & simple", "")}</code></pre>`,
		);
		// Only the code changed.
		expect(out.replace(/<pre[^>]*>[\s\S]*?<\/pre>/g, "")).toBe(
			html.replace(/<pre>[\s\S]*?<\/pre>/g, ""),
		);
	});

	it("numbers lines and wraps where the block or else the host says so", () => {
		const code = serializeHtml(
			blocksOfMarkdown(
				"```js showLineNumbers wrap\n/* a\n\nb */\n```\n\n```js showLineNumbers=false\nc\n```\n\n```\nd\n```",
			),
		);
		const own = enhanceHtml(code, { highlight: highlightCode }).split("<pre");
		expect(own[1]).toBe(
			' data-language-name="JavaScript" data-wrap="true" data-line-numbers="true"><code class="language-js"><span class="fo-code-lines" style="--fo-digits:1"><span class="fo-code-line" data-n="1"><span class="fo-tk-comment">/* a</span>\n</span><span class="fo-code-line" data-n="2">\n</span><span class="fo-code-line" data-n="3"><span class="fo-tk-comment">b */</span></span></span></code></pre>\n',
		);
		expect(own[2]).not.toContain("data-n");
		expect(own[3]).not.toContain("data-n");
		const host = enhanceHtml(code, {
			highlight: null,
			codeBlock: { lineNumbers: true, wrap: true },
		}).split("<pre");
		expect(host[2]).not.toContain("data-n");
		expect(host[2]).toContain('data-wrap="true"');
		expect(host[3]).toContain('<span class="fo-code-line" data-n="1">d</span>');
	});

	it("sets link attributes (default: new window, noreferrer noopener)", () => {
		const out = enhanceHtml(html, { highlight: null });
		expect(out).toContain(
			'<a href="https://example.com" title="https://example.com" target="_blank" rel="noreferrer noopener">',
		);
		const custom = enhanceHtml(html, {
			highlight: null,
			links: { target: "", rel: "nofollow" },
		});
		expect(custom).toContain('title="https://example.com" rel="nofollow">');
		expect(custom).not.toContain("target=");
	});
});

describe("renderShell", () => {
	it("writes a short document whole inside the renderer's markup", () => {
		const blocks = blocksOfMarkdown(MARKDOWN);
		const { html } = renderShell(blocks, {
			virtualize: false,
			highlight: null,
			links: false,
		});
		expect(html).toBe(
			`<div class="folio-view" data-theme="auto" data-scroller="self" data-folio-ssr="" style="height:100%;overflow:auto"><article class="fo-preview">${named(serializeHtml(blocks))}</article></div>`,
		);
	});

	it("writes a long document's first sections, keyed as the browser renderer keys them, and a placeholder", () => {
		const blocks = generateBlocks({ blocks: 3000, seed: 3 });
		const { html, truncated } = renderShell(blocks, {
			virtualize: true,
			highlight: null,
			links: false,
			scroller: "window",
			theme: "dark",
		});
		expect(truncated).toBe(true);
		expect(
			html.startsWith(
				'<div class="folio-view" data-theme="dark" data-scroller="window" data-folio-ssr=""><article class="fo-preview fo-preview-virtual">',
			),
		).toBe(true);
		const { sections } = new HtmlSections().build(blocks);
		const written = [
			...html.matchAll(
				/<div class="(fo-preview-section[^"]*)" data-key="([^"]+)">/g,
			),
		];
		expect(written.length).toBeGreaterThan(0);
		expect(written.length).toBeLessThan(sections.length);
		written.forEach((match, i) => {
			expect(match[2]).toBe(sections[i].key);
			expect(match[1]).toBe(
				i === 0 ? "fo-preview-section fo-preview-first" : "fo-preview-section",
			);
		});
		// The sections' HTML is the document's, in order.
		const first = sections.slice(0, written.length);
		for (const section of first) expect(html).toContain(section.html());
		expect(joinSections(sections)).toBe(serializeHtml(blocks));
		expect(html).toMatch(
			/<div class="fo-view-placeholder" aria-hidden="true" style="height:\d+px"><\/div><\/article><\/div>$/,
		);
	});
});

describe("<FolioView> on the server", () => {
	it("renders the markup the browser takes over", () => {
		const html = renderToString(
			createElement(FolioView, { markdown: MARKDOWN, scroller: "window" }),
		);
		expect(html).toContain('data-folio-host=""');
		expect(html).toContain(
			'class="folio-view" data-theme="auto" data-scroller="window" data-folio-ssr=""',
		);
		expect(html).toContain("<h2>Second</h2>");
		expect(html).toContain('target="_blank" rel="noreferrer noopener"');
		// Not highlighted until the highlighter is loaded…
		expect(html).not.toContain("fo-tk-");
	});

	it("highlights once the highlighter has been loaded", async () => {
		await loadHighlighter();
		const html = renderToString(
			createElement(FolioView, { markdown: MARKDOWN }),
		);
		expect(html).toContain('<span class="fo-tk-keyword">const</span>');
		const plain = renderToString(
			createElement(FolioView, { markdown: MARKDOWN, highlight: false }),
		);
		expect(plain).not.toContain("fo-tk-");
	});

	it("writes only the first sections of a long document", () => {
		const blocks = generateBlocks({ blocks: 2000, seed: 1 });
		const html = renderToString(createElement(FolioView, { blocks }));
		expect(html).toContain("fo-preview-virtual");
		expect(html).toContain("fo-view-placeholder");
		expect(html.length).toBeLessThan(serializeHtml(blocks).length / 3);
	});
});
