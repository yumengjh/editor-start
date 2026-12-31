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

test("one of a list is known by its words, however they are joined", () => {
	const side = { type: "string", enum: ["left", "top left", "top right"] };
	const of = (value: unknown) =>
		settle({ side: value }, { type: "object", properties: { side } } as never);
	expect(of("top-left")).toEqual({ side: "top left" });
	expect(of("Right_Top")).toEqual({ side: "top right" });
	expect(of("left")).toEqual({ side: "left" });
	expect(of("upper left")).toEqual({ side: "upper left" });
	expect(of(3)).toEqual({ side: 3 });
});
