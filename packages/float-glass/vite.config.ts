import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const src = (file: string) =>
	fileURLToPath(new URL(`./src/${file}`, import.meta.url));

/** The parts on their own, and all of them as style.css. No JS imports CSS. */
function emitStyles(): Plugin {
	return {
		name: "float-glass-emit-styles",
		generateBundle() {
			const read = (name: string) => readFileSync(src(name), "utf8");
			const reader = read("reader.css");
			const parts = {
				"tokens.css": read("tokens.css"),
				"ui.css": read("ui.css"),
				"editor.css": read("editor.css").replace(
					'@import "./reader.css";',
					() => reader,
				),
			};
			const files = {
				...parts,
				"reader.css": reader,
				"style.css": Object.values(parts).join("\n"),
			};
			for (const [fileName, source] of Object.entries(files))
				this.emitFile({ type: "asset", fileName, source });
		},
	};
}

export default defineConfig({
	plugins: [react(), emitStyles()],
	build: {
		outDir: "dist",
		lib: {
			entry: {
				index: src("index.ts"),
				react: src("react.tsx"),
				glass: src("glass.ts"),
				panels: src("panels.ts"),
				bend: src("bend.ts"),
				light: src("light.ts"),
			},
			formats: ["es"],
		},
		rollupOptions: {
			// No comments with the full path of the files they are from.
			experimental: { attachDebugInfo: "none" },
			external: [/^react($|\/)/],
		},
	},
});
