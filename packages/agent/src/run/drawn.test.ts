import { installPlugin } from "@yumg/yueditor/core";
import { edit, partsOf } from "@yumg/yueditor/edit";
import { describe, expect, it } from "vitest";
import { mathReader } from "../../../math/src/reader";
import { mermaidReader } from "../../../mermaid/src/reader";
import type { DocBlock } from "../types";
import type { Desk } from "./host";
import { makeTools } from "./tools";

for (const plugin of [mathReader, mermaidReader])
	installPlugin(plugin as unknown as Parameters<typeof installPlugin>[0]);

function open(start: DocBlock[]) {
	let blocks = start;
	let proposed = 0;
	const desk: Desk = {
		blocks: () => blocks,
		document: () => start,
		places: "all",
		held: () => new Set(),
		marks: () => [],
		mark: () => null,
		taken: () => null,
		remark() {},
		unmark: () => [],
		answer() {},
		answerAt: () => "",
		isBound: () => false,
		changes: () => [],
		withdraw: () => [],
		propose(next) {
			proposed++;
			blocks = next;
		},
		ask: async () => "",
		askFor: async () => ({ answer: "", allowed: false }),
		sees: true,
		today: () => "2026-12-30",
	};
	const tools = makeTools(desk);
	return {
		names: tools.map(({ name }) => name),
		run(name: string, args: Record<string, unknown>) {
			const tool = tools.find((each) => each.name === name);
			if (!tool) throw new Error(`Missing tool ${name}`);
			return tool.run({ why: "x", ...args }, new AbortController().signal);
		},
		text: () => partsOf(blocks).join("").trim(),
		proposed: () => proposed,
	};
}
const start = (): DocBlock[] => [
	{ id: "a", type: "paragraph", props: {}, content: [{ text: "字" }] },
];

/** Only what draws them can say whether they are right, and it is loaded for that. */
describe("formulas and diagrams that the assistant writes", () => {
	it("are checked, though nothing was drawn before", async () => {
		const { names, run, text, proposed } = open(start());
		expect(names).toEqual(
			expect.arrayContaining(["set_formula", "set_diagram"]),
		);
		const bad = await run("set_diagram", {
			code: "flowchart TD\n    A[甲 --> B",
		});
		expect(bad).toMatchObject({
			wrong: true,
			text: expect.stringMatching(/Line 2, column \d+/),
		});
		expect(proposed()).toBe(0);
		const good = await run("set_diagram", { code: 'pie\n    "甲" : 1' });
		expect(good.wrong).toBeUndefined();
		expect(proposed()).toBe(1);
		expect(text()).toBe('字\n\n```mermaid\npie\n    "甲" : 1\n```');
	});

	it("are checked in Markdown as well", async () => {
		const { run, text } = open(start());
		const write = (markdown: string) =>
			run("update_blocks", { edits: [{ do: "set", block: "a", markdown }] });
		expect(await write("设 $\\foo$")).toMatchObject({
			wrong: true,
			text: expect.stringContaining("\\foo is not known"),
		});
		expect(
			await write("```mermaid\nsequenceDiagram\n    甲 乙\n```"),
		).toMatchObject({
			wrong: true,
			text: expect.stringContaining("Line 2"),
		});
		expect((await write("设 $x^2$")).wrong).toBeUndefined();
		expect(text()).toBe("设 $x^2$");
	});

	it("come as they are when a person puts an answer into the document", () => {
		const words = [{ do: "append" as const, markdown: "设 $\\foo$" }];
		expect(edit(start(), words)).toHaveProperty("wrong");
		const { blocks } = edit(start(), words, { asIs: true }) as {
			blocks: unknown[];
		};
		expect(blocks).toHaveLength(2);
	});
});
