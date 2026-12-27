import { describe, expect, it } from "vitest";
import { createTranslator } from "../../i18n";
import type { Block } from "../../model/types";
import { diffBlock } from "../../versions/inlineDiff";
import { propBadges } from "./DiffBlocks";

const t = createTranslator({ locale: "zh" });
const said = (type: string, was: Block["props"], is: Block["props"]) => {
	const [before, after] = [was, is].map((props) => ({ id: "a", type, props }));
	return propBadges(diffBlock(before, after), before, after, t);
};

describe("what is said about properties that changed", () => {
	it("is in words, for pictures and stickers", () => {
		expect(said("image", {}, { width: 40, align: "right" }).sort()).toEqual([
			"宽度: 无 → 40%",
			"对齐: 无 → 右对齐",
		]);
		expect(
			said(
				"sticker",
				{ width: 0.4, place: "line" },
				{ width: 0.25, place: "free", rotate: 12, flip: true },
			).sort(),
		).toEqual(
			[
				"宽度: 40% → 25%",
				"摆放: 独占一行 → 自由摆放",
				"角度: 0° → 12°",
				"左右翻转: ✗ → ✓",
			].sort(),
		);
	});
});
