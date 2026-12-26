import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DOCUMENT_TOOLS, type ToolSchema } from "./tools";

const all = Object.entries(DOCUMENT_TOOLS) as [
	string,
	{ about: string; fields: Record<string, ToolSchema>; required: string[] },
][];

describe("the tools for one document", () => {
	it("are what the server for agents has inside", () => {
		// Not so any more: `node packages/mcp-rs/js/build.mjs`.
		const file = new URL("../../../mcp-rs/js/tools.json", import.meta.url);
		expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(
			JSON.parse(JSON.stringify(DOCUMENT_TOOLS)),
		);
	});

	it("say in the first sentence what a list of objects takes", () => {
		for (const [name, { about, fields }] of all)
			for (const { items } of Object.values(fields)) {
				if (items?.type !== "object") continue;
				const first = about.slice(0, about.search(/\.(?: |$)/));
				for (const key of items.required ?? [])
					expect(first, `${name}: ${key}`).toContain(`"${key}":`);
			}
	});

	it("only need what they have", () => {
		for (const [name, { fields, required }] of all)
			for (const key of required)
				expect(Object.keys(fields), name).toContain(key);
	});
});
