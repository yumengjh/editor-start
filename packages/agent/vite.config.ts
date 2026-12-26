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
				source: ["style.css", "chat.css"]
					.map((file) => readFileSync(src(file), "utf8"))
					.join("\n"),
			});
		},
	};
}

export default defineConfig({
	plugins: [emitStyle()],
	// Only the rules for dates and lists; they go into the bundle.
	resolve: { alias: { "@yumg/yuetodo/tasks": src("../../todo/src/tasks.ts") } },
	build: {
		outDir: "dist",
		lib: {
			entry: { index: src("index.ts") },
			formats: ["es"],
		},
		// The editor is there already, with the blocks that plugins gave it.
		rollupOptions: { external: [/^@yumg\/yueditor/, /^@earendil-works\//] },
	},
});
