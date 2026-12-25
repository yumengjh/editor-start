import { describe, expect, it } from "vitest";
import { type Body, Slide, squeeze } from "./squeeze";

const card = (top: number, height = 50, left = 0): Body => ({
	left,
	top,
	width: 100,
	height,
});
const at = { start: 0, gap: 10 };
const clear = (bodies: Body[], tops: number[]) =>
	bodies.every((a, i) =>
		bodies.every(
			(b, j) =>
				i === j ||
				a.left >= b.left + b.width ||
				b.left >= a.left + a.width ||
				tops[i] >= tops[j] + b.height + 10 ||
				tops[j] >= tops[i] + a.height + 10,
		),
	);

describe("squeeze", () => {
	it("leaves them alone where there is room", () => {
		expect(squeeze([card(0), card(100), card(200)], at)).toEqual([0, 100, 200]);
	});

	it("keeps the current one at its place, and moves the others up and down", () => {
		const bodies = [card(80), card(100), card(110), card(300)];
		expect(squeeze(bodies, { ...at, current: 1 })).toEqual([40, 100, 160, 300]);
	});

	it("moves all down when there is no room at the top", () => {
		const bodies = [card(0), card(10), card(20)];
		expect(squeeze(bodies, { ...at, current: 2 })).toEqual([0, 60, 120]);
	});

	it("pushes those that touch the one in the hand, and those that touch them", () => {
		const row = [card(100), card(160), card(220)];
		const hold = (top: number) =>
			squeeze([card(top), ...row], { ...at, held: 0 });
		expect(hold(400)).toEqual([400, 100, 160, 220]);
		expect(hold(250)).toEqual([250, 70, 130, 190]);
		// Past the middle of one that one changes sides.
		expect(hold(210)).toEqual([210, 90, 150, 270]);
	});

	it("puts below it what has no room above it", () => {
		expect(squeeze([card(70), card(0), card(20)], { ...at, held: 0 })).toEqual([
			70, 0, 130,
		]);
	});

	it("does not move what is elsewhere, and the current one stays there", () => {
		const bodies = [card(100, 50, -300), card(100), card(110)];
		expect(squeeze(bodies, { ...at, held: 0, current: 2 })).toEqual([
			100, 50, 110,
		]);
	});

	it("never leaves one over another, whatever is in the hand", () => {
		let seed = 7;
		const random = (most: number) => {
			seed = (seed * 16807) % 2147483647;
			return seed % most;
		};
		for (let round = 0; round < 2000; round++) {
			const bodies = Array.from({ length: 1 + random(8) }, () =>
				card(random(500), 30 + random(120), random(3) ? 0 : -random(300)),
			);
			const held = random(2) ? random(bodies.length) : -1;
			const current = random(bodies.length);
			const tops = squeeze(bodies, { ...at, held, current });
			expect(clear(bodies, tops)).toBe(true);
			if (held >= 0) expect(tops[held]).toBe(bodies[held].top);
		}
	});
});

describe("Slide", () => {
	it("goes along with what pushes it, and far away on a spring", () => {
		const slide = new Slide(0);
		slide.aim(10, false);
		expect(slide.at).toBe(10);
		slide.aim(110, false);
		expect(slide.at).toBe(10);
		let steps = 0;
		let most = 0;
		while (slide.step(16) && steps < 100) {
			steps++;
			most = Math.max(most, slide.at);
		}
		expect(slide.at).toBe(110);
		expect(steps).toBeLessThan(30);
		expect(most).toBeLessThan(113);
		slide.aim(0, true);
		expect(slide.at).toBe(0);
	});
});
