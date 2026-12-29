import { describe, expect, it, vi } from "vitest";
import { clockAt, keepClock, timeAt } from "./clock";
import { createSettings, type Item } from "./settings";

const NOW = Date.UTC(2027, 0, 15, 8);
const SUMMER = Date.UTC(2027, 2, 28, 1);
const berlin = (at: number) => (at >= SUMMER ? 120 : 60);

describe("the clock", () => {
	it("says how far it is from UTC, and to the minute when that changes", () => {
		expect(clockAt(NOW, () => 480, "Asia/Shanghai")).toEqual({
			zone: "Asia/Shanghai",
			offset: 480,
		});
		expect(clockAt(NOW, berlin, "Europe/Berlin")).toEqual({
			zone: "Europe/Berlin",
			offset: 60,
			next: { at: SUMMER, offset: 120 },
		});
	});

	// The same as in packages/mcp-rs/src/context.rs.
	it.each([
		[480, 0, "2027-01-15T16:00:00+08:00", "Friday"],
		[840, 3, "2027-01-16T01:00:00+14:00", "Saturday"],
		[-210, -5, "2027-01-14T23:30:00-03:30", "Thursday"],
	])("tells the time at %i minutes", (offset, hours, now, weekday) => {
		expect(timeAt(NOW + hours * 3_600_000, () => offset, "X")).toEqual({
			now,
			weekday,
			zone: "X",
		});
	});

	it("is kept for the devices, once, and not only in this browser", async () => {
		const put = vi.fn<(item: Item) => void>();
		const store = { load: () => [], put };
		await keepClock(createSettings(store, true));
		expect(put).not.toHaveBeenCalled();
		const settings = createSettings(store);
		await keepClock(settings);
		await keepClock(settings);
		expect(put).toHaveBeenCalledTimes(1);
		expect(put.mock.calls[0][0]).toMatchObject({ kind: "clock", id: "clock" });
		// It was somewhere else meanwhile.
		await settings.set("clock", "clock", { zone: "Mars", offset: 7 });
		await keepClock(settings);
		expect(settings.get("clock", "clock")).toEqual(put.mock.calls[0][0].value);
	});
});
