import { describe, expect, it } from "vitest";
import { floatsAtEnds } from "./ends";
import { FenwickHeights } from "./fenwick";
import {
	alignOffset,
	buildSegments,
	computeRange,
	computeWindow,
	resolveAlign,
	sameSegments,
	visibleRange,
} from "./windowing";

describe("windowing", () => {
	it("uses half-open boundaries, including empty or offscreen viewports", () => {
		const heights = new FenwickHeights([8.5, 7.5, 4]);
		expect(visibleRange(heights, -10, 10)).toEqual({ from: 0, to: 0 });
		expect(visibleRange(heights, -10, 11)).toEqual({ from: 0, to: 1 });
		expect(visibleRange(heights, 0, 8.5)).toEqual({ from: 0, to: 1 });
		expect(visibleRange(heights, 8.5, 7.5)).toEqual({ from: 1, to: 2 });
		expect(visibleRange(heights, 8.5, 0)).toEqual({ from: 1, to: 1 });
		expect(visibleRange(heights, 8.5, 7.75)).toEqual({ from: 1, to: 3 });
		expect(visibleRange(heights, 20, 5)).toEqual({ from: 3, to: 3 });
		expect(visibleRange(new FenwickHeights(), 0, 10)).toEqual({
			from: 0,
			to: 0,
		});
	});

	it("excludes collapsed rows at the edges but covers interior rows", () => {
		const heights = new FenwickHeights([0, 10, 0, 0, 10, 0, 0]);
		expect(visibleRange(heights, -5, 15)).toEqual({ from: 1, to: 2 });
		expect(visibleRange(heights, 10, 10)).toEqual({ from: 4, to: 5 });
		expect(visibleRange(heights, 0, 30)).toEqual({ from: 1, to: 5 });
		const collapsed = FenwickHeights.filled(3, 0);
		expect(visibleRange(collapsed, -5, 10)).toEqual({ from: 0, to: 0 });
	});

	it("finds what lies over the text at both ends", () => {
		const at = (rows: string) =>
			floatsAtEnds(rows.length, (i) => rows[i] === "~");
		expect(at("~~a~b~")).toEqual([0, 1, 5]);
		expect(at("a~b")).toEqual([]);
		expect(at("~~")).toEqual([0, 1]);
	});

	it("applies asymmetric overscan and keeps a sufficient window", () => {
		const heights = FenwickHeights.filled(100, 10);
		const input = {
			heights,
			viewHeight: 100,
			overscanBefore: 50,
			overscanAfter: 100,
		};
		const previous = computeRange({ ...input, viewTop: 100 });
		expect(previous).toEqual({ from: 5, to: 30 });
		expect(computeRange({ ...input, viewTop: 120, previous })).toEqual(
			previous,
		);
		expect(computeRange({ ...input, viewTop: 160, previous })).toEqual({
			from: 11,
			to: 36,
		});
		const oversized = { from: 0, to: 100 };
		expect(computeRange({ ...input, viewTop: 0, previous: oversized })).toEqual(
			{
				from: 0,
				to: 20,
			},
		);
	});

	it("merges adjacent pins and splits spacers around disjoint pins", () => {
		const heights = new FenwickHeights([
			2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31,
		]);
		const window = computeWindow({
			heights,
			viewTop: 17,
			viewHeight: 24,
			pinned: [9, 3, 0, 4, 9, -1, 100, 6.5],
		});
		expect(window.range).toEqual({ from: 4, to: 6 });
		expect(window.segments).toEqual([
			{ kind: "items", from: 0, to: 1 },
			{ kind: "spacer", from: 1, to: 3, height: 8 },
			{ kind: "items", from: 3, to: 6 },
			{ kind: "spacer", from: 6, to: 9, height: 59 },
			{ kind: "items", from: 9, to: 10 },
			{ kind: "spacer", from: 10, to: 11, height: 31 },
		]);
		const pins = [3, 0, 9];
		const before = buildSegments(heights, window.range, pins);
		expect(sameSegments(window.segments, before)).toBe(true);
		heights.set(7, 20);
		const after = buildSegments(heights, window.range, pins);
		expect(sameSegments(window.segments, after)).toBe(false);
	});

	it("keeps pins when the whole viewport misses the list", () => {
		const heights = FenwickHeights.filled(5, 10);
		const range = visibleRange(heights, 60, 10);
		expect(buildSegments(heights, range, [2])).toEqual([
			{ kind: "spacer", from: 0, to: 2, height: 20 },
			{ kind: "items", from: 2, to: 3 },
			{ kind: "spacer", from: 3, to: 5, height: 20 },
		]);
		expect(buildSegments(heights, range)).toEqual([
			{ kind: "spacer", from: 0, to: 5, height: 50 },
		]);
		expect(buildSegments(new FenwickHeights(), range, [0])).toEqual([]);
	});

	it("aligns to concrete edges and chooses the nearest automatic position", () => {
		const heights = new FenwickHeights([20, 100, 20]);
		expect(alignOffset(heights, 1, "start", 60, { top: 5, bottom: 5 })).toBe(
			15,
		);
		expect(alignOffset(heights, 1, "center", 60, { top: 5, bottom: 5 })).toBe(
			40,
		);
		expect(alignOffset(heights, 1, "end", 60, { top: 5, bottom: 5 })).toBe(65);
		// Controls of the page over the top 30px: the middle is that of the rest.
		const room = { top: 30, bottom: 0 };
		expect(alignOffset(heights, 1, "start", 60, room)).toBe(-10);
		expect(alignOffset(heights, 1, "center", 60, room)).toBe(25);
		expect(alignOffset(heights, 1, "end", 60, room)).toBe(60);
		expect(resolveAlign(heights, 2, 100, 60)).toBe(null);
		expect(resolveAlign(heights, 2, 100, 60, room)).toBe("start");
		expect(resolveAlign(heights, 0, 0, 60)).toBe(null);
		expect(resolveAlign(heights, 0, 5, 60)).toBe("start");
		expect(resolveAlign(heights, 2, 70, 60)).toBe("end");
		expect(resolveAlign(heights, 1, 35, 60)).toBe(null);
		expect(resolveAlign(heights, 1, 0, 60)).toBe("start");
		expect(resolveAlign(heights, 1, 90, 60)).toBe("end");
	});
});
