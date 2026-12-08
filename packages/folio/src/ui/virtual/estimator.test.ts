import { describe, expect, it } from "vitest";
import {
	charsPerLine,
	HeightEstimator,
	textUnits,
	visualLines,
} from "./estimator";

const layout = { width: 100, unitWidth: 10 };

describe("HeightEstimator", () => {
	it("counts wide characters and combines wrapping with hard lines", () => {
		expect(textUnits("A中한🙂é")).toBe(8);
		expect(textUnits("")).toBe(0);
		expect(charsPerLine(layout)).toBe(10);
		expect(charsPerLine({ width: 0 })).toBe(1);
		expect(visualLines({ type: "text", units: 0 }, layout)).toBe(1);
		expect(visualLines({ type: "text", units: 20 }, layout)).toBe(2);
		expect(visualLines({ type: "text", units: 21, lines: 2 }, layout)).toBe(3);
		expect(visualLines({ type: "code", units: 21, lines: 5 }, layout)).toBe(5);
	});

	it("learns the base and extra-line height independently by type", () => {
		const estimator = new HeightEstimator({ layout });
		for (let i = 0; i < 256; i++) {
			estimator.learn({ type: "paragraph", units: 5 }, 20);
			estimator.learn({ type: "paragraph", units: 25 }, 44);
		}
		const model = estimator.model("paragraph");
		expect(model.base).toBeCloseTo(20, 0);
		expect(model.lineHeight).toBeCloseTo(12, 0);
		expect(estimator.estimate({ type: "paragraph" })).toBeCloseTo(32, 0);
		const shorter = { type: "paragraph", units: 15 };
		expect(estimator.estimate(shorter)).toBeCloseTo(32, 0);
		expect(estimator.model("heading").samples).toBe(0);
	});

	it("adapts to recent measurements and ignores invalid reports", () => {
		const estimator = new HeightEstimator({
			layout,
			defaultHeight: 20,
			priorWeight: 1,
			memory: 1,
		});
		const block = { type: "embeds" };
		estimator.learn(block, 100);
		expect(estimator.estimate(block)).toBe(60);
		estimator.learn(block, 40);
		estimator.learn(block, Infinity);
		estimator.learn(block, -1);
		estimator.learn(block, NaN);
		expect(estimator.estimate(block)).toBe(30);
		expect(estimator.model(block.type).samples).toBe(1);
		estimator.learn(block, 0);
		expect(estimator.estimate(block)).toBe(10);
	});

	it("rescales learned models and measurements across layout changes", () => {
		const estimator = new HeightEstimator({
			layout,
			priors: { paragraph: { height: 20, lineHeight: 10 } },
		});
		const text = { type: "paragraph", units: 25 };
		estimator.learn({ ...text, units: 5 }, 20);
		estimator.learn(text, 40);
		const noChange = estimator.setLayout({ ...layout });
		expect(noChange(text, 44)).toBe(44);
		expect(estimator.model(text.type).samples).toBeGreaterThan(0);
		expect(estimator.estimate(text)).toBeCloseTo(40);

		const narrower = estimator.setLayout({ width: 50, unitWidth: 10 });
		expect(estimator.estimate(text)).toBeCloseTo(60);
		expect(narrower(text, 44)).toBeCloseTo(64);
		expect(estimator.model(text.type).samples).toBe(0);

		const largerFont = estimator.setLayout({ width: 100, unitWidth: 20 });
		expect(estimator.estimate(text)).toBeCloseTo(120);
		expect(largerFont(text, 64)).toBeCloseTo(128);
		expect(estimator.estimate({ type: "unseen", units: 1 })).toBe(64);
		expect(largerFont({ type: "rule" }, 6)).toBe(6);
		expect(largerFont(text, Infinity)).toBe(0);
	});

	it("scales media using its aspect and retains learned chrome", () => {
		const estimator = new HeightEstimator({ layout, priorWeight: 1 });
		const image = { type: "image", aspect: 0.5 };
		const unknownImage = { type: image.type };
		expect(estimator.estimate(image)).toBe(50);
		estimator.learn(image, 70);
		expect(estimator.estimate(image)).toBe(60);
		expect(estimator.estimate(unknownImage)).toBe(51);
		const wider = estimator.setLayout({ width: 200, unitWidth: 15 });
		expect(estimator.estimate(image)).toBe(110);
		expect(estimator.estimate(unknownImage)).toBe(101);
		expect(wider(image, 70)).toBe(120);
	});
});
