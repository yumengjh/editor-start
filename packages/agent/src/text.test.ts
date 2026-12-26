import { expect, test } from "vitest";
import { sentenceAt, splitsPair, textOf } from "./text";

/** The sentence at `|`. */
function at(marked: string) {
	const offset = marked.indexOf("|");
	const text = marked.replace("|", "");
	return text.slice(...sentenceAt(text, offset));
}

test("ends a Chinese sentence at its punctuation", () => {
	expect(at("你|好。再见！")).toBe("你好。");
	expect(at("你好。|再见！")).toBe("再见！");
	expect(at("你好。再见！|")).toBe("再见！");
	expect(at("真的|吗？！……好吧")).toBe("真的吗？！……");
	expect(at("一；|二；三")).toBe("二；");
	expect(at("|……好吧。走")).toBe("……好吧。");
});

test("keeps closing quotes and brackets with the sentence before", () => {
	expect(at("“你|好。”他说。")).toBe("“你好。”");
	expect(at("“你好。”|他说。")).toBe("他说。");
	expect(at("（对|！）。走")).toBe("（对！）。");
	expect(at('Go. "Why|?" (Me too.) OK')).toBe('"Why?"');
	expect(at('Go. "Why?" (Me| too.) OK')).toBe("(Me too.)");
});

test("knows which end of a pair a straight quote is", () => {
	expect(at('"你好。我|走了。"他说')).toBe('我走了。"');
	expect(at('他走了。"来|吧。"他说')).toBe('"来吧。"');
	expect(at("I don't. He's| here. OK")).toBe("He's here.");
});

test("does not end a sentence at a point inside a word or number", () => {
	const text = "Pi is 3.5 now. See v1.2, e.g. here. Done?";
	expect(text.slice(...sentenceAt(text, 0))).toBe("Pi is 3.5 now.");
	expect(text.slice(...sentenceAt(text, 20))).toBe("See v1.2, e.g. here.");
	expect(text.slice(...sentenceAt(text, 40))).toBe("Done?");
	expect(at("看 a.ts| 和 example.com/?q=1 吧。走")).toBe(
		"看 a.ts 和 example.com/?q=1 吧。",
	);
	expect(at("|Dr. Li paid No. 5. She said no. Then left.")).toBe(
		"Dr. Li paid No. 5.",
	);
	expect(at("Dr. Li paid No. 5. She| said no. Then left.")).toBe(
		"She said no.",
	);
	expect(at("|1. 概述。2. 细节")).toBe("1. 概述。");
	expect(at("It is| good.然后走。")).toBe("It is good.");
});

test("stays in its line", () => {
	expect(at("第一行\n第|二行\n第三行")).toBe("第二行");
	expect(at("第一行|\n第二行")).toBe("第一行");
	expect(at("第一行\n|第二行")).toBe("第二行");
});

test("leaves out the space around a sentence", () => {
	expect(at("|  你好。  再见。 ")).toBe("你好。");
	expect(at("  你好。 | 再见。 ")).toBe("你好。");
	expect(at("  你好。  再见。 |")).toBe("再见。");
});

test("has an answer where there is nothing", () => {
	expect(sentenceAt("", 0)).toEqual([0, 0]);
	expect(sentenceAt("a\n\nb", 2)).toEqual([2, 2]);
	expect(sentenceAt("\na", 0)).toEqual([0, 0]);
	expect(sentenceAt("  ", 1)).toEqual([0, 0]);
	expect(sentenceAt("好。", 99)).toEqual([0, 2]);
	expect(sentenceAt("好。", -1)).toEqual([0, 2]);
});

test("counts as strings do", () => {
	expect(sentenceAt("好😀。走😀", 5)).toEqual([4, 7]);
	expect(splitsPair("好😀", 2)).toBe(true);
	expect(splitsPair("好😀", 1)).toBe(false);
	expect(splitsPair("好😀", 3)).toBe(false);
});

test("the text of a block", () => {
	const runs = [{ text: "a" }, { text: "b", marks: { bold: true } }];
	const block = (type: string, props = {}, content?: { text: string }[]) =>
		textOf({ id: "1", type, props, content });
	expect(block("paragraph", {}, runs)).toBe("ab");
	expect(block("code", { code: "x\ny" })).toBe("x\ny");
	expect(block("code")).toBe("");
	expect(block("image", { alt: "cat" })).toBe("");
});
