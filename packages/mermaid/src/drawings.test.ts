import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { installPlugin, loadBlocks, serializeHtml } from "../../folio/src/core";
import type { Block } from "../../folio/src/model/types";
import { mathReader } from "../../math/src/reader";
import { mermaidReader } from "./reader";

/** The Rust renderer is asked for the same file, in its own tests. */
it("draws what the pages of servers show, letter by letter", async () => {
	for (const plugin of [mathReader, mermaidReader])
		installPlugin(plugin as unknown as Parameters<typeof installPlugin>[0]);
	const drawings = JSON.parse(
		readFileSync(
			new URL("../../render-rs/tests/drawings.json", import.meta.url),
			"utf8",
		),
	) as { type: string; props: Block["props"]; html: string }[];
	const blocks = drawings.map(({ type, props }, i) => ({
		id: `d${i}`,
		type,
		props,
	})) as Block[];
	await loadBlocks(blocks);
	for (const [i, { html }] of drawings.entries())
		expect(serializeHtml([blocks[i]], { locale: "zh" })).toBe(html);
});
