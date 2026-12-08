import { describe, expect, it } from "vitest";
import { getSlashItems } from "./blocks/registry";
import { parseMarkdown, serializeMarkdown } from "./core";
import { defineBlock } from "./define";

describe("defineBlock", () => {
	it("round-trips a custom block through Markdown losslessly by default", () => {
		defineBlock<{ src: string }>({
			type: "video",
			defaults: () => ({ src: "" }),
			render: () => {},
			slash: { label: "Video", keywords: ["video"] },
		});
		const blocks = parseMarkdown(
			'```block:video\n{\n  "props": {\n    "src": "a.mp4"\n  }\n}\n```\n',
		);
		expect(blocks[0].type).toBe("video");
		expect(blocks[0].props.src).toBe("a.mp4");
		expect(serializeMarkdown(blocks)).toContain("```block:video");
		expect(getSlashItems().some((i) => i.id === "video")).toBe(true);
	});

	it("uses custom Markdown conversion when given", () => {
		defineBlock<{ text: string }>({
			type: "note-line",
			schema: {
				toMarkdown: (b) => `%% ${b.props.text}`,
				parsers: [
					{
						priority: 50,
						parse: (lines, i, ctx) => {
							const m = lines[i].match(/^%% (.*)$/);
							return m
								? {
										blocks: [ctx.createBlock("note-line", { text: m[1] })],
										next: i + 1,
									}
								: null;
						},
					},
				],
			},
			slash: false,
		});
		const blocks = parseMarkdown("%% hello\n\npara\n");
		expect(blocks.map((b) => b.type)).toEqual(["note-line", "paragraph"]);
		expect(serializeMarkdown(blocks)).toBe("%% hello\n\npara\n");
	});
});
