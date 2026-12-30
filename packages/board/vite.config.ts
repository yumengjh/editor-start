import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const src = (file: string) =>
	fileURLToPath(new URL(`./src/${file}`, import.meta.url));

/** The stylesheet is its own file: no JS entry imports it. */
function emitStyle(): Plugin {
	return {
		name: "board-emit-style",
		generateBundle() {
			this.emitFile({
				type: "asset",
				fileName: "style.css",
				source: readFileSync(src("style.css"), "utf8"),
			});
		},
	};
}

export default defineConfig(({ mode }) =>
	mode === "iife"
		? {
				build: {
					emptyOutDir: false,
					outDir: "dist",
					lib: {
						entry: src("index.ts"),
						name: "YueBoard",
						formats: ["iife"],
						fileName: () => "yueboard.iife.js",
					},
				},
			}
		: {
				plugins: [react(), emitStyle()],
				build: {
					outDir: "dist",
					lib: {
						entry: {
							index: src("index.ts"),
							block: src("block.ts"),
							page: src("page.ts"),
							react: src("react.tsx"),
							vue: src("vue.ts"),
							render: src("render.ts"),
							reader: src("reader.ts"),
						},
						formats: ["es"],
					},
					rollupOptions: { external: [/^react($|\/)/, /^vue($|\/)/] },
				},
			},
);
