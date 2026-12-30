import { beforeAll, describe, expect, it, vi } from "vitest";
import { parseMarkdown, serializeHtml } from "../markdown";
import { HtmlSections } from "../markdown/sections";
import { fromText } from "../model/inline";
import { createBlock } from "../model/schema";
import { installPlugin } from "../plugin";
import { highlightCode } from "../ui/highlight";
import { renderToHtml } from "./html";
import { renderShell } from "./shell";

const paragraphs = (length: number) =>
	Array.from({ length }, (_, index) => ({
		...createBlock("paragraph", {}, fromText(`Paragraph ${index}`)),
		id: `p${index}`,
	}));

describe("renderToHtml", () => {
	it("preserves the serializer's HTML without enhancements", () => {
		const markdown = [
			"# Heading",
			"",
			"A [link](https://example.com) and `inline()`.",
			"",
			"3. A list",
			"   - A nested item",
			"4. A second item",
			"",
			"> A quote with **strong** text.",
			"",
			"```js",
			'const markup = "<em>&lt;</em>";',
			"```",
		].join("\n");
		const blocks = parseMarkdown(markdown);
		const options = { highlight: false, links: false } as const;
		const expected = {
			// The name of the language is there also where nothing is colored.
			html: serializeHtml(blocks).replace(
				"<pre>",
				'<pre data-language-name="JavaScript">',
			),
			sections: 1,
			truncated: false,
		};
		expect(renderToHtml({ markdown }, options)).toEqual(expected);
		expect(renderToHtml({ blocks, markdown: undefined }, options)).toEqual(
			expected,
		);
		expect(renderToHtml({ blocks: [] }, options)).toEqual({
			html: "",
			sections: 0,
			truncated: false,
		});
	});

	it("highlights fenced code with the preview highlighter and preserves literal entities", () => {
		const code = "const value = \"<script>&lt;</script> & 'quoted'\";";
		const { html } = renderToHtml({ markdown: `\`\`\`js\n${code}\n\`\`\`` });
		expect(html).toBe(
			`<pre data-language-name="JavaScript"><code class="language-js">${highlightCode(code, "js")}</code></pre>`,
		);
		expect(html).not.toContain("<script>");
		expect(html).toContain("&amp;lt;");
	});

	it("escapes link attributes without changing surrounding HTML", () => {
		const block = createBlock("paragraph", {}, [
			{ text: "safe", marks: { link: 'https://example.com?q=" rel="bad' } },
			{ text: " blocked", marks: { link: "java\tscript:alert(1)" } },
		]);
		const { html } = renderToHtml(
			{ blocks: [block] },
			{ links: { target: '_blank" onclick="evil', rel: "a&b" } },
		);
		expect(html).toContain(
			'<a href="https://example.com?q=&quot; rel=&quot;bad" title="https://example.com?q=&quot; rel=&quot;bad" target="_blank&quot; onclick=&quot;evil" rel="a&amp;b">safe</a>',
		);
		expect(html).toContain('<a href="#"');
		expect(html).not.toContain(' onclick="evil');
		expect(
			renderToHtml({ markdown: "[a](https://example.com)" }).html,
		).toContain('target="_blank" rel="noreferrer noopener"');
	});

	it("uses client section boundaries and stable keys for the rendered prefix", () => {
		const blocks = paragraphs(150);
		const { sections } = new HtmlSections().build(blocks);
		expect(sections.length).toBeGreaterThan(2);
		const html = sections
			.slice(0, 2)
			.map(
				(section, index) =>
					`<div class="fo-preview-section${index === 0 ? " fo-preview-first" : ""}" data-key="${section.key}">${section.html()}</div>`,
			)
			.join("");
		expect(renderToHtml({ blocks }, { maxSections: 2 })).toEqual({
			html,
			sections: 2,
			truncated: true,
		});
		expect(renderToHtml({ blocks }, { maxSections: 0 })).toEqual({
			html: "",
			sections: 0,
			truncated: true,
		});
		const full = renderToHtml({ blocks }, { maxSections: sections.length });
		expect(full.truncated).toBe(false);
		expect(full.html).toContain(
			`fo-preview-last" data-key="${sections.at(-1)?.key}"`,
		);
	});

	it("uses the same section HTML and metadata with and without the shell", () => {
		const blocks = paragraphs(150);
		const fragment = renderToHtml({ blocks }, { maxSections: 2 });
		const wrapped = renderToHtml(
			{ blocks },
			{
				shell: true,
				virtualize: true,
				maxSections: 2,
				theme: "dark",
				className: "document-body",
				scroller: "window",
			},
		);
		expect(wrapped).toEqual(
			renderShell(blocks, {
				virtualize: true,
				maxSections: 2,
				highlight: highlightCode,
				theme: "dark",
				className: "document-body",
				scroller: "window",
			}),
		);
		expect(wrapped.html).toContain(
			`<article class="fo-preview fo-preview-virtual">${fragment.html}<div class="fo-view-placeholder"`,
		);
		expect(wrapped.sections).toBe(fragment.sections);
		expect(wrapped.truncated).toBe(true);
	});

	it("emits the same section keys when the server and client parse Markdown separately", () => {
		const markdown = Array.from(
			{ length: 100 },
			(_, i) => `Paragraph ${i}`,
		).join("\n\n");
		const client = parseMarkdown(markdown);
		client.forEach((block, index) => {
			block.id = `m${index}`;
		});
		const { sections } = new HtmlSections().build(client);
		const server = renderToHtml({ markdown }, { maxSections: 2 });
		expect(
			[...server.html.matchAll(/data-key="([^"]+)"/g)].map((m) => m[1]),
		).toEqual(sections.slice(0, 2).map((section) => section.key));
	});
});

