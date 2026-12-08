import { describe, expect, it } from "vitest";
import { createTranslator, registerLocale, resolveLocale } from ".";
import { en } from "./en";

describe("translator", () => {
	it("picks built-in locales and falls back to English", () => {
		expect(resolveLocale("zh-CN")).toBe("zh");
		expect(resolveLocale("fr")).toBe("en");
		expect(createTranslator({ locale: "zh" })("blocks.h1")).toBe("一级标题");
		expect(createTranslator()("blocks.h1")).toBe("Heading 1");
	});

	it("applies overrides, interpolation and a custom translate()", () => {
		const t = createTranslator({
			locale: "en",
			messages: { blocks: { h1: "Title" }, status: { words: "{{count}} w" } },
			translate: (key) => (key === "blocks.quote" ? "Cite" : undefined),
		});
		expect(t("blocks.h1")).toBe("Title");
		expect(t("blocks.h2")).toBe("Heading 2");
		expect(t("status.words", { count: 3 })).toBe("3 w");
		expect(t("blocks.quote")).toBe("Cite");
		expect(t("Literal label")).toBe("Literal label");
	});

	it("registers extra locales", () => {
		registerLocale("xx", { ...en, untitled: "Sans titre" });
		expect(createTranslator({ locale: "xx" })("untitled")).toBe("Sans titre");
	});
});
