import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSettings } from "./settings";
import { causeOf, createTried } from "./tried";

const today = () => "2026-12-29";
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("how the tools go", () => {
	// The same as in packages/mcp-rs/src/http.rs.
	it.each([
		["There is no `SECRET` here.", "There is no … here"],
		["The version “SECRET” says the same.", "The version … says the same"],
		["There is no such skill. There are: SECRET.", "There is no such skill"],
		["It has a name already: SECRET", "It has a name already"],
		["From the web (https://SECRET.example/x). Add it.", "From the web"],
		["There is no block a1b2c3d4e5 here.", "There is no block … here"],
		["Never closed `SECRET", "Never closed"],
		// Only here: the server says it in its own way.
		[
			'Validation failed for tool "draw":\n  - items.0.near.side: unknown field\n\nReceived arguments:\n{"SECRET":1}',
			"items.*.near.side: unknown field",
		],
		[
			"Arguments.items[2].near.block is missing.",
			"Arguments.items[*].near.block: is missing",
		],
	])("tells the kind of %j only", (text, cause) => {
		expect(causeOf(text)).toBe(cause);
	});

	it("counts calls, errors, tries and time, over days and devices", async () => {
		const settings = createSettings({ load: () => [], put() {} });
		const old = {
			calls: 9,
			failed: 0,
			again: 0,
			most: 1,
			ms: 9,
			slowest: 1,
			why: {},
		};
		await settings.set("tried", "2026-11-29-a", {
			day: "2026-11-29",
			tools: { edit: old },
		});
		await settings.set("tried", "2026-09-01-a", {
			day: "2026-09-01",
			tools: { edit: old },
		});
		await settings.set("tried", "2026-12-28-b", {
			day: "2026-12-28",
			tools: { edit: old },
		});
		const tried = createTried(settings, today);
		tried.add("edit", { ms: 100, misses: 0, wrong: "There is no `a`." });
		tried.add("edit", { ms: 100, misses: 1, wrong: "There is no `b`." });
		tried.add("edit", { ms: 400, misses: 2 });
		tried.add("read", { ms: 5, misses: 0 });
		const edit = {
			tool: "edit",
			calls: 12,
			failed: 2,
			again: 1,
			most: 3,
			ms: 609,
			slowest: 400,
			why: { "There is no …": 2 },
		};
		// Before it is kept, and after.
		expect(tried.list()[0]).toEqual(edit);
		await vi.advanceTimersByTimeAsync(1100);
		expect(tried.list()).toEqual([
			edit,
			expect.objectContaining({ tool: "read", calls: 1 }),
		]);
		expect(
			settings
				.tried()
				.map(({ day }) => day)
				.sort(),
		).toEqual(["2026-11-29", "2026-12-28", "2026-12-29"]);
		tried.clear();
		expect(tried.list()).toEqual([]);
		tried.end();
	});

	it("counts nothing when that is not wanted", async () => {
		const settings = createSettings();
		await settings.setOptions({ feedback: false });
		const tried = createTried(settings, today);
		tried.add("edit", { ms: 1, misses: 0 });
		expect(tried.list()).toEqual([]);
		tried.end();
	});
});
