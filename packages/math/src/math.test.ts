import { beforeAll, describe, expect, it } from "vitest";
import {
	installPlugin,
	parseInline,
	parseMarkdown,
	type Run,
	serializeHtml,
	serializeInline,
	serializeMarkdown,
} from "../../folio/src/core";
import { looksLikeMarkdown } from "../../folio/src/dom/pasteText";
import { mathError, mathHtml } from "./engine";
import { mathReader } from "./reader";

const X = (text: string): Run => ({
	text,
	marks: { "x-math": true } as Run["marks"],
});

beforeAll(() => installPlugin(mathReader as never));

const formulas = (md: string) =>
	parseInline(md)
		.filter(({ marks }) => (marks as Record<string, unknown>)?.["x-math"])
		.map(({ text }) => text);

describe("inside a text", () => {
	it.each([
		["其中$x^2$是平方", ["x^2"]],
		["$a$ 和 $b$", ["a", "b"]],
		["a \\(n+1\\) b", ["n+1"]],
		["so $$\\sum x$$ it is", ["\\sum x"]],
		["$\\text{长度}=3$", ["\\text{长度}=3"]],
		["$5$", ["5"]],
		["**粗 $x$ 体**", ["x"]],
		["$a*b$ and $c*d$", ["a*b", "c*d"]],
		["$a_1$ `$b$`", ["a_1"]],
		["the $n$th one", ["n"]],
		// Money, names in a shell, and words.
		["$5 to $10", []],
		["$5-$10", []],
		["$5和$10", []],
		["US$5 and US$6", []],
		["$HOME/$USER", []],
		["价格$五元$起", []],
		["\\$x\\$", []],
		["$ x $", []],
		["one $ alone", []],
	])("%s", (md, expected) => {
		expect(formulas(md)).toEqual(expected);
	});

	it.each<[Run[]]>([
		[[{ text: "设 " }, X("a_1*b"), { text: " 为" }]],
		[[X("x")]],
		[[{ text: "abc" }, X("x"), { text: "def" }]],
		[[X("a"), { text: " " }, X("b")]],
		[[{ text: "共 $5$ 元，" }, X("y")]],
		[[{ text: "$x$ stays text" }]],
		[[{ text: "\\(x\\) and $$y$$ too" }]],
		[[{ text: "a$" }, X("x"), { text: "$b" }]],
		[
			[
				{ text: "粗", marks: { bold: true } },
				{ ...X("x"), marks: { bold: true, ...X("x").marks } },
			],
		],
		[[X("\\text{$x$}")]],
		[[X("|a|"), { text: " | " }, X("\\|b\\|")]],
	])("comes back the same: %j", (runs) => {
		expect(parseInline(serializeInline(runs))).toEqual(runs);
	});

	it("leaves text as it is that has no formula", () => {
		for (const text of ["costs $5 to $10", "$HOME/$USER", "一个 $ 号"])
			expect(serializeInline([{ text }])).toBe(text);
	});

	it("survives a table and a heading", () => {
		const md =
			"# 标题 $x$\n\n| $\\|a\\|$ | $\\|b\\|$ |\n| --- | --- |\n| 1 | $c$ |\n";
		const blocks = parseMarkdown(
			serializeMarkdown([
				...parseMarkdown("# 标题 $x$\n\n| a | b |\n| --- | --- |\n| 1 | $c$ |"),
			]),
		);
		expect(blocks[0].content?.[1]).toEqual(X("x"));
		const table = parseMarkdown(md)[1];
		const again = parseMarkdown(serializeMarkdown([table]))[0];
		expect(again.props.rows).toEqual(table.props.rows);
		(table.props.rows as Run[][][])[0][0] = [X("\\|a\\|")];
		const third = parseMarkdown(serializeMarkdown([table]))[0];
		expect((third.props.rows as Run[][][])[0][0]).toEqual([X("\\|a\\|")]);
	});
});

