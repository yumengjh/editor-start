import { describe, expect, it } from "vitest";
import type { Annotation } from "../../annotate";
import { ownersOf, type ShownAnnotations } from "./host";

const card: Annotation["card"] = { render: () => ({ destroy() {} }) };
const shown = (...all: Partial<Annotation>[]) =>
	({
		all: all.map((each, at) => ({
			key: String(at),
			annotation: { id: String(at), places: [], card, ...each },
		})),
	}) as unknown as ShownAnnotations;

describe("on whose card a change is", () => {
	it("on that of the first who has it", () => {
		const owners = ownersOf(shown({ joins: ["a"] }, { joins: ["a", "b"] }));
		expect([...owners]).toEqual([
			["a", "0"],
			["b", "1"],
		]);
	});
	it("on the one that is worked on, before the others", () => {
		const owners = ownersOf(
			shown({ joins: ["a"] }, { joins: ["a"], current: true }),
		);
		expect(owners.get("a")).toBe("1");
	});
	it("not where there is no card, or nothing at all", () => {
		expect(ownersOf(shown({ joins: ["a"], card: undefined })).size).toBe(0);
		expect(ownersOf(null).size).toBe(0);
	});
});
