import { expect, test } from "vitest";
import { settle } from "./settle";

const text = { type: "string" } as const;
const place = { type: "object", properties: { block: text } } as const;
const schema = {
	type: "object",
	properties: {
		why: text,
		items: {
			type: "array",
			items: { type: "object", properties: { near: place, side: text } },
		},
	},
} as const;

test("what was put too deep goes where it is known", () => {
	expect(
		settle(
			{ items: [{ near: { block: "a", side: "left" }, why: "x" }] },
			schema,
		),
	).toEqual({ why: "x", items: [{ near: { block: "a" }, side: "left" }] });
});

test("what is there already stays, and what nobody knows is left to be refused", () => {
	const args = {
		why: "x",
		items: [
			{ side: "right", near: { block: "a", side: "left", colour: "red" } },
		],
	};
	expect(settle(args, schema)).toEqual({
		why: "x",
		items: [{ side: "right", near: { block: "a", colour: "red" } }],
	});
	expect(settle({ items: "a", other: 1 }, schema)).toEqual({
		items: "a",
		other: 1,
	});
	expect(settle(null, schema)).toBe(null);
});
