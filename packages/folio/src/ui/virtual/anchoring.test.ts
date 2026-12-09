import { describe, expect, it } from "vitest";
import { AnchorTracker, captureAnchor, resolveAnchor } from "./anchoring";
import { FenwickHeights } from "./fenwick";

function list(keys: string[], heights: number[]) {
	return {
		keys,
		heights: new FenwickHeights(heights),
		keyOf(index: number) {
			return this.keys[index];
		},
		indexOfKey(key: string | number) {
			return typeof key === "string" ? this.keys.indexOf(key) : -1;
		},
	};
}

const unchanged = (top: number) => top;

describe("scroll anchors", () => {
	it("captures positions inside items, before the list, and in empty lists", () => {
		const heights = new FenwickHeights([10, 20, 30]);
		expect(captureAnchor(heights, 10)).toEqual({
			index: 1,
			offset: 0,
			fallbacks: [],
		});
		expect(captureAnchor(heights, -12)).toEqual({
			index: 0,
			offset: -12,
			fallbacks: [],
		});
		expect(captureAnchor(new FenwickHeights(), 12)).toBe(null);
	});

	it("corrects upstream resizing and follows keyed items after insertion", () => {
		const model = list(["a", "b", "c", "d"], [20, 30, 40, 50]);
		const tracker = new AnchorTracker();
		let scrollTop = 156;
		const listTop = 100;
		const write = (top: number) => {
			scrollTop = top;
			return top;
		};
		tracker.observe(scrollTop, listTop, model);
		expect(tracker.current?.key).toBe("c");
		expect(tracker.current?.offset).toBe(6);
		model.heights.set(0, 33);
		expect(tracker.sync(scrollTop, listTop, 50, model, write)).toBe(true);
		expect(scrollTop).toBe(169);

		model.keys.unshift("new");
		model.heights.insert(0, [17]);
		expect(tracker.sync(scrollTop, listTop, 50, model, write)).toBe(true);
		expect(scrollTop).toBe(186);
		expect(tracker.current?.index).toBe(3);
		expect(tracker.current?.offset).toBe(6);
	});

	it("preserves the nearest surviving neighbour's position after deletion", () => {
		const old = list(["a", "b", "c", "d", "e"], [10, 10, 10, 10, 10]);
		const anchor = captureAnchor(old.heights, 25, old);
		if (!anchor) throw new Error("expected an anchor");
		const next = list(["a", "b", "d", "e"], [20, 10, 10, 10]);
		expect(resolveAnchor(next.heights, anchor, next)).toBe(25);
		const previous = list(["a", "b", "e"], [20, 10, 10]);
		expect(resolveAnchor(previous.heights, anchor, previous)).toBe(35);
		const replaced = list(["x", "y"], [12, 3]);
		expect(resolveAnchor(replaced.heights, anchor, replaced)).toBe(15);
		expect(resolveAnchor(new FenwickHeights(), anchor)).toBe(0);
	});

	it("accumulates fractional corrections and keeps unobserved user motion", () => {
		const model = list(["a", "b", "c"], [20, 20, 80]);
		const tracker = new AnchorTracker();
		tracker.observe(45, 0, model);
		model.heights.set(0, 20.5);
		expect(tracker.sync(45, 0, 40, model, unchanged)).toBe(false);
		tracker.observe(45, 0, model);
		model.heights.set(0, 21.25);
		let written = 0;
		expect(
			tracker.sync(47, 0, 40, model, (top) => {
				written = top;
				return Math.round(top);
			}),
		).toBe(true);
		expect(written).toBe(48.25);
		expect(tracker.current?.offset).toBe(7);
	});
});

