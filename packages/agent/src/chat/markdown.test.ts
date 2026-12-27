import { expect, test } from "vitest";
import { coloured, inlineOf, labelOf, parse, plainOf } from "./markdown";

const kinds = (text: string, open = false) =>
	parse(text, open).map(({ block }) => block.kind);

test("every kind of block", () => {
	expect(
		kinds(
			"# 题\n正文\n接着\n\n- 一\n- 二\n\n1. 甲\n2. 乙\n\n> 引\n\n```js\na\n\nb\n```\n---\n| a | b |\n|---|--:|\n| 1 | 2 |",
		),
	).toEqual([
		"heading",
		"text",
		"list",
		"list",
		"quote",
		"code",
		"rule",
		"table",
	]);
});

test("a list with what is in its items", () => {
	const [{ block }] = parse("3. 甲\n   - 里\n   - [x] 好\n\n   又一段\n4. 乙");
	expect(block).toMatchObject({
		kind: "list",
		start: 3,
		items: [
			{ blocks: [{ kind: "text" }, { kind: "list" }, { kind: "text" }] },
			{ blocks: [{ kind: "text", inside: ["乙"] }] },
		],
	});
	expect(parse("- [ ] a\n- [x] b")[0].block).toMatchObject({
		items: [{ checked: false }, { checked: true }],
	});
});

test("a year at the start of a line begins no list", () => {
	expect(kinds("那是\n2025. 之后")).toEqual(["text"]);
});

test("words with marks, also between Chinese", () => {
	expect(inlineOf("把**这几个字**改*短*，用`a*b`")).toEqual([
		"把",
		{ kind: "strong", inside: ["这几个字"] },
		"改",
		{ kind: "em", inside: ["短"] },
		"，用",
		{ kind: "code", text: "a*b" },
	]);
	expect(inlineOf("***都***")).toEqual([
		{ kind: "strong", inside: [{ kind: "em", inside: ["都"] }] },
	]);
	expect(inlineOf("2 * 3 * 4, snake_case_name, \\*no\\*")).toEqual([
		"2 * 3 * 4, snake_case_name, *no*",
	]);
});

test("a picture is an address, and only the web can be opened", () => {
	expect(inlineOf("![猫](https://a.cn/x.png)")).toEqual([
		{ kind: "link", url: "https://a.cn/x.png", label: "猫" },
	]);
	expect(inlineOf("[点](javascript:alert(1))")).toEqual(["点"]);
	expect(inlineOf("看https://a.cn/b。好")).toEqual([
		"看",
		{ kind: "link", url: "https://a.cn/b", label: "" },
		"。好",
	]);
	expect(inlineOf("<img src=x>")).toEqual(["<img src=x>"]);
});

test("what is begun at the end counts only while more is to come", () => {
	expect(inlineOf("一**二", true)).toEqual([
		"一",
		{ kind: "strong", inside: ["二"] },
	]);
	expect(inlineOf("一**二")).toEqual(["一**二"]);
	expect(kinds("```\na", true)).toEqual(["code"]);
});

test("blocks before the last two stay as they are, however it comes in", () => {
	const text =
		"开头 **粗** 字\n\n## 小题\n- 一\n  - 二\n- 三\n\n```\nx\n\ny\n```\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n尾 https://a.cn/b 。";
	let before: string[] = [];
	for (let end = 0; end <= text.length; end++) {
		const raw = parse(text.slice(0, end), true).map((piece) => piece.raw);
		for (let i = 0; i < before.length - 2; i++) expect(raw[i]).toBe(before[i]);
		before = raw;
	}
	expect(before).toHaveLength(6);
});

test("anything can be read, and quickly", () => {
	const bits = "*_~`[]()!<>|-#\\ \nah1.:/".split("");
	let seed = 7;
	const next = () => {
		seed = (seed * 48271) % 2147483647;
		return seed;
	};
	for (let i = 0; i < 400; i++) {
		const text = Array.from({ length: 60 }, () => bits[next() % bits.length]);
		expect(() => plainOf(text.join(""))).not.toThrow();
	}
	const began = Date.now();
	parse("*a ".repeat(3000), true);
	parse("[".repeat(3000), true);
	expect(Date.now() - began).toBeLessThan(2000);
});

test("to be read aloud, without marks", () => {
	expect(plainOf("**好**，见 [这里](https://a.cn)\n\n- 一")).toBe(
		"好，见 这里 https://a.cn\n一",
	);
});

