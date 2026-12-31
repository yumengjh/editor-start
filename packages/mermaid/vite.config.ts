import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

const src = (file: string) =>
	fileURLToPath(new URL(`./src/${file}`, import.meta.url));

const home = dirname(
	createRequire(import.meta.url).resolve("mermaid/package.json"),
);

/** The stylesheet is its own file: no JS entry imports it. */
function emitStyle(): Plugin {
	return {
		name: "mermaid-emit-style",
		generateBundle() {
			this.emitFile({
				type: "asset",
				fileName: "style.css",
				source: ["mermaid.css", "editor.css"]
					.map((file) => readFileSync(src(file), "utf8"))
					.join("\n"),
			});
			this.emitFile({
				type: "asset",
				fileName: "MERMAID-LICENSE",
				source: readFileSync(join(home, "LICENSE"), "utf8"),
			});
		},
	};
}

export default defineConfig({
	plugins: [emitStyle()],
	build: {
		outDir: "dist",
		target: "es2022",
		chunkSizeWarningLimit: 3000,
		lib: {
			entry: {
				index: src("index.ts"),
				reader: src("reader.ts"),
				all: src("all.ts"),
			},
			formats: ["es"],
		},
	},
});
