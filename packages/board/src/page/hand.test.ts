import { beforeAll, expect, it } from "vitest";
import {
	installPlugin,
	parseMarkdown,
	serializeHtml,
	serializeMarkdown,
} from "../../../folio/src/core";
import { edit, styleFields } from "../../../folio/src/edit";
import { pageInkReader } from "../reader";
import { drawHand, readHand } from "./hand";

beforeAll(() => installPlugin(pageInkReader));

const look = (markdown: string, as: object) => {
	const blocks = parseMarkdown(markdown);
	const made = edit(blocks, [
		{ do: "look", look: blocks.map(({ id }) => id), as },
	]);
	if ("wrong" in made) throw new Error(made.wrong);
	return made.blocks.map((it) => (typeof it === "number" ? blocks[it] : it));
};

it("reads a kind with a color, and nothing else", () => {
	expect(readHand(" Circle  BLUE ")).toEqual({ kind: "circle", color: "blue" });
	expect(readHand("highlight")).toEqual({ kind: "highlight", color: "yellow" });
	for (const no of ["", "square", "circle pink", "circle red red", "red"])
		expect(readHand(no)).toBeUndefined();
	expect(drawHand("url(x)")).toEqual({});
});

it("an agent sets it on words and takes it away", () => {
	expect(Object.keys(styleFields())).toContain("by_hand");
	const made = look("周五之前交，**周六**也行。", {
		text: "周五之前",
		by_hand: "circle",
	});
	const markdown = serializeMarkdown(made);
	expect(markdown).toBe(
		'<span style="--hand: circle red">周五之前</span>交，**周六**也行。\n',
	);
	expect(serializeMarkdown(parseMarkdown(markdown))).toBe(markdown);
	expect(serializeMarkdown(look(markdown, { by_hand: "none" }))).toBe(
		"周五之前交，**周六**也行。\n",
	);
	expect(() => look("字", { by_hand: "box" })).toThrow("by_hand");
	expect(() => look("---", { by_hand: "circle" })).toThrow("by_hand");
});

it("is one drawing around words of which some are bold, and needs no stylesheet", () => {
	const html = serializeHtml(
		look("在**周五**之前交", { text: "在周五之前", by_hand: "circle blue" }),
	);
	expect(html.match(/data-fo-joined/g)).toHaveLength(1);
	expect(html).toMatch(
		/<span data-fo-joined="" style="--hand: circle blue; background-image: url\(data:image\/svg\+xml,[^"<> ]+\); [^"]+box-decoration-break: clone">在<strong>周五<\/strong>之前<\/span>交/,
	);
});

it("draws nothing that a document brings itself", () => {
	const html = serializeHtml(
		parseMarkdown(
			'<span style="--hand: url(https://x.example/a.png)">a</span><span style="background-image: url(data:image/svg+xml,x)">b</span>',
		),
	);
	expect(html).not.toContain("url(");
});