describe("on its own line", () => {
	const tex = (md: string) =>
		parseMarkdown(md).map((b) => (b.type === "math" ? b.props.tex : b.type));
	it.each([
		["$$\nx\n$$", ["x"]],
		["$$x + y$$", ["x + y"]],
		["\\[\nx\n\\]", ["x"]],
		["\\[ x = 1 \\]", ["x = 1"]],
		["```math\nx\n```", ["x"]],
		["$$\nx\n\ny\n$$", ["x\n\ny"]],
		[
			"$$\\begin{aligned}\na\n\\end{aligned}$$",
			["\\begin{aligned}\na\n\\end{aligned}"],
		],
		["before\n$$\nx\n$$\nafter", ["paragraph", "x", "paragraph"]],
		["$$\n$$", [""]],
		["\\[note\\]", ["paragraph"]],
		["$$ is the pid", ["paragraph"]],
		["$$x$$ and more", ["paragraph"]],
	])("%j", (md, expected) => {
		expect(tex(md)).toEqual(expected);
	});

	it.each([
		"x",
		"",
		"a\nb",
		"a\n\nb",
		"\\text{$$}",
		"```",
	])("comes back: %j", (source) => {
		const [block] = parseMarkdown(
			serializeMarkdown([{ id: "a", type: "math", props: { tex: source } }]),
		);
		expect(block).toMatchObject({
			type: "math",
			props: { tex: source.replace("\n\n", "\n") },
		});
	});
});

describe("drawing", () => {
	// The path of a root has line breaks of its own, which are none of the text.
	it.each([
		"\\sqrt{x}",
		"\\widehat{abc}",
		"\\underbrace{a+b}_n",
		"\\begin{matrix}\na\n\\end{matrix}",
	])("is drawn in a text as it is alone: %s", (tex) => {
		const page = serializeHtml(
			[
				{
					id: "a",
					type: "paragraph",
					props: {},
					content: [{ text: "上\n" }, X(tex)],
				},
			] as never,
			{ locale: "zh" },
		);
		expect(page).toContain(`上<br>${mathHtml(tex)}`);
	});

	it("is found in a text without formatting", () => {
		for (const text of [
			"由 $x$ 得\n下",
			"$$\nx\n$$\n下",
			"\\[ x^2 \\]",
			"a \\(x\\)",
		])
			expect(looksLikeMarkdown(text), text).toBe(true);
		for (const text of ["$5 到 $10\n下", "$$ 很多钱\n下", "a\nb"])
			expect(looksLikeMarkdown(text), text).toBe(false);
	});

	it("is the same function for a page, and MathML elsewhere", () => {
		const blocks = parseMarkdown("设 $x^2$\n\n$$\ny\n$$");
		const page = serializeHtml(blocks, { locale: "zh" });
		expect(page).toContain(mathHtml("x^2"));
		expect(page).toContain(mathHtml("y", { display: true }));
		const file = serializeHtml(blocks);
		expect(file).not.toContain("katex-html");
		expect(file).toContain('encoding="application/x-tex">x^2<');
	});

	it.each([
		["\\foo", "unknown", "\\foo", 0],
		["\\frac{1", "missing", "}", 7],
		["1+\\frac", "argument", "\\frac", 2],
		["a}", "expected", "}", 1],
		["x^2^3", "scripts", "", 3],
		["\\left( x", "missing", "\\right", 8],
		["\\begin{bmatrix}a", "pair", "", 16],
	])("says what is wrong with %s", (source, kind, name, at) => {
		expect(mathError(source)).toEqual({ kind, name, at });
		expect(mathHtml(source)).toContain("fo-math-wrong");
	});

	it("draws no links and no markup of the source", () => {
		expect(mathHtml("\\href{javascript:alert(1)}{x}")).not.toContain("href=");
		expect(mathHtml("\\includegraphics{https://a.b/c.png}")).not.toContain(
			"<img",
		);
		expect(mathHtml("<img src=x onerror=1>\\foo")).not.toContain("<img");
	});
});
