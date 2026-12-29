import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

const src = (file: string) =>
	fileURLToPath(new URL(`./src/${file}`, import.meta.url));

/** The stylesheet is its own file: no JS entry imports it. */
function emitStyle(): Plugin {
	return {
		name: "images-emit-style",
		generateBundle() {
			this.emitFile({
				type: "asset",
				fileName: "style.css",
				source: readFileSync(src("style.css"), "utf8"),
			});
		},
	};
}

export default defineConfig({
	plugins: [emitStyle()],
	build: {
		outDir: "dist",
		lib: {
			entry: {
				index: src("index.ts"),
				github: src("github.ts"),
				s3: src("s3.ts"),
			},
			formats: ["es"],
		},
	},
});
