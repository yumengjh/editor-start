import { expect, test } from "vitest";
import { inlineOf, parse, plainOf } from "./markdown";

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
