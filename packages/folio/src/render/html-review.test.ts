import { describe, expect, it } from "vitest";
import { parseMarkdown, serializeHtml, serializeMarkdown } from "../markdown";
import { sectionStarts } from "../markdown/sections";
import { fromText } from "../model/inline";
import { createBlock } from "../model/schema";
import type { BlockProps, Run } from "../model/types";
import { renderToHtml } from "../render-server";

const plain = { highlight: false, links: { target: "", rel: "" } };
const delimiters = "\"'`><&";
const escapedDelimiters = "&quot;'`&gt;&lt;&amp;";

function urlBlocks(url: string) {
	return [
		createBlock("paragraph", {}, [{ text: "Link", marks: { link: url } }]),
		createBlock("image", { src: url, alt: "Image" }),
	];
}

function fencedBlock(type: string, props: BlockProps) {
	return `\`\`\`block:${type}\n${JSON.stringify({ props, content: fromText("Review") })}\n\`\`\``;
}

describe("renderToHtml review: escaping and value handling", () => {
	it("rejects mixed-case disallowed schemes in links and images", () => {
		for (const url of [
			" \tJaVaScRiPt:",
			"VbScRiPt:",
			"data:text/plain,review",
		]) {
			const blocks = urlBlocks(url);
			const expected =
				'<p><a href="#" title="#">Link</a></p>\n<figure><img src="#" alt="Image"><figcaption>Image</figcaption></figure>';
			expect(serializeHtml(blocks), url).toBe(expected);
			expect(renderToHtml({ blocks }, plain).html, url).toBe(expected);
		}
	});

	it("preserves a literal entity inside the URL after one escaping layer", () => {
		const url = "&#x68;ttps://example.invalid/?review=&amp;";
		const { html } = renderToHtml({ blocks: urlBlocks(url) }, plain);
		const escaped = "&amp;#x68;ttps://example.invalid/?review=&amp;amp;";
		expect(html).toContain(`<a href="${escaped}" title="${escaped}">`);
		expect(html).toContain(`<img src="${escaped}" alt="Image">`);
	});

	it("rejects disallowed anchor schemes after browser URL preprocessing", () => {
		for (const url of ["java\tscript:", "vb\rscript:", "\u0001JaVaScRiPt:"]) {
			const [link] = urlBlocks(url);
			expect(renderToHtml({ blocks: [link] }, plain).html, url).toContain(
				'<a href="#"',
			);
		}
	});

	it("rejects embedded URL whitespace in the shared serializer", () => {
		for (const url of [
			"java\tscript:",
			"java\nscript:",
			"\u00a0\u0001JaVaScRiPt:\u001f",
		]) {
			const [link] = urlBlocks(url);
			expect(serializeHtml([link]), url).toContain('<a href="#" title="#">');
		}
	});

	it("image filtering should reject browser-normalized disallowed schemes", () => {
		const [, image] = urlBlocks("da\tta:text/plain,review");
		expect([
			serializeHtml([image]),
			renderToHtml({ blocks: [image] }, plain).html,
		]).toEqual([
			'<figure><img src="#" alt="Image"><figcaption>Image</figcaption></figure>',
			'<figure><img src="#" alt="Image"><figcaption>Image</figcaption></figure>',
		]);
	});

	it("retains supported link and image destinations after URL preprocessing", () => {
		const blocks = urlBlocks(" \u0001https://example.invalid/a\tb\u0002 ");
		const html = serializeHtml(blocks);
		expect(html).toContain('href="https://example.invalid/ab"');
		expect(html).toContain('src="https://example.invalid/ab"');
		expect(renderToHtml({ blocks }, plain).html).toBe(html);
	});

	it("keeps URL, image alt, target and rel punctuation in quoted attributes", () => {
		const url = `https://example.invalid/?review=${delimiters}`;
		const [link] = urlBlocks(url);
		const image = createBlock("image", { src: url, alt: delimiters });
		const { html } = renderToHtml(
			{ blocks: [link, image] },
			{ highlight: false, links: { target: delimiters, rel: delimiters } },
		);
		const escapedUrl = `https://example.invalid/?review=${escapedDelimiters}`;
		expect(html).toContain(
			`<a href="${escapedUrl}" title="${escapedUrl}" target="${escapedDelimiters}" rel="${escapedDelimiters}">Link</a>`,
		);
		expect(html).toContain(
			`<img src="${escapedUrl}" alt="${escapedDelimiters}">`,
		);
	});

	it("escapes code text and the fenced language class with highlighting on and off", () => {
		const block = createBlock("code", {
			language: `js${delimiters}`,
			code: "<review-marker>&lt;</review-marker>",
		});
		const unhighlighted = renderToHtml({ blocks: [block] }, plain).html;
		expect(unhighlighted).toBe(
			serializeHtml([block]).replace(
				"<pre>",
				'<pre data-language-name="JavaScript">',
			),
		);
		expect(unhighlighted).toContain("&lt;review-marker&gt;&amp;lt;");
		const { html } = renderToHtml({ blocks: [block] });
		expect(html).toContain(
			`<pre data-language-name="JavaScript"><code class="language-js${escapedDelimiters}">`,
		);
		expect(html).not.toContain("<review-marker>");
		expect(html).toContain("&amp;lt;");
	});

	it("escapes rich cell and callout text and drops malformed CSS mark values", () => {
		const styled: Run[] = [
			{
				text: "<review-marker>",
				marks: { color: "#123abc", bg: "rgb(1, 2, 3)", bold: true },
			},
			{
				text: "<end-marker>",
				marks: { color: delimiters, bg: "red; color: blue", italic: true },
			},
		];
		const blocks = [
			createBlock("table", { rows: [[styled]], align: ["right"] }),
			createBlock("callout", { variant: "tip" }, styled),
		];
		const { html } = renderToHtml({ blocks }, plain);
		const inline =
			'<span data-fo="" style="color: #123abc; background-color: rgb(1, 2, 3)"><strong>&lt;review-marker&gt;</strong></span><em>&lt;end-marker&gt;</em>';
		expect(html).toBe(serializeHtml(blocks));
		expect(html).toContain(`<th style="text-align:right">${inline}</th>`);
		expect(html).toContain(
			`<div class="callout callout-tip"><p>${inline}</p></div>`,
		);
	});

	it("treats raw Markdown tags and unregistered fenced JSON as inert content", () => {
		const markdown = [
			"<review-marker>Literal</review-marker>",
			fencedBlock("review-unregistered", { value: delimiters }),
			"After",
		].join("\n\n");
		expect(renderToHtml({ markdown }, plain).html).toBe(
			"<p>&lt;review-marker&gt;Literal&lt;/review-marker&gt;</p>\n<p>After</p>",
		);
	});

	const unsafeFields = [
		{
			type: "heading",
			props: { level: delimiters },
			expected: "<h1>Review</h1>",
		},
		{
			type: "callout",
			props: { variant: delimiters },
			expected: '<div class="callout callout-note"><p>Review</p></div>',
		},
		{
			type: "table",
			props: { align: [delimiters], rows: [[fromText("Review")]] },
			expected:
				"<table><thead><tr><th>Review</th></tr></thead><tbody></tbody></table>",
		},
	] as const;

	for (const { type, props, expected } of unsafeFields) {
		it(`normalizes unchecked ${type} properties in block and fenced input`, () => {
			const blocks = [createBlock(type, props, fromText("Review"))];
			const markdown = fencedBlock(type, props);
			expect([
				serializeHtml(blocks),
				serializeHtml(parseMarkdown(markdown)),
				renderToHtml({ blocks }, plain).html,
				renderToHtml({ markdown }, plain).html,
			]).toEqual([expected, expected, expected, expected]);
		});
	}

	it("retains all supported heading, callout and table alignment values", () => {
		const headings = Array.from({ length: 6 }, (_, index) =>
			createBlock("heading", { level: index + 1 }, fromText("Heading")),
		);
		const callouts = ["note", "tip", "warning", "danger"].map((variant) =>
			createBlock("callout", { variant }, fromText("Callout")),
		);
		const table = createBlock("table", {
			align: ["left", "center", "right", null],
			rows: [
				[
					fromText("Left"),
					fromText("Center"),
					fromText("Right"),
					fromText("Default"),
				],
			],
		});
		const html = serializeHtml([...headings, ...callouts, table]);
		expect(
			Array.from(
				html.matchAll(/<(h[1-6])>Heading<\/h[1-6]>/g),
				([, name]) => name,
			),
		).toEqual(["h1", "h2", "h3", "h4", "h5", "h6"]);
		expect(
			Array.from(
				html.matchAll(/class="callout callout-([a-z]+)"/g),
				([, name]) => name,
			),
		).toEqual(["note", "tip", "warning", "danger"]);
		expect(html).toContain(
			'<th style="text-align:left">Left</th><th style="text-align:center">Center</th><th style="text-align:right">Right</th><th>Default</th>',
		);
	});

	it("keeps code, image and link metadata on one Markdown line after export", () => {
		const blocks = [
			createBlock("code", { language: "js\n# Marker", code: "example" }),
			createBlock("image", {
				src: "https://example.invalid/a\nb>",
				alt: "One\nTwo",
			}),
			createBlock("paragraph", {}, [
				{ text: "Link", marks: { link: "https://example.invalid/c\nd>" } },
			]),
		];
		const parsed = parseMarkdown(serializeMarkdown(blocks));
		expect(
			parsed.map((block) => ({ type: block.type, props: block.props })),
		).toEqual([
			{ type: "code", props: { language: "js", code: "example" } },
			{
				type: "image",
				props: { src: "https://example.invalid/ab%3E", alt: "One Two" },
			},
			{ type: "paragraph", props: {} },
		]);
		expect(parsed[2].content).toEqual([
			{ text: "Link", marks: { link: "https://example.invalid/cd%3E" } },
		]);
	});

	it("preserves malformed fenced table data as code between adjacent paragraphs", () => {
		const markdown = [
			"Before",
			fencedBlock("table", { rows: 17 }),
			"After",
		].join("\n\n");
		const { html } = renderToHtml({ markdown }, plain);
		expect(html).toContain("<p>Before</p>");
		expect(html).toContain("<p>After</p>");
		expect(parseMarkdown(markdown).map((block) => block.type)).toEqual([
			"paragraph",
			"code",
			"paragraph",
		]);
	});

	it("falls back for malformed runs while preserving valid custom JSON", () => {
		const malformed = fencedBlock("table", {
			rows: [[[{ text: "Cell", marks: { link: 1 } }]]],
		});
		const custom = fencedBlock("custom-review", {
			config: { color: delimiters },
		});
		const parsed = parseMarkdown(`${malformed}\n\n${custom}`);
		expect(parsed.map((block) => block.type)).toEqual([
			"code",
			"custom-review",
		]);
		expect(parsed[1]).toMatchObject({
			props: { config: { color: delimiters } },
			content: fromText("Review"),
		});
	});
});

