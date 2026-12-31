/**
 * Bundles Mermaid into mermaid.js, which the crate has inside.
 *
 *     node js/build.mjs
 *
 * To be run, and the result committed, whenever there is another Mermaid.
 */
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));

const [{ output }] = await build({
	configFile: false,
	logLevel: "warn",
	build: {
		write: false,
		target: "es2020",
		minify: true,
		lib: {
			entry: here("mermaid-entry.js"),
			formats: ["iife"],
			name: "yueditorMermaid",
		},
	},
});
if (output.length !== 1) throw new Error("More than one file came out");
const text = output[0].code;
// It is public, and must not tell where it was built.
const path = text.match(
	/(?:\/Users\/|\/home\/|node_modules|[A-Z]:\\)[^"'`]{0,40}/,
);
if (path) throw new Error(`There is a path in it: ${path[0]}`);
await writeFile(
	here("mermaid.js"),
	`/* Mermaid ${text.match(/\b13\.\d+\.\d+\b/)?.[0] ?? ""}, MIT, © Knut Sveidqvist: https://github.com/mermaid-js/mermaid */\n${text.trim()}\nyueditorMermaid.ready;\n`,
);
console.log(`mermaid.js: ${Buffer.byteLength(text)} bytes`);
