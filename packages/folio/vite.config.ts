import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const src = (file: string) =>
	fileURLToPath(new URL(`./src/${file}`, import.meta.url));

/** Ship the stylesheet as dist/style.css (it is not imported from JS). */
function emitStyles(): Plugin {
	return {
		name: "folio-emit-styles",
		generateBundle() {
			this.emitFile({
				type: "asset",
				fileName: "style.css",
				source: readFileSync(src("style.css"), "utf8"),
			});
		},
	};
}

/**
 * `vite build`                   → dist/{index,react,core}.js (ESM, React as a peer)
 * `vite build --mode standalone` → dist/folio.standalone.js (React bundled in,
 *                                  for <script type="module"> pages without a build step)
 */
export default defineConfig(({ mode }) => {
	const standalone = mode === "standalone";
	return {
		plugins: [react(), emitStyles()],
		define: standalone
			? { "process.env.NODE_ENV": JSON.stringify("production") }
			: {},
		build: {
			outDir: "dist",
			emptyOutDir: !standalone,
			sourcemap: true,
			minify: standalone,
			lib: standalone
				? {
						entry: src("index.ts"),
						formats: ["es"],
						fileName: () => "folio.standalone.js",
					}
				: {
						entry: {
							index: src("index.ts"),
							react: src("react.ts"),
							core: src("core.ts"),
						},
						formats: ["es"],
					},
			rollupOptions: standalone
				? {}
				: { external: [/^react($|\/)/, /^react-dom($|\/)/] },
		},
	};
});
