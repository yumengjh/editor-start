import { describe, expect, it } from "vitest";
import { parseInline, serializeInline } from "../../folio/src/markdown/inline";
import {
	parseStyleCss,
	runsToHtml,
	styleCss,
} from "../../folio/src/model/inline";
import { installPlugin } from "../../folio/src/plugin";
import { fontOf, fontStack, fontStyle, mergeFont } from "./fonts";
import { wordSizes } from "./styles";

describe("fonts", () => {
	it("mean nothing to an editor without the plugin, which is as it was", () => {
		const css = "color: red; font-family: 仿宋";
		expect(parseStyleCss(css)).toEqual({ color: "red" });
		installPlugin({ name: "fonts", textStyles: [fontStyle] });
		expect(parseStyleCss(css)).toEqual({ color: "red", "x-font": "仿宋" });
	});
	it("are stored by name and drawn by what each system has", () => {
		const stack = fontStack("Times New Roman, 仿宋");
		expect(stack).toMatch(/^Times New Roman, .*仿宋, FangSong, .*, serif$/);
		expect(stack).toContain("STFangsong");
		expect(fontOf(stack)).toBe("Times New Roman, 仿宋");
		for (const name of ["宋体", "黑体", "Arial", "Arial, 楷体", "方正小标宋"])
			expect(fontOf(fontStack(name))).toBe(name);
	});
	it("are the same font under another name", () => {
		expect(fontOf("FangSong_GB2312")).toBe("仿宋");
		expect(fontOf('"STKaiti", serif')).toBe("楷体");
		expect(fontOf("Calibri, 'SimSun'")).toBe("Calibri, 宋体");
	});
	it("leave Chinese as it was when only a Latin one is chosen", () => {
		expect(fontStack("Arial")).toMatch(/var\(--fo-cjk, sans-serif\)$/);
		expect(mergeFont("仿宋", "Arial")).toBe("Arial, 仿宋");
		expect(mergeFont("Georgia, 仿宋", "Arial")).toBe("Arial, 仿宋");
		expect(mergeFont("Arial, 仿宋", "黑体")).toBe("黑体");
		expect(mergeFont("Arial, 仿宋", undefined)).toBeUndefined();
	});
	it("are not guessed from the fonts of the page", () => {
		expect(
			fontOf('-apple-system, "Segoe UI", "Microsoft YaHei", Arial', true),
		).toBeUndefined();
		expect(fontOf(fontStack("仿宋"), true)).toBe("仿宋");
		const latin = fontStack("Arial").replace(
			/var.*/,
			'-apple-system, "Microsoft YaHei"',
		);
		expect(fontOf(latin, true)).toBe("Arial");
	});
	it("stay in Markdown and HTML, with the short name in Markdown", () => {
		const runs = [
			{
				text: "a",
				marks: { "x-font": "Times New Roman, 仿宋", size: "18.67px" },
			},
			{ text: "b" },
		];
		const markdown = serializeInline(runs);
		expect(markdown).toBe(
			'<span style="font-family: Times New Roman, 仿宋; font-size: 18.67px">a</span>b',
		);
		expect(parseInline(markdown)).toEqual(runs);
		const css = styleCss(runs[0].marks);
		expect(parseStyleCss(css)).toEqual(runs[0].marks);
		expect(runsToHtml(runs)).toContain("STFangsong");
	});
	it("bring nothing but names", () => {
		for (const bad of [
			"x;color:red",
			'a"onload="x',
			"url(x)",
			"</style>",
			"1x",
		]) {
			expect(fontStack(bad)).toBe("");
			expect(styleCss({ "x-font": bad } as object)).toBe("");
		}
	});
	it("have the sizes of Word", () => {
		const sizes = wordSizes(true)
			.slice(-4)
			.map(({ size }) => size);
		expect(sizes).toEqual([18.67, 16, 14, 12]);
	});
});
