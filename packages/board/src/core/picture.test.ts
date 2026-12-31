import { expect, it } from "vitest";
import { pictureOf } from "./picture";

const read = (svg: string) => {
	const all = pictureOf(svg, "auto", { red: "#ff3b30", black: "auto" });
	if (typeof all === "string") throw new Error(all);
	return all;
};
const box = ({ points }: { points: { x: number; y: number }[] }) => {
	const xs = points.map(({ x }) => x);
	const ys = points.map(({ y }) => y);
	return [xs, ys].flatMap((all) =>
		[Math.min(...all), Math.max(...all)].map(
			(n) => Math.round(n * 10) / 10 + 0,
		),
	);
};

it("reads shapes, with what the groups around them say", () => {
	const [circle, line, rect] = read(`
		<svg viewBox="0 0 100 100"><!-- <circle r="9"/> -->
		<g fill="none" stroke="red" stroke-width="3">
			<circle cx="50" cy="40" r="10" fill="#abc"/><line x1="0" y1="0" x2="10" y2="5"/>
		</g>
		<rect x='10' y='20' width='30' height='10' rx='2' style="fill: rgb(255, 128, 0); opacity: .5"/></svg>`);
	expect(circle).toMatchObject({ color: "#ff3b30", fill: "#aabbcc", width: 3 });
	expect(box(circle)).toEqual([40, 60, 30, 50]);
	expect(line.fill).toBeUndefined();
	expect(rect).toMatchObject({ color: "none", fill: "#ff800080" });
	expect(box(rect)).toEqual([10, 40, 20, 30]);
});

it("turns and repeats, as petals are", () => {
	const all =
		read(`<defs><g id="p"><path d="M50 50 Q40 30 50 10 Q60 30 50 50Z" fill="hsl(0,100%,50%)"/></g></defs>
		<use href="#p"/><use href="#p" transform="rotate(90 50 50)"/><use xlink:href="#p" x="5" transform="scale(2)"/>`);
	expect(all.map(box)).toEqual([
		[45, 55, 10, 50],
		[50, 90, 45, 55],
		[100, 120, 20, 100],
	]);
	expect(all[0].fill).toBe("#ff0000");
	expect(all[2].width).toBe(4);
});

it("makes the best of what is not quite right", () => {
	// Never closed, a gradient, a color nobody knows, and no color at all.
	const all =
		read(`<linearGradient id="g"><stop offset="0" stop-color="#111111"/><stop offset="1" stop-color="#ffcc00"/></linearGradient>
		<g><path d="M0 0H10V10Z" fill="url(#g)"><path d="M0 0H10V10Z" fill="unheard"/><path d="M0 0L9 9"/><path d="oops" fill="red"/>`);
	expect(all.map(({ color, fill }) => [color, fill])).toEqual([
		["none", "#ffcc00"],
		["none", "auto"],
		["auto", undefined],
	]);
	expect(pictureOf("a flower", "auto")).toContain("nothing to be seen");
	expect(pictureOf('<path d="oops"/>', "auto")).toContain("cannot be read");
	expect(pictureOf('<circle r="5"/>'.repeat(400), "auto")).toContain(
		"more than",
	);
	// Nothing that goes on for ever.
	expect(pictureOf('<g id="a"><use href="#a"/></g>', "auto")).toContain(
		"nothing",
	);
});

it("shows a line that has only a width, and leaves out the paper", () => {
	const all =
		read(`<svg viewBox="0 0 200 200"><rect width="100%" height="100%" fill="white"/>
		<rect width="100" height="100" fill="white"/><g fill="none" stroke-width="3"><path d="M0 0L9 9"/></g>
		<circle r="5" fill="none"/></svg>`);
	expect(all.map(({ color, fill }) => [color, fill])).toEqual([
		["none", "#ffffff"],
		["auto", undefined],
	]);
});
