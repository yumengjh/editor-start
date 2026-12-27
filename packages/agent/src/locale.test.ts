import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { messages } from "./locale";

type Words = { [key: string]: string | Words };
const flat = (words: Words, before = ""): [key: string, text: string][] =>
	Object.entries(words).flatMap(([key, value]) =>
		typeof value === "string"
			? [[before + key, value] as [string, string]]
			: flat(value, `${before}${key}.`),
	);
const en = new Map(flat(messages.en as unknown as Words));
const zh = new Map(flat(messages.zh as unknown as Words));
/** "count_one" is only another form of "count". */
const plain = (keys: Iterable<string>) =>
	[...new Set([...keys].map((key) => key.replace(/_(one|other)$/, "")))].sort();
const blanks = (text = "") =>
	[...new Set(text.match(/\{\{\w+\}\}/g) ?? [])].sort();

test("both languages say the same things, with the same places to fill", () => {
	expect(plain(zh.keys())).toEqual(plain(en.keys()));
	for (const [key, text] of zh) {
		const other = en.get(key) ?? en.get(`${key}_other`);
		// "one" may be said without its number.
		if (other !== undefined)
			expect([key, blanks(other)]).toEqual([key, blanks(text)]);
	}
});

test("every text that is asked for by its name is there", () => {
	const root = new URL(".", import.meta.url);
	const files = readdirSync(root, { recursive: true, encoding: "utf8" });
	const known = new Set(plain(en.keys()));
	const missing: string[] = [];
	for (const file of files) {
		if (!file.endsWith(".ts") || file.endsWith(".test.ts")) continue;
		const source = readFileSync(new URL(file, root), "utf8");
		for (const [, key] of source.matchAll(/\bt\(\s*"(agent\.[\w.]+)"/g))
			if (!known.has(key)) missing.push(`${file}: ${key}`);
	}
	expect(missing).toEqual([]);
});
