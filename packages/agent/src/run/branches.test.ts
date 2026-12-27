import { describe, expect, it } from "vitest";
import { lineOfRuns, parentOf, versionsOf } from "./branches";
import type { Run } from "./types";

const run = (
	id: string,
	parent?: string | null,
	where: Run["where"] = "side",
): Run => ({
	id,
	chat: "c",
	at: 0,
	where,
	marks: [],
	ask: id,
	steps: [],
	state: "done",
	changes: [],
	model: "m",
	...(parent !== undefined && { parent }),
});
const ids = (runs: Run[]) => runs.map(({ id }) => id).join(" ");

describe("versions of a conversation", () => {
	it("are one line as it was stored before there were any", () => {
		const own = [run("a"), run("b"), run("c")];
		expect(ids(lineOfRuns(own))).toBe("a b c");
		expect(versionsOf(own, "b")).toEqual(["b"]);
		expect(parentOf(own, "a")).toBeNull();
		expect(parentOf(own, "c")).toBe("b");
	});

	it("show the newest, or the chosen one, with what came after it", () => {
		const own = [
			run("a", null),
			run("b", "a"),
			run("c", "b"),
			run("b2", "a"),
			run("d2", "b2"),
			run("a2", null),
		];
		expect(ids(lineOfRuns(own))).toBe("a2");
		expect(ids(lineOfRuns(own, new Map([["", "a"]])))).toBe("a b2 d2");
		const chosen = new Map([
			["", "a"],
			["a", "b"],
		]);
		expect(ids(lineOfRuns(own, chosen))).toBe("a b c");
		expect(versionsOf(own, "b2")).toEqual(["b", "b2"]);
		expect(versionsOf(own, "a")).toEqual(["a", "a2"]);
		// One that is gone is not waited for.
		expect(ids(lineOfRuns(own, new Map([["", "x"]])))).toBe("a2");
	});

	it("go on from what was stored before", () => {
		const own = [run("a"), run("b"), run("c", "b"), run("b2", "a")];
		expect(ids(lineOfRuns(own))).toBe("a b2");
		expect(ids(lineOfRuns(own, new Map([["a", "b"]])))).toBe("a b c");
	});

	it("have with them what was said beside the text meanwhile", () => {
		const own = [
			run("a", null),
			run("k1", "a", "card"),
			run("b", "a"),
			run("k2", "b", "card"),
			run("k0", undefined, "card"),
			run("b2", "a"),
		];
		expect(ids(lineOfRuns(own))).toBe("a k1 k0 b2");
		expect(ids(lineOfRuns(own, new Map([["a", "b"]])))).toBe("a k1 b k2 k0");
		expect(versionsOf(own, "k1")).toEqual([]);
	});

	it("end, whatever was stored", () => {
		const own = [run("a", "b"), run("b", "a"), run("c", "nobody")];
		expect(ids(lineOfRuns(own))).toBe("c");
		expect(ids(lineOfRuns(own, new Map([["", "a"]])))).toBe("a b");
	});
});