describe("renderToHtml review: section boundaries", () => {
	it("handles blank Markdown and escapes the section key of a single block", () => {
		expect(renderToHtml({ markdown: " \n\t\n" }, { maxSections: 1 })).toEqual({
			html: "",
			sections: 0,
			truncated: false,
		});
		const block = {
			...createBlock("paragraph", {}, fromText("Only")),
			id: delimiters,
		};
		expect(renderToHtml({ blocks: [block] }, plain)).toEqual({
			html: "<p>Only</p>",
			sections: 1,
			truncated: false,
		});
		expect(
			renderToHtml({ blocks: [block] }, { ...plain, maxSections: 1 }),
		).toEqual({
			html: `<div class="fo-preview-section fo-preview-first fo-preview-last" data-key="${escapedDelimiters}"><p>Only</p></div>`,
			sections: 1,
			truncated: false,
		});
	});

	it("preserves one long ordered list when truncating at the next section", () => {
		const list = Array.from({ length: 1200 }, (_, index) => ({
			...createBlock("numbered", {}, fromText(`Item ${index + 1}`)),
			id: `review-${index}`,
		}));
		const blocks = [...list, createBlock("paragraph", {}, fromText("After"))];
		expect(sectionStarts(blocks)).toEqual([0, list.length]);
		expect(renderToHtml({ blocks }, { ...plain, maxSections: 1 })).toEqual({
			html: `<div class="fo-preview-section fo-preview-first" data-key="review-0">${serializeHtml(list)}</div>`,
			sections: 1,
			truncated: true,
		});
	});
});