describe("typography on the server", () => {
	const shell = (typography?: Parameters<typeof renderToHtml>[1]) =>
		renderToHtml({ markdown: "用React写" }, { shell: true, ...typography })
			.html;

	it("says only what differs from the default, and leaves the text", () => {
		expect(shell()).not.toMatch(/data-(autospace|punctuation)/);
		expect(shell()).toContain("用React写");
		expect(shell({ typography: false })).toContain('data-autospace="off"');
		const chosen = shell({
			typography: { autospace: false, punctuation: "trim" },
		});
		expect(chosen).toContain('data-autospace="off" data-punctuation="trim"');
		expect(shell({ typography: { punctuation: "auto" } })).toBe(shell());
	});
});

describe("emoji font on the server", () => {
	const shell = (emojiFont?: string) =>
		renderToHtml({ markdown: "鱼🐟" }, { shell: true, emojiFont }).html;

	it("is set on the root, and only when asked for", () => {
		expect(shell()).not.toContain("emoji-font");
		expect(shell(" ")).toBe(shell());
		expect(shell("Folio Emoji")).toContain(
			'data-emoji-font="" data-folio-ssr="" style="height:100%;overflow:auto;--fo-emoji-font:Folio Emoji"',
		);
	});

	it("takes nothing but a list of names", () => {
		const html = shell('"A";color:red}<b>');
		expect(html).toContain("--fo-emoji-font:&quot;A&quot;color:redb");
		expect(html).not.toContain("<b>");
	});
});

describe("what a page shows and an export does not", () => {
	// Not before the others have run: it is there for the whole page.
	beforeAll(() =>
		installPlugin({
			name: "seat",
			blocks: [
				{
					type: "seat",
					schema: {
						toHtml: ({ props }) => `<p>${props.row}</p>`,
						toView: ({ props }, { locale, escapeHtml }) =>
							`<b lang="${locale}">${escapeHtml(String((props.row as string).trim()))}</b>`,
					},
				},
			],
			extend: {
				quote: {
					toHtml: (html) => `${html}<!--file-->`,
					toView: (html, _, { locale }) => `${html}<!--${locale}-->`,
				},
				heading: { toHtml: (html) => `${html}<!--both-->` },
			},
		}),
	);
	const blocks = [
		{ id: "a", type: "seat", props: { row: "<12>" } },
		{ id: "b", type: "quote", props: {}, content: fromText("q") },
		{ id: "c", type: "heading", props: { level: 2 }, content: fromText("h") },
	];

	it("asks a type how it looks, and in which language", () => {
		const { html } = renderToHtml({ blocks }, { locale: "zh" });
		expect(html).toContain('<b lang="zh">&lt;12&gt;</b>');
		expect(html).toContain("<!--zh-->");
		expect(html).not.toContain("<!--file-->");
		// Without a word on it, as in an export.
		expect(html).toContain("<!--both-->");
		expect(renderToHtml({ blocks }).html).toContain('<b lang="en">');
	});

	it("leaves what is copied and exported alone", () => {
		const html = serializeHtml(blocks);
		expect(html).toContain("<p><12></p>");
		expect(html).toContain("<!--file-->");
	});

	it("shows the same in sections", () => {
		const { sections } = new HtmlSections({ view: { locale: "zh" } }).build(
			blocks,
		);
		expect(sections.map((each) => each.html()).join("\n")).toBe(
			serializeHtml(blocks, { locale: "zh" }),
		);
	});

	it("loses only the block that is damaged", () => {
		const said = vi.spyOn(console, "error").mockImplementation(() => {});
		const { html } = renderToHtml({
			blocks: [{ id: "x", type: "seat", props: {} }, ...blocks],
		});
		expect(html).toContain("&lt;12&gt;");
		expect(said).toHaveBeenCalledTimes(1);
		said.mockRestore();
	});

	it("says its language and its width on the root", () => {
		const shell = (options = {}) =>
			renderToHtml({ blocks: [] }, { shell: true, ...options }).html;
		expect(shell()).not.toMatch(/ lang=| data-page/);
		expect(shell({ locale: "zh", page: true })).toContain(
			'lang="zh" data-page=""',
		);
	});
});