describe("imperative scroll settling", () => {
	it("follows the target key through measurement and its own scroll echo", () => {
		const keys = ["a", "b", "c", "d", "e", "f"];
		const model = list(keys, [20, 20, 20, 20, 20, 20]);
		const tracker = new AnchorTracker();
		let scrollTop = 100;
		const listTop = 100;
		const write = (top: number) => {
			scrollTop = top;
			return top;
		};
		tracker.scrollTo(4, "end", model);
		tracker.observe(scrollTop, listTop, model);
		expect(tracker.sync(scrollTop, listTop, 60, model, write)).toBe(true);
		expect(scrollTop).toBe(140);
		tracker.observe(scrollTop, listTop, model);
		expect(tracker.scrolling).toBe(true);

		model.heights.set(0, 35);
		model.heights.set(4, 30);
		model.keys.unshift("new");
		model.heights.insert(0, [10]);
		expect(tracker.sync(scrollTop, listTop, 60, model, write)).toBe(true);
		expect(scrollTop).toBe(175);
		expect(tracker.sync(scrollTop, listTop, 60, model, write)).toBe(false);
		expect(tracker.scrolling).toBe(false);
	});

	it("keeps the aligned row in place through later resizes until the user scrolls", () => {
		const model = list(["a", "b", "c", "d", "e"], [80, 80, 80, 80, 80]);
		const tracker = new AnchorTracker();
		let scrollTop = 100;
		const write = (top: number) => {
			scrollTop = top;
			return top;
		};
		tracker.finishScroll("d", scrollTop, 0, model, -140);
		model.heights.set(2, 180);
		expect(tracker.sync(scrollTop, 0, 200, model, write)).toBe(true);
		expect(scrollTop).toBe(200);

		tracker.observe(scrollTop, 0, model);
		model.heights.set(2, 200);
		expect(tracker.sync(scrollTop, 0, 200, model, write)).toBe(true);
		expect(scrollTop).toBe(220);

		tracker.observe(20, 0, model);
		model.heights.set(2, 240);
		expect(tracker.sync(20, 0, 200, model, unchanged)).toBe(false);
	});

	it("keeps a revealed row in place when the indexed heights lag the DOM", () => {
		const model = list(["a", "b", "c", "d", "e"], [80, 80, 80, 80, 80]);
		const tracker = new AnchorTracker();
		// Row c has grown by 100 px in the DOM, but the index still has its old height.
		tracker.finishScroll("d", 200, 0, model, -140);
		model.heights.set(2, 180);
		expect(tracker.sync(200, 0, 200, model, unchanged)).toBe(false);
	});

	it("leaves an already visible automatic target in place", () => {
		const model = list(["a", "b", "c", "d"], [20, 100, 20, 20]);
		const tracker = new AnchorTracker();
		tracker.observe(40, 0, model);
		model.heights.set(0, 30);
		tracker.scrollTo(1, "auto", model);
		expect(tracker.sync(40, 0, 60, model, unchanged)).toBe(false);
		expect(tracker.scrolling).toBe(false);
		expect(tracker.current?.offset).toBe(10);
	});

	it("stops on user input, target deletion, or reset", () => {
		const model = list(["a", "b", "c", "d"], [20, 20, 20, 20]);
		const tracker = new AnchorTracker();
		tracker.observe(0, 0, model);
		tracker.scrollTo(3, "start", model);
		tracker.observe(30, 0, model);
		expect(tracker.scrolling).toBe(false);
		expect(tracker.current?.key).toBe("b");
		tracker.scrollTo(3, "start", model);
		model.keys.pop();
		model.heights.remove(3, 1);
		expect(tracker.sync(30, 0, 30, model, unchanged)).toBe(false);
		expect(tracker.scrolling).toBe(false);
		tracker.scrollTo(2, "center", model);
		tracker.reset();
		expect(tracker.scrolling).toBe(false);
		expect(tracker.current).toBe(null);
	});

	it("stops retrying at the scroll limit and anchors to the actual position", () => {
		const model = list(["a", "b", "c"], [80, 80, 80]);
		const tracker = new AnchorTracker({ maxAttempts: 2 });
		tracker.scrollTo(2, "start", model);
		const clamp = (top: number) => Math.min(top, 100);
		expect(tracker.sync(0, 0, 140, model, clamp)).toBe(true);
		expect(tracker.scrolling).toBe(true);
		expect(tracker.current?.key).toBe("b");
		expect(tracker.current?.offset).toBe(20);
		expect(tracker.sync(100, 0, 140, model, clamp)).toBe(true);
		expect(tracker.scrolling).toBe(false);
		expect(tracker.sync(100, 0, 140, model, clamp)).toBe(false);
	});
});
