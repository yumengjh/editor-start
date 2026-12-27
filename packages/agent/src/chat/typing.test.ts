import { expect, test } from "vitest";
import {
	type Edit,
	indent,
	isCode,
	isInFence,
	makeLink,
	newLineInCode,
	nextItem,
	pasteInto,
	showsAs,
	surround,
	toggleMark,
	typedOf,
} from "./typing";

type Key = (text: string, start: number, end: number) => Edit | null;

/** "|" is the caret, two of them are a selection; null: not for this. */
function press(written: string, key: Key): string | null {
	const start = written.indexOf("|");
	const last = written.lastIndexOf("|");
	const text = written.replace(/\|/g, "");
	const end = last === start ? start : last - 1;
	const edit = key(text, start, end);
	if (!edit) return null;
	const next = text.slice(0, edit.from) + edit.insert + text.slice(edit.to);
	return edit.start === edit.end
		? `${next.slice(0, edit.start)}|${next.slice(edit.start)}`
		: `${next.slice(0, edit.start)}|${next.slice(edit.start, edit.end)}|${next.slice(edit.end)}`;
}
const tab: Key = (text, start, end) => indent(text, start, end, false);
const back: Key = (text, start, end) => indent(text, start, end, true);
const bold: Key = (text, start, end) => toggleMark(text, start, end, "**");
const italic: Key = (text, start, end) => toggleMark(text, start, end, "*");
const code: Key = (text, start, end) => toggleMark(text, start, end, "`");
const paste =
	(pasted: string): Key =>
	(text, start, end) =>
		pasteInto(text, start, end, pasted);

test("a list goes on, and an empty item ends it", () => {
	expect(press("- 一|", nextItem)).toBe("- 一\n- |");
	expect(press("9. 一|二", nextItem)).toBe("9. 一\n10. |二");
	expect(press("  * a|", nextItem)).toBe("  * a\n  * |");
	expect(press("- [x] a|", nextItem)).toBe("- [x] a\n- [ ] |");
	expect(press("> a|", nextItem)).toBe("> a\n> |");
	expect(press("> - a|", nextItem)).toBe("> - a\n> - |");
	expect(press("- a\n- |", nextItem)).toBe("- a\n|");
	expect(press("- [ ] |", nextItem)).toBe("|");
	expect(press("> - |", nextItem)).toBe("> |");
	expect(press("> |", nextItem)).toBe("|");
	expect(press("一|", nextItem)).toBeNull();
	expect(press("|- 一", nextItem)).toBeNull();
	expect(press("2025年|", nextItem)).toBeNull();
});

test("a line in code is as far in as the one before", () => {
	expect(press("```js|", newLineInCode)).toBe("```js\n|");
	expect(press("```\n  a|\n```", newLineInCode)).toBe("```\n  a\n  |\n```");
	expect(press("```\na\n```|", newLineInCode)).toBeNull();
	expect(press("a|", newLineInCode)).toBeNull();
	expect(isInFence("````\n```\n", 9)).toBe(true);
	expect(isInFence("用 ```a``` 吧", 9)).toBe(false);
});

test("Tab moves items and code, and nothing else", () => {
	expect(press("- a|", tab)).toBe("  - a|");
	expect(press("1. a|", tab)).toBe("   1. a|");
	expect(press("|- a\n- b|", tab)).toBe("  |- a\n  - b|");
	expect(press("  - a|", back)).toBe("- a|");
	expect(press("- a|", back)).toBeNull();
	expect(press("a|", tab)).toBeNull();
	expect(press("```\na|", tab)).toBe("```\na  |");
	expect(press("```\n    a|", back)).toBe("```\n  a|");
});

test("marks are put there and taken away", () => {
	expect(press("把|这|改", bold)).toBe("把**|这|**改");
	expect(press("把**|这|**改", bold)).toBe("把|这|改");
	expect(press("把|**这**|改", bold)).toBe("把|这|改");
	expect(press("**|这|**", italic)).toBe("***|这|***");
	expect(press("***|这|***", italic)).toBe("**|这|**");
	expect(press("a| b |c", bold)).toBe("a **|b|** c");
	expect(press("a|", code)).toBe("a`|`");
	expect(press("a`|`", code)).toBe("a|");
	expect(press("|a\nb|", code)).toBe("```\na\nb\n```\n|");
	expect(press("|a|", (...at) => surround(...at, "(", ")"))).toBe("(|a|)");
});

