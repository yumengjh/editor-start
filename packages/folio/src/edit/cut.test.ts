import { describe, expect, it } from "vitest";
import { cutOf } from "./cut";
import { edit } from "./edit";
import { isNameless } from "./names";

const size = { width: 400, height: 200 };
const none = { turns: 0, flip: false };

describe("what an agent cuts from a picture", () => {
	it("is in percent of what is seen, up to the edge without a size", () => {
		expect(cutOf(size, { left: 25, top: 10, width: 50, height: 50 })).toEqual({
			x: 100,
			y: 20,
			width: 200,
			height: 100,
			...none,
		});
		expect(cutOf(size, { left: 75, width: 90 })).toMatchObject({
			x: 300,
			width: 100,
			height: 200,
		});
	});

	it("has a shape around the middle of the part, inside the picture", () => {
		expect(cutOf(size, { ratio: "1:1" })).toMatchObject({
			x: 100,
			y: 0,
			width: 200,
			height: 200,
		});
		// All of the part is in it, and it does not go over the edge.
		expect(
			cutOf(size, { left: 80, top: 0, width: 20, height: 25, ratio: "1:1" }),
		).toMatchObject({ x: 320, y: 0, width: 80, height: 80 });
		expect(cutOf(size, { ratio: "4 x 3" })).toMatchObject({ width: 267 });
	});

	it("is turned after that: the shape is that of what comes out", () => {
		expect(cutOf(size, { ratio: "1:2", turn: 90 })).toEqual({
			x: 0,
			y: 0,
			...size,
			turns: 1,
			flip: false,
		});
		expect(cutOf(size, { turn: 270, flip: true })).toMatchObject({
			turns: 3,
			flip: true,
		});
	});

	it("says what is wrong", () => {
		for (const [cut, words] of [
			[{}, "whole picture"],
			[{ left: 0, width: 100, ratio: "2:1" }, "whole picture"],
			[{ turn: 45 }, "`turn`"],
			[{ ratio: "wide" }, "`ratio`"],
			[{ ratio: "1:0" }, "`ratio`"],
			[{ left: 100 }, "0 × 200"],
			[{ width: 1 }, "in percent"],
		] as const)
			expect(cutOf(size, cut), JSON.stringify(cut)).toEqual({
				wrong: expect.stringContaining(words),
			});
	});

	it("takes the place of the picture that was there", () => {
		const image = {
			id: "i",
			type: "image",
			props: { src: "yueditor:file/i", alt: "猫", width: 0.5, align: "right" },
		};
		const text = { id: "p", type: "paragraph", props: {}, content: [] };
		const src = "data:image/webp;base64,AAAA";
		expect(
			edit([image, text], [{ do: "picture", picture: "i", src }]),
		).toMatchObject({
			blocks: [{ ...image, props: { ...image.props, src } }, 1],
		});
		expect(edit([image, text], [{ do: "picture", picture: "p", src }])).toEqual(
			{ wrong: "p is not a picture." },
		);
	});
});

describe("the name of a sticker", () => {
	it("says nothing when no person gave it", () => {
		for (const name of [
			"",
			"  ",
			"IMG_2034",
			"IMG_2034.webp",
			"DSC00123",
			"image (3)",
			"Screenshot 2026-12-27 at 10.20.30",
			"mmexport1735280000000",
			"微信图片_20261227102030",
			"屏幕截图 2026-12-27",
			"贴纸 3",
			"3f2a9c1e-7b64-4f0a-9d3e-1c2b3a4d5e6f",
			"d41d8cd98f00b204e9800998ecf8427e",
			"1735280000",
			"未命名",
		])
			expect(isNameless(name), name).toBe(true);
	});

	it("says something in a few letters as well", () => {
		for (const name of [
			"鱼",
			"小鱼",
			"困了",
			"cat",
			"OK",
			"face",
			"bad",
			"图片里的猫",
			"表情包：开心",
			"new year",
			"image of a cat",
			"2027 新年快乐",
			"6",
			"666",
		])
			expect(isNameless(name), name).toBe(name === "6" || name === "666");
	});
});