test("code keeps its tabs, and loses the margin of its list", () => {
	expect(parse("```ts title=a\n\tb\n```")[0].block).toEqual({
		kind: "code",
		lang: "ts",
		text: "\tb",
	});
	expect(parse("- 一\n  ```\n  a\n    b\n  ```")[0].block).toMatchObject({
		items: [{ blocks: [{ kind: "text" }, { kind: "code", text: "a\n  b" }] }],
	});
	expect(kinds("```a``` 是代码")).toEqual(["text"]);
	expect([labelOf("ts"), labelOf("text"), labelOf("Foo")]).toEqual([
		"TypeScript",
		"",
		"Foo",
	]);
});

test("what is half there looks like what it will be", () => {
	const last = (text: string) => {
		const pieces = parse(text, true);
		return pieces[pieces.length - 1].block;
	};
	expect(last("```ty")).toMatchObject({ kind: "code", lang: "", text: "" });
	expect(last("```ts\na\n``")).toMatchObject({ lang: "ts", text: "a" });
	expect(last("| a | b |")).toMatchObject({
		kind: "table",
		rows: [[["a"], ["b"]]],
	});
	expect(last("| a | b |\n|-")).toMatchObject({ align: [null, null] });
	expect(last("表：\n| a |")).toMatchObject({ kind: "text" });
	expect(last("- [")).toMatchObject({ items: [{ blocks: [] }] });
	expect(inlineOf("见 [这里](https://a.c", true)).toEqual(["见 这里"]);
	expect(inlineOf("见 [这", true)).toEqual(["见 这"]);
	expect(inlineOf("一 **", true)).toEqual(["一 "]);
	expect(inlineOf("一 *二", true)).toEqual([
		"一 ",
		{ kind: "em", inside: ["二"] },
	]);
	expect(inlineOf("用 `", true)).toEqual(["用 "]);
	// Nothing more comes: then it is what was written.
	expect(inlineOf("见 [这")).toEqual(["见 [这"]);
	expect(kinds("| a | b |")).toEqual(["text"]);
});

test("LaTeX stays as it was written, and money is none", () => {
	expect(inlineOf("设 $x_1*y_2*z$ 为")).toEqual([
		"设 ",
		{ kind: "math", text: "x_1*y_2*z" },
		" 为",
	]);
	expect(inlineOf("即 \\(a_1\\)")).toEqual([
		"即 ",
		{ kind: "math", text: "a_1" },
	]);
	for (const text of [
		"$5 and $10",
		"花 $5，剩 $6",
		"$HOME/$USER",
		"从 $5 到 $10 都行",
	])
		expect(inlineOf(text)).toEqual([text]);
	expect(inlineOf("\\[注\\]")).toEqual(["[注]"]);
	expect(parse("$$\na_1\n\nb\n$$\n后").map(({ block }) => block)).toEqual([
		{ kind: "math", text: "a_1\n\nb" },
		{ kind: "text", inside: ["后"] },
	]);
	expect(kinds("\\[ x = 1 \\]")).toEqual(["math"]);
	expect(kinds("$$a$$ 是")).toEqual(["text"]);
});

test("commands, names and lines of the user stay as they were typed", () => {
	expect(inlineOf("/精简 看 @a_b_ 和 @x*y* 的\n下一行")).toEqual([
		"/精简 看 @a_b_ 和 @x*y* 的",
		{ kind: "break" },
		"下一行",
	]);
	expect(inlineOf("2*3*4")).toEqual(["2*3*4"]);
});

test("coloured code is the same code", () => {
	const code =
		'<!-- a --><p class="b">it\'s</p><script>let a = `x`</script>\n# c \'d\n"e\\\\" /* f\n@media { a: 1px; }\n+ g\n- h $i 0x1f "';
	for (const lang of "js json py sh css html sql rs go c yaml diff md x".split(
		" ",
	))
		for (let end = 0; end <= code.length; end += 3) {
			const text = code.slice(0, end);
			const pieces = coloured(text, lang);
			expect(pieces.map((piece) => piece.text).join("")).toBe(text);
			expect(pieces.every((piece) => piece.text)).toBe(true);
		}
	expect(coloured("const a = 1; // x", "ts")).toEqual([
		{ text: "const", look: "keyword" },
		{ text: " a = ", look: null },
		{ text: "1", look: "number" },
		{ text: "; ", look: null },
		{ text: "// x", look: "comment" },
	]);
	expect(coloured('{"a": "b"}', "json")).toEqual([
		{ text: "{", look: null },
		{ text: '"a"', look: "constant" },
		{ text: ": ", look: null },
		{ text: '"b"', look: "string" },
		{ text: "}", look: null },
	]);
});
