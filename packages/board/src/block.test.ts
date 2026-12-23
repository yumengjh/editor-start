import { expect, it } from "vitest";
import {
	parseMarkdown,
	plainTextOf,
	registerSchema,
	serializeMarkdown,
} from "../../folio/src/core";
import { renderToHtml } from "../../folio/src/render-server";
import { boardBlock } from "./block";
import { readBoard } from "./core/model";

const block = boardBlock({ locale: "zh" });
registerSchema(block.schema);

const data = readBoard({
	background: "grid",
	elements: [
		{
			type: "sticky",
			id: "n",
			text: 'He said "hi"\n```js\ncode\n```\n<b>&amp; 你好</b> \\n',
		},
		{ type: "ink", id: "i", points: "AAAgC8BA-_A" },
	],
});
const markdown = `# Title\n\n${block.schema.toMarkdown({ props: { data } })}\n\nAfter`;

it("round-trips through Markdown, whatever the notes say", () => {
	const blocks = parseMarkdown(markdown);
	expect(blocks.map((b) => b.type)).toEqual(["heading", "board", "paragraph"]);
	expect(blocks[1].props.data).toEqual(data);
	const again = serializeMarkdown(blocks);
	expect(again.trim()).toBe(markdown);
	expect(parseMarkdown(again)[1].props.data).toEqual(data);
	expect(plainTextOf(blocks[1])).toContain('He said "hi"');
});

it("renders as a picture on the server", () => {
	const { html } = renderToHtml({ markdown });
	expect(html).toMatch(/<figure data-block="board"[^>]*><svg /);
	expect(html).toContain("currentColor");
	expect(html).toContain("&lt;b&gt;&amp;amp; 你好");
	expect(html).not.toContain("<b>");
});

it("shows nothing for an empty or broken board, without failing", () => {
	for (const value of [null, "x", { elements: [{ type: "?" }] }]) {
		const html = block.schema.toHtml({ props: { data: value as never } });
		expect(html).not.toContain("<svg");
		expect(block.schema.plainText({ props: { data: value as never } })).toBe(
			"",
		);
	}
	expect(block.schema.defaults()).toEqual({ data: null });
});
