import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

const src = (file: string) =>
	fileURLToPath(new URL(`./src/${file}`, import.meta.url));

/** The stylesheet is its own file: no JS entry imports it. */
function emitStyle(): Plugin {
	return {
		name: "agent-emit-style",
		generateBundle() {
			this.emitFile({
				type: "asset",
				fileName: "style.css",
				source: ["style.css", "chat.css", "markdown.css", "usage.css"]
					.map((file) => readFileSync(src(file), "utf8"))
					.join("\n"),
			});
		},
	};
}

export default defineConfig({
	plugins: [emitStyle()],
	resolve: {
		alias: {
			// Only the rules for dates and lists; they go into the bundle.
			"@yumg/yuetodo/tasks": src("../../todo/src/tasks.ts"),
			// So does what a page can use of this one: its own entry also starts
			// programs, and cannot be bundled for a browser.
			"@yumg/pi-mcp": src("../../../node_modules/@earendil-works/pi-mcp/dist"),
		},
	},
	build: {
		outDir: "dist",
		lib: {
			entry: { index: src("index.ts"), library: src("run/library.ts") },
			formats: ["es"],
		},
		// The editor is there already, with the blocks that plugins gave it.
		rollupOptions: {
			external: [/^@yumg\/yueditor/, /^@earendil-works\/pi-a/, "fflate"],
		},
	},
});
