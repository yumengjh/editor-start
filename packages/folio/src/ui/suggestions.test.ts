import { expect, it } from "vitest";
import { firstWord, leftOf } from "./suggestions";

it("gets shorter as one writes the same", () => {
	expect(leftOf("今天", "出去走走", "今天出去")).toBe("走走");
	expect(leftOf("今天", "出去走走", "今天")).toBe("出去走走");
	expect(leftOf("今天", "出去", "今天出去")).toBe("");
});
it("is over when one writes something else, or takes something away", () => {
	expect(leftOf("今天", "出去走走", "今天在家")).toBeNull();
	expect(leftOf("今天", "出去走走", "今")).toBeNull();
	expect(leftOf("今天", "出去", "今天出去走走")).toBeNull();
});
it("takes one word with the space before it", () => {
	expect(firstWord(" is fine today")).toBe(" is");
	expect(firstWord("，is fine")).toBe("，is");
	expect("出去走走".startsWith(firstWord("出去走走"))).toBe(true);
	expect(firstWord("出去走走").length).toBeLessThan(4);
	expect(firstWord("…")).toBe("…");
});
