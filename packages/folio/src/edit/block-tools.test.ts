import { describe, expect, it } from "vitest";
import { createBlock, installPlugin } from "../core";
import { askBlocks, blockTools } from "./block-tools";
import { edit } from "./edit";

/** Nothing but this test knows such a block. */
installPlugin({
	name: "poll",
	blocks: [
		{
			type: "poll",
			schema: {
				tools: [
					{
						name: "read_poll",
						title: "Read polls",
						about: "How often each was chosen.",
						fields: { of: { type: "string" } },
						read: ({ votes = {} }, { of, today }) =>
							of === "nobody" ? "Nobody is not there." : { votes, today },
					},
					{
						name: "vote",
						title: "Vote",
						about: "Choose one.",
						fields: { for: { type: "string" } },
						required: ["for"],
						begins: true,
						change: (props, args) =>
							args.for
								? { votes: { ...props?.votes, [String(args.for)]: 1 } }
								: "For?",
					},
					{
						name: "update_blocks",
						title: "Not this one",
						about: "The document's own goes first.",
						fields: {},
					},
				],
			},
		},
	],
});

const line = createBlock("paragraph", {}, [{ text: "a" }]);
const poll = createBlock("poll", { votes: { tea: 1 } });

describe("tools that blocks bring along", () => {
	it("are offered with the arguments that all have", () => {
		const offered = blockTools().filter(({ type }) => type === "poll");
		expect(
			offered.map(({ name, writes, fields, required }) => [
				name,
				writes,
				Object.keys(fields),
				required,
			]),
		).toEqual([
			["read_poll", false, ["block", "of"], []],
			["vote", true, ["block", "new", "after", "for", "why"], ["for", "why"]],
		]);
		// A server has them from another script.
		expect(JSON.parse(JSON.stringify(offered))).toEqual(offered);
	});

	it("tell, or say what is wrong", () => {
		const ask = (args: Record<string, unknown>, id?: string) =>
			askBlocks([line, poll], "read_poll", args, id);
		expect(ask({ today: "2026-12-30" })).toEqual({
			told: [{ block: poll.id, votes: { tea: 1 }, today: "2026-12-30" }],
		});
		expect(ask({ of: "nobody" })).toEqual({ wrong: "Nobody is not there." });
		expect(ask({}, line.id)).toMatchObject({
			wrong: expect.stringContaining("no poll"),
		});
	});

	it("change the only one there, begin one, and else ask which", () => {
		const vote = { do: "tool", tool: "vote", args: { for: "milk" } } as const;
		expect(edit([line, poll], [vote])).toMatchObject({
			blocks: [0, { id: poll.id, props: { votes: { tea: 1, milk: 1 } } }],
		});
		expect(edit([line], [{ ...vote, after: null }])).toMatchObject({
			blocks: [{ props: { votes: { milk: 1 } } }, 0],
		});
		const wrong = (edited: ReturnType<typeof edit>) =>
			"wrong" in edited ? edited.wrong : null;
		const more = [poll, createBlock("poll", {})];
		expect(wrong(edit(more, [vote]))).toMatch(/say which one, in `block`/);
		expect(wrong(edit([poll], [{ ...vote, args: {} }]))).toBe("For?");
		expect(wrong(edit([poll], [{ ...vote, tool: "read_poll" }]))).toMatch(
			/changes nothing/,
		);
	});
});
