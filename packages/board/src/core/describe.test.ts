import { expect, it } from "vitest";
import { colorName, describe } from "./describe";
import { readBoard } from "./model";

it("knows the colors that people pick by their names", () => {
	const named = (...colors: string[]) => colors.map(colorName).join(" ");
	expect(
		named("#ffe27a", "#ffd0a3", "#ffc4d6", "#dccbff", "#b9e0ff", "#c5eeb0"),
	).toBe("yellow orange pink purple blue green");
	expect(named("#ff3b30", "#ffcc00", "#007aff", "#af52de", "#00c7be")).toBe(
		"red yellow blue purple cyan",
	);
	expect(named("#e7e7ea", "#fff", "#1c1c1e")).toBe("gray white black");
	expect(named("auto", "none")).toBe(" ");
});

it("tells what is there and what goes where, and strokes only all together", () => {
	const box = { x: 0, y: 0, w: 80, h: 80, fontSize: 16 };
	const ink = { type: "ink", ...box, points: "AAAgC8BA-_A" };
	const { elements } = readBoard({
		elements: [
			{ type: "sticky", id: "n", ...box, fill: "#ffe27a", text: "Buy\nmilk" },
			{ type: "shape", id: "s", ...box, kind: "ellipse", stroke: "#ff3b30" },
			{
				type: "image",
				id: "p",
				...box,
				src: "https://x.example/a.png",
				alt: "Cat",
			},
			{
				type: "line",
				id: "l",
				a: { x: 0, y: 0, to: "n" },
				b: { x: 9, y: 9, to: "s" },
				arrowEnd: true,
			},
			ink,
			{ ...ink, id: "2" },
			{ ...ink, id: "3", tool: "marker", color: "#ffcc00" },
		],
	});
	const said = describe(elements, { ids: true });
	expect(said.slice(0, 4)).toEqual([
		{ id: "n", text: "note (yellow): Buy\nmilk" },
		{ id: "s", text: "ellipse (red)" },
		{ id: "p", text: "picture: Cat" },
		{ id: "l", text: "arrow from note “Buy milk” to ellipse" },
	]);
	expect(said[4].id).toBeUndefined();
	expect(said[4].text).toContain(
		"3 strokes, 2 with a pen, 1 with a yellow marker",
	);
	expect(describe(elements)[0]).not.toHaveProperty("id");
});
