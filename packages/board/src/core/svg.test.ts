import { expect, it } from "vitest";
import { boardToSvg } from "../render";
import { readBoard } from "./model";
import { packPoints } from "./points";

const ink = (id: string, tool: string, color = "auto") => ({
	type: "ink",
	id,
	tool,
	color,
	x: 0,
	y: 0,
	w: 100,
	h: 50,
	nw: 800,
	nh: 400,
	size: 32,
	points: packPoints([
		{ x: 0, y: 0, p: 0.5 },
		{ x: 400, y: 300, p: 0.6 },
		{ x: 800, y: 100, p: 0.5 },
	]),
});

it("draws every kind of element without a browser", () => {
	const svg = boardToSvg(
		readBoard({
			elements: [
				ink("1", "pen"),
				ink("2", "marker", "#ffcc00"),
				ink("3", "pencil", "#ff3b30"),
				{
					type: "shape",
					id: "s",
					kind: "star",
					x: 200,
					y: 0,
					text: "Hi",
					dash: true,
				},
				{ type: "sticky", id: "n", x: 0, y: 200, text: "Note", rotation: 10 },
				{ type: "text", id: "t", x: 300, y: 300, text: "Text" },
				{ type: "image", id: "i", x: 400, y: 0, src: "/a.png", alt: "A" },
				{
					type: "line",
					id: "l",
					a: { x: 0, y: 0, to: "s", side: 3 },
					b: { x: 0, y: 0, to: "n", side: 0 },
					route: "curved",
					arrowEnd: true,
				},
			],
		}),
	);
	expect(svg).toMatch(/^<svg [^>]*viewBox="[-\d. ]+"[^>]*>.*<\/svg>$/s);
	expect(svg).not.toMatch(/NaN|Infinity|undefined|auto"/);
	for (const part of [
		">Hi<",
		">Note<",
		">Text<",
		'href="/a.png"',
		"<pattern",
		"stroke-dasharray",
		'stroke="#ffcc00"',
	])
		expect(svg).toContain(part);
	// Every reference points at something in the same picture.
	for (const [, id] of svg.matchAll(/url\(#([^)]+)\)/g))
		expect(svg).toContain(`id="${id}"`);
});

it("escapes text, addresses and options", () => {
	const svg = boardToSvg(
		readBoard({
			elements: [
				{
					type: "sticky",
					id: "n",
					text: `</text><script>alert("x")</script>&\u0001`,
				},
				{ type: "image", id: "i", src: 'https://a.b/"onload="x&y', alt: "<b>" },
			],
		}),
		{ title: "<t>", ink: '"><x', background: '"><y', className: '"z' },
	);
	expect(svg).not.toContain("<script");
	expect(svg).not.toMatch(/<(x|y|b|t)>/);
	expect(svg).not.toContain('"onload=');
	expect(svg).not.toContain("\u0001");
	expect(svg).toContain("&lt;/text&gt;");
	expect(svg.match(/"/g)?.length).toSatisfy((n: number) => n % 2 === 0);
});

it("passes the ink color on, so a page's theme can set it", () => {
	const board = readBoard({ elements: [ink("1", "pen")] });
	expect(boardToSvg(board, { ink: "currentColor" })).toContain(
		'fill="currentColor"',
	);
	expect(boardToSvg({ elements: [] })).toContain('viewBox="-24 -24 368 228"');
});
