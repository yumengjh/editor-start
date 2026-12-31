/**
 * Bundles the core of the editor into core.js and the plugins into todos.js,
 * timetable.js, board.js, math.js and mermaid.js, which `script.rs` has inside;
 * and writes what tools the server has in common with the assistant in the
 * editor into tools.json and context-tools.json, for `src/tools`. Mermaid itself
 * is in `script-rs`.
 *
 *     node js/build.mjs [the package of the editor, already built]
 *
 * To be run, and the result committed, whenever the editor changes how a
 * document is written or compared; js/fixture.mjs right after it.
 */
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "vite";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const editor = resolve(process.argv[2] ?? here("../../folio"));

/** One plain script. */
async function bundle(entry, file, name) {
	const [{ output }] = await build({
		configFile: false,
		logLevel: "warn",
		resolve: { alias: { "@yumg/yueditor": `${editor}/dist` } },
		build: {
			write: false,
			target: "es2020",
			minify: true,
			// With one global: what plugins are installed with.
			lib: { entry: here(entry), formats: ["iife"], name },
		},
	});
	if (output.length !== 1) throw new Error("More than one file came out");
	const text = output[0].code;
	// It is public, and must not tell where it was built.
	const path = text.match(
		/(?:\/Users\/|\/home\/|node_modules|[A-Z]:\\)[^"'`]{0,40}/,
	);
	if (path) throw new Error(`${file} has a path in it: ${path[0]}`);
	await writeFile(here(file), text);
	console.log(`${file}: ${Buffer.byteLength(text)} bytes`);
}

await bundle("entry.js", "core.js", "yueditor");
await bundle("todos-entry.js", "todos.js", "yueditorTodos");
await bundle("timetable-entry.js", "timetable.js", "yueditorTimetable");
await bundle("board-entry.js", "board.js", "yueditorBoard");
await bundle("math-entry.js", "math.js", "yueditorMath");
await bundle("mermaid-entry.js", "mermaid.js", "yueditorDiagrams");

const { CONTEXT_LIMITS, CONTEXT_TOOLS, DOCUMENT_TOOLS } = await import(
	pathToFileURL(`${editor}/dist/edit.js`).href
);
await writeFile(
	here("tools.json"),
	`${JSON.stringify(DOCUMENT_TOOLS, null, "\t")}\n`,
);
await writeFile(
	here("context-tools.json"),
	`${JSON.stringify({ limits: CONTEXT_LIMITS, tools: CONTEXT_TOOLS }, null, "\t")}\n`,
);