test("links from words, and from an address", () => {
	expect(press("看|这里|", makeLink)).toBe("看[这里](|)");
	expect(press("|https://a.cn|", makeLink)).toBe("[|](https://a.cn)");
	expect(press("|", makeLink)).toBe("[|]()");
	expect(press("看|这里|。", paste("https://a.cn/b "))).toBe(
		"看[这里](https://a.cn/b)|。",
	);
	expect(press("看|", paste("https://a.cn/b"))).toBeNull();
	expect(press("看|这里|", paste("别的"))).toBeNull();
});

const SCRIPT = "const a = 1;\nif (a) {\n  go(a);\n}";
test("only what is code for sure is put between fences", () => {
	expect(isCode(SCRIPT)).toBe(true);
	expect(isCode("def f(x):\n    y = x + 1\n    return y")).toBe(true);
	expect(isCode('{\n  "a": 1,\n  "b": [2]\n}')).toBe(true);
	expect(isCode("第一段。\n第二段，长一点。\n第三段。")).toBe(false);
	expect(isCode("- 一\n- 二\n  - 三\n- 四")).toBe(false);
	expect(isCode("Dear all,\nwe meet at 5.\nBring this: a pen.")).toBe(false);
	expect(isCode("a = 1\nb = 2")).toBe(false);
	expect(isCode(`\`\`\`\n${SCRIPT}\n\`\`\``)).toBe(false);
	expect(press("看：|", paste(SCRIPT))).toBe(
		`看：\n\`\`\`\n${SCRIPT}\n\`\`\`\n|`,
	);
	expect(press("```\n|", paste(SCRIPT))).toBeNull();
});

test("whether it will look like something else", () => {
	const marked = [
		"**一**",
		"- 一",
		"`a`",
		"# 题",
		"```\na",
		"[a](https://b.cn)",
	];
	expect(marked.filter((text) => !showsAs(text))).toEqual([]);
	const plain = [
		"",
		"把这段改短",
		"一\n二",
		"/精简 一点",
		"2*3*4",
		"看 https://a.cn",
		"@a_b_ 呢",
	];
	expect(plain.filter(showsAs)).toEqual([]);
});

const together = (text: string, mentions?: string[]) =>
	typedOf(text, mentions)
		.map((piece) => piece.text)
		.join("");
const looks = (text: string, mentions?: string[]) =>
	typedOf(text, mentions).filter((piece) => piece.look);

test("what lies behind the field is the same text", () => {
	for (const text of [
		"",
		"\n",
		"a\n\n",
		"/精简 **一点** 就好\n- [x] `a` 和 @标题 \n> 引",
		"```js\na **b**\n```\n后 ~~x~~ *y*",
		"[a](https://b.cn) https://c.cn/d_e_，",
		"[](x) **a `b** c` ***d*** @",
		"\t- a\r\n  1. b",
	])
		expect(together(text)).toBe(text);
	const bits = "*_~`[]()>-#@/\\ \n\ta1.一".split("");
	let seed = 11;
	for (let i = 0; i < 500; i++) {
		let text = "";
		for (let j = 0; j < 40; j++) {
			seed = (seed * 48271) % 2147483647;
			text += bits[seed % bits.length];
		}
		expect(together(text)).toBe(text);
		expect(together(text, ["a", "1.一"])).toBe(text);
	}
});

test("what a piece is", () => {
	expect(looks("/精简 **粗** `a`")).toEqual([
		{ text: "/精简", look: "command" },
		{ text: "**", look: "mark" },
		{ text: "**", look: "mark" },
		{ text: "`", look: "mark" },
		{ text: "a", look: "code" },
		{ text: "`", look: "mark" },
	]);
	expect(looks("看 @第 一节 和 @别的", ["第", "第 一节"])).toEqual([
		{ text: "@第 一节", look: "mention" },
	]);
	expect(looks("a@b.cn 一\n/不是")).toEqual([]);
	expect(looks("```\n*a*\n```")).toEqual([
		{ text: "```", look: "mark" },
		{ text: "*a*", look: "code" },
		{ text: "```", look: "mark" },
	]);
});
