import { describe, expect, it } from "vitest";
import { createBlock } from "../../core";
import { embedded, hasEmbedded } from "./embedded";

const data = (length: number) => `data:image/png;base64,${"A".repeat(length)}`;

describe("files kept inside the source", () => {
	it("finds what comes after the type, for each of a line", () => {
		const line = `![a](${data(300)}) and ![b](${data(400)} "t")`;
		const found = embedded(line);
		expect(found.map(([from, to]) => to - from)).toEqual([300, 400]);
		for (const [from, to] of found) {
			expect(line.slice(0, from).endsWith("base64,")).toBe(true);
			expect(line[to]).toMatch(/[) ]/);
		}
	});

	it("leaves short ones and other text", () => {
		expect(embedded(`![a](${data(20)}) ${"text ".repeat(100)}`)).toEqual([]);
		expect(embedded(`data: ${"A".repeat(500)}`)).toEqual([]);
	});

	it("knows a document that has them", () => {
		const image = (src: string) => createBlock("image", { src });
		expect(hasEmbedded([image(data(5000))])).toBe(true);
		expect(hasEmbedded([image("https://a.example/b.png")])).toBe(false);
		expect(hasEmbedded([createBlock("paragraph")])).toBe(false);
	});
});
