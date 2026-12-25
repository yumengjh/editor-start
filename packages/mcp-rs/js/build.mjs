/**
 * Bundles the core of the editor into core.js, which `script.rs` has inside.
 *
 *     node js/build.mjs [the package of the editor, already built]
 *
 * To be run, and the result committed, whenever the editor changes how a
 * document is written or compared; js/fixture.mjs right after it.
 */
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const editor = resolve(process.argv[2] ?? here("../../folio"));

const [{ output }] = await build({
	configFile: false,
	logLevel: "warn",
	resolve: { alias: { "@yumg/yueditor": `${editor}/dist` } },
	build: {
		write: false,
		target: "es2020",
		minify: true,
		// A plain script with one global: what plugins are installed with.
		lib: { entry: here("entry.js"), formats: ["iife"], name: "yueditor" },
	},
});
if (output.length !== 1) throw new Error("More than one file came out");
const text = output[0].code;
// It is public, and must not tell where it was built.
const path = text.match(
	/(?:\/Users\/|\/home\/|node_modules|[A-Z]:\\)[^"'`]{0,40}/,
);
if (path) throw new Error(`core.js has a path in it: ${path[0]}`);
await writeFile(here("core.js"), text);
console.log(`core.js: ${Buffer.byteLength(text)} bytes`);
