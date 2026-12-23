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
			const parts = ["tokens.css", "ui.css", "editor.css"].map((fileName) => ({
				fileName,
				source: readFileSync(src(fileName), "utf8"),
			}));
			const all = parts.map((part) => part.source).join("\n");
			for (const part of [...parts, { fileName: "style.css", source: all }])
				this.emitFile({ type: "asset", ...part });
		},
	};
}

export default defineConfig({
	plugins: [react(), emitStyles()],
	build: {
		outDir: "dist",
		lib: {
			entry: { index: src("index.ts"), react: src("react.tsx") },
			formats: ["es"],
		},
		rollupOptions: {
			// No comments with the full path of the files they are from.
			experimental: { attachDebugInfo: "none" },
			external: [/^react($|\/)/],
		},
	},
});
