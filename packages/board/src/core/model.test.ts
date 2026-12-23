import { expect, it } from "vitest";
import { readBoard, safeImageUrl } from "./model";

it("returns an empty board for anything that is not one", () => {
	for (const value of [null, undefined, 3, "x", [], { elements: "no" }])
		expect(readBoard(value)).toEqual({ version: 1, elements: [] });
});

it("drops elements it cannot read and repeats of an id", () => {
	const { elements } = readBoard({
		elements: [
			null,
			7,
			{ type: "video", id: "v" },
			{ type: "ink", id: "no-points" },
			{ type: "line", id: "no-ends" },
			{ type: "sticky", id: "a", x: 1, y: 2, w: 3, h: 4, text: "one" },
			{ type: "text", id: "a", text: "two" },
			{ type: "image", id: "i", src: "javascript:alert(1)" },
			{ type: "sticky", text: "no id" },
		],
	});
	expect(elements).toHaveLength(2);
	expect(elements[0]).toMatchObject({ id: "a", type: "sticky", text: "one" });
	expect(elements[1].id).toMatch(/\w/);
});

it("replaces bad values and drops unknown fields", () => {
	const [shape] = readBoard({
		background: "url(evil)",
		elements: [
			{
				type: "shape",
				id: "s",
				x: Number.NaN,
				y: Number.POSITIVE_INFINITY,
				w: -5,
				h: "10",
				kind: "__proto__",
				fill: '#fff" onload="alert(1)',
				stroke: "url(#x)",
				strokeWidth: 1e9,
				text: { toString: "x" },
				fontSize: 0,
				align: "justify",
				textColor: "red",
				onclick: "x",
			},
		],
	}).elements;
	expect(shape).toEqual({
		type: "shape",
		id: "s",
		x: 0,
		y: 0,
		w: 0.01,
		h: 100,
		kind: "rounded",
		fill: "none",
		stroke: "auto",
		strokeWidth: 500,
		text: "",
		fontSize: 1,
		textColor: "auto",
	});
	expect(readBoard({ background: "url(evil)" }).background).toBe("dots");
});

it("reads back what it returned, unchanged", () => {
	const once = readBoard({
		background: "grid",
		elements: [
			{
				type: "sticky",
				id: "a",
				x: 1,
				y: 2,
				w: 3,
				h: 4,
				rotation: 370,
				bold: true,
			},
			{
				type: "line",
				id: "l",
				a: { x: 0, y: 0, to: "a", side: 9 },
				b: { x: 5, y: 5 },
				arrowEnd: true,
			},
			{ type: "ink", id: "i", points: "AAA", w: 10, h: 10 },
			{ type: "text", id: "t", text: "hi", wrap: true },
			{ type: "image", id: "p", src: "/a.png", alt: "a" },
		],
	});
	expect(once.elements).toHaveLength(5);
	expect(once.elements[0]).toMatchObject({ rotation: 10 });
	expect(readBoard(JSON.parse(JSON.stringify(once)))).toEqual(once);
});

it("only accepts addresses that load a picture", () => {
	for (const good of [
		"https://a.b/c.png",
		"/a.png",
		"a.png?x=1:2",
		"blob:https://a.b/1",
		"data:image/png;base64,AAAA",
	])
		expect(safeImageUrl(good)).toBe(good);
	for (const bad of [
		"javascript:alert(1)",
		" JavaScript:alert(1)",
		"java\nscript:alert(1)",
		"data:text/html,<script>",
		"file:///etc/passwd",
		4,
	])
		expect(safeImageUrl(bad)).toBe("");
});
