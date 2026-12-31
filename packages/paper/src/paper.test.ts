import {
	installPlugin,
	loadBlocks,
	pageClassOf,
	parseMarkdown,
	serializeHtml,
	serializeMarkdown,
} from "@yumg/yueditor/core";
import { describe, expect, it } from "vitest";
import { renderToHtml } from "../../folio/src/render-server";
import { paperPlugin } from "./plugin";
import { paperReader } from "./reader";
import { type Paper, paperOf } from "./schema";

installPlugin(paperReader);

const words = {
	id: "a",
	type: "paragraph",
	props: {},
	content: [{ text: "字" }],
};
const paper = (pattern: unknown, id = "p") => ({
	id,
	type: "paper",
	props: { pattern },
});

describe("what is behind the text", () => {
	it.each(["dots", "grid", "lines"])("%s: kept in Markdown", (pattern) => {
		const blocks = [words, paper(pattern)];
		const again = parseMarkdown(serializeMarkdown(blocks));
		expect(again.map(({ type }) => type)).toEqual(["paragraph", "paper"]);
		expect(paperOf(again)).toBe(pattern);
	});

	it.each(["dots", "grid", "lines"])("%s: on the page", (pattern) => {
		const blocks = [words, paper(pattern)];
		expect(pageClassOf(blocks)).toBe(`yp-${pattern}`);
		for (const virtualize of [true, false]) {
			const { html } = renderToHtml({ blocks }, { shell: true, virtualize });
			expect(html).toContain(`<div class="folio-view yp-${pattern}"`);
		}
		expect(serializeHtml(blocks).trim()).toBe(serializeHtml([words]).trim());
	});

	it("is blank without it, and where it is not known", async () => {
		await loadBlocks([words]);
		for (const blocks of [[words], [words, paper('"><script>')]]) {
			expect(paperOf(blocks)).toBe("none" satisfies Paper);
			expect(pageClassOf(blocks)).toBe("");
			expect(renderToHtml({ blocks }, { shell: true }).html).toContain(
				'<div class="folio-view"',
			);
		}
	});

	it("goes by the last one, as after two devices chose", () => {
		const blocks = [paper("dots", "x"), words, paper("grid", "y")];
		expect(paperOf(blocks)).toBe("grid");
		expect(pageClassOf(blocks)).toBe("yp-grid");
	});

	it("does not go along when a text is copied into another document", () => {
		const { transformPasted, transformCopied } = paperPlugin();
		const blocks = [words, paper("dots")];
		expect(transformPasted(blocks)).toEqual([words]);
		const copied = { text: serializeMarkdown(blocks).trim(), html: "" };
		expect(transformCopied(copied, blocks).text).toBe("字");
	});
});
