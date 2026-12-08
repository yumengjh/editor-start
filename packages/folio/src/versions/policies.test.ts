import { describe, expect, it } from "vitest";
import {
	type AutoVersionEvent,
	advanceAutoVersion,
	initialAutoVersionState,
} from "./autoPolicy";
import { retainedVersionIds } from "./retention";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function clock(savedRoot = "saved") {
	let state = initialAutoVersionState(savedRoot);
	return (event: AutoVersionEvent) => {
		const result = advanceAutoVersion(state, event);
		state = result.state;
		return result.trigger;
	};
}

describe("automatic versions", () => {
	it("waits for idle time since the latest edit", () => {
		const step = clock();
		step({ kind: "edit", root: "first", now: 0 });
		step({ kind: "edit", root: "second", now: 3 * MINUTE });
		expect(
			step({ kind: "tick", root: "second", now: 8 * MINUTE - 1 }),
		).toBeUndefined();
		expect(step({ kind: "tick", root: "second", now: 8 * MINUTE })).toBe(
			"idle",
		);
	});

	it("requests an interval snapshot during sustained editing", () => {
		const step = clock();
		for (let minute = 0; minute < 30; minute += 2) {
			expect(
				step({ kind: "edit", root: `root-${minute}`, now: minute * MINUTE }),
			).toBeUndefined();
		}
		expect(step({ kind: "edit", root: "root-30", now: 30 * MINUTE })).toBe(
			"interval",
		);
		step({
			kind: "saved",
			root: "root-30",
			currentRoot: "root-30",
			now: 30 * MINUTE,
		});
		expect(
			step({ kind: "edit", root: "root-31", now: 31 * MINUTE }),
		).toBeUndefined();
	});

	it("uses strict bulk thresholds and suppresses an unchanged root", () => {
		const step = clock();
		const root = "edited";
		const now = 10;
		step({ kind: "edit", root, now });
		expect(
			step({ kind: "before", operation: { kind: "import" }, root, now }),
		).toBe("before-import");
		expect(
			step({ kind: "before", operation: { kind: "restore" }, root, now }),
		).toBe("before-restore");
		expect(
			step({
				kind: "before",
				operation: { kind: "replace", matches: 1000 },
				root,
				now,
			}),
		).toBeUndefined();
		expect(
			step({
				kind: "before",
				operation: { kind: "replace", matches: 1001 },
				root,
				now,
			}),
		).toBe("before-bulk");
		for (const kind of ["paste", "source-sync"] as const) {
			expect(
				step({ kind: "before", operation: { kind, blocks: 200 }, root, now }),
			).toBeUndefined();
			expect(
				step({ kind: "before", operation: { kind, blocks: 201 }, root, now }),
			).toBe("before-bulk");
		}
		expect(step({ kind: "hidden", root, now })).toBe("session-end");
		expect(step({ kind: "hidden", root: "saved", now })).toBeUndefined();
	});

	it("keeps edits made during persistence eligible for a later snapshot", () => {
		const step = clock();
		step({ kind: "edit", root: "first", now: 0 });
		expect(step({ kind: "hidden", root: "first", now: 1 })).toBe("session-end");
		step({ kind: "edit", root: "second", now: 2 });
		step({ kind: "saved", root: "first", currentRoot: "second", now: 3 });
		expect(step({ kind: "tick", root: "second", now: 2 + 5 * MINUTE })).toBe(
			"idle",
		);
	});
});

describe("version retention", () => {
	it("keeps manual versions and the newest auto in each age-tier bucket", () => {
		const now = Date.UTC(2026, 11, 8, 12);
		const versions = [
			{ id: "manual", kind: "manual", createdAt: now - 36 * DAY },
			{ id: "recent-a", kind: "auto", createdAt: now - DAY + 1 },
			{ id: "recent-b", kind: "auto", createdAt: now - DAY + 2 },
			{ id: "hour-a", kind: "auto", createdAt: now - DAY - 24 * HOUR + 1 },
			{ id: "hour-b", kind: "auto", createdAt: now - 2 * DAY + 2 },
			{ id: "day-a", kind: "auto", createdAt: now - 8 * DAY + HOUR },
			{ id: "day-b", kind: "auto", createdAt: now - 8 * DAY + 2 * HOUR },
			{ id: "week-a", kind: "auto", createdAt: Date.UTC(2026, 10, 2) },
			{ id: "week-b", kind: "auto", createdAt: Date.UTC(2026, 10, 3) },
			{ id: "previous-week", kind: "auto", createdAt: Date.UTC(2026, 10, 1) },
		] as const;
		expect(retainedVersionIds(versions, now)).toEqual(
			new Set([
				"manual",
				"recent-a",
				"recent-b",
				"hour-b",
				"day-b",
				"week-b",
				"previous-week",
			]),
		);
	});
});
