import { describe, expect, it } from "vitest";
import "../blocks/schemas";
import { parseMarkdown, serializeHtml, serializeMarkdown } from "../markdown";
import { canSplitBefore } from "../markdown/sections";
import { backspaceAtStart, deleteAtEnd } from "../store/commands";
import { EditorStore } from "../store/store";
import { createBlock, listOrdinals } from "./schema";
import {
	readSticker,
	type StickerProps,
	stickerProps,
	turned,
} from "./sticker";

const sticker = (props: Partial<StickerProps> = {}) =>
	createBlock("sticker", { src: "/a.png", name: "猫", ...props });
const free = (props: Partial<StickerProps> = {}) =>
	sticker({ place: "free", x: 0.5, y: 0.1, ...props });
const item = (text: string) => createBlock("numbered", {}, [{ text }]);
const line = (text: string) => createBlock("paragraph", {}, [{ text }]);

describe("a sticker's props", () => {
	it("are in range whatever the document holds", () => {
		expect(
			readSticker({
				src: 1,
				width: 9,
				place: "free",
				x: Number.NaN,
				y: 1e9,
				rotate: 725,
				align: "url(x)",
				ratio: -1,
			}),
		).toMatchObject({
			src: "",
			width: 1,
			x: 0.5,
			y: 50,
			rotate: 5,
			align: undefined,
			ratio: undefined,
		});
		expect(turned(-270)).toBe(90);
		expect(turned(180)).toBe(180);
	});
	it("leave out what says nothing", () => {
		expect(stickerProps({ src: "/a", name: "", x: 0.2, behind: true })).toEqual(
			{
				src: "/a",
				name: "",
				width: 0.4,
				place: "line",
			},
		);
	});
});

describe("Markdown", () => {
	it("is a plain picture for others, and comes back whole", () => {
		for (const block of [
			sticker({ align: "right", ratio: 1.5, flip: true, name: '"引号" <a>' }),
			free({ rotate: -12.5, behind: true, width: 0.255, y: -0.3 }),
		]) {
			const md = serializeMarkdown([line("前"), block, line("后")]);
			const [, back] = parseMarkdown(md);
			expect(back.type).toBe("sticker");
			expect(back.props).toEqual(stickerProps(block.props));
		}
		expect(serializeMarkdown([sticker()]).trimEnd()).toBe(
			'<img src="/a.png" alt="猫" width="40%" data-sticker="line">',
		);
	});
	it("leaves other pictures, and tags with more in them, alone", () => {
		expect(parseMarkdown('<img src="/a.png" width="40%">')[0].type).toBe(
			"image",
		);
		expect(
			parseMarkdown('<img src="/a" data-sticker="line" onload="x()">')[0].type,
		).toBe("paragraph");
	});
});

describe("HTML", () => {
	it("keeps the place, and never runs what is in an address", () => {
		const html = serializeHtml([free({ rotate: 10, flip: true })]);
		expect(html).toContain("left: 50%; margin-top: 10%");
		expect(html).toContain("rotate(10deg) scaleX(-1)");
		expect(serializeHtml([sticker({ src: "javascript:x()" })])).toContain(
			'src="#"',
		);
	});
});

describe("a free sticker is not part of the text's order", () => {
	it("lists count on across it, but not in Markdown", () => {
		const blocks = [item("一"), free(), item("二")];
		expect(listOrdinals(blocks, true)).toEqual([1, 0, 2]);
		expect(serializeHtml(blocks)).toContain('<ol start="2">');
		expect(serializeMarkdown(blocks)).toContain("1. 二");
		expect(listOrdinals([item("一"), sticker(), item("二")], true)).toEqual([
			1, 0, 1,
		]);
	});
	it("no section of the preview starts beside it inside a list", () => {
		const blocks = [item("一"), free(), item("二"), line("三")];
		expect([1, 2, 3].map((i) => canSplitBefore(blocks, i))).toEqual([
			false,
			false,
			true,
		]);
	});
	it("paragraphs around it join", () => {
		const blocks = [line("一"), free(), line("二")];
		const store = new EditorStore(blocks);
		backspaceAtStart(store, blocks[2].id);
		expect(store.state.blocks.map((b) => b.content?.[0].text)).toEqual([
			"一二",
			undefined,
		]);
		store.undo();
		deleteAtEnd(store, blocks[0].id);
		expect(store.state.blocks).toHaveLength(2);
	});
});
