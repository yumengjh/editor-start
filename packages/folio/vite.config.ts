import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const src = (file: string) =>
	fileURLToPath(new URL(`./src/${file}`, import.meta.url));

/** Emit the public stylesheets without importing CSS from the JS entries. */
function emitStyles(): Plugin {
	return {
		name: "folio-emit-styles",
		generateBundle() {
			const renderStyles = readFileSync(src("render.css"), "utf8");
			this.emitFile({
				type: "asset",
				fileName: "render.css",
				source: renderStyles,
			});
			for (const fileName of [
				"style.css",
				"modular.css",
				"toolbar.css",
				"counter.css",
			]) {
				const css = readFileSync(src(fileName), "utf8");
				this.emitFile({
					type: "asset",
					fileName,
					source:
						fileName === "style.css"
							? css.replace('@import "./render.css";', () => renderStyles)
							: css,
				});
			}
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
	const globals = mode === "globals";
	if (globals) {
		return {
			plugins: [
				{
					name: "folio-copy-umd-for-node",
					generateBundle(_options, bundle) {
						const umd = bundle["folio.umd.js"];
						if (umd?.type === "chunk") {
							this.emitFile({
								type: "asset",
								fileName: "folio.umd.cjs",
								source: umd.code,
							});
						}
					},
				},
			],
			build: {
				emptyOutDir: false,
				outDir: "dist",
				minify: true,
				lib: {
					entry: src("modular.ts"),
					name: "Folio",
					formats: ["iife", "umd"],
					fileName: (format) => `folio.${format}.js`,
				},
			},
		};
	}
	return {
		plugins: [react(), emitStyles()],
		define: standalone
			? { "process.env.NODE_ENV": JSON.stringify("production") }
			: {},
		build: {
			outDir: "dist",
			emptyOutDir: !standalone,
			sourcemap: false,
			minify: true,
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
							versions: src("versions.ts"),
							sync: src("sync.ts"),
							modular: src("modular.ts"),
							extensions: src("extensions.ts"),
							"features/formatting": src("features/formatting.ts"),
							"features/lists": src("features/lists.ts"),
							"features/links": src("features/links.ts"),
							"features/markdown": src("features/markdown.ts"),
							"features/snapshots": src("features/snapshots.ts"),
							"features/toolbar": src("features/toolbar.ts"),
							"features/counter": src("features/counter.ts"),

							"modular-react": src("modular-react.tsx"),
							vue: src("vue.ts"),
							render: src("render.ts"),
							"render-react": src("render-react.tsx"),
							"render-vue": src("render-vue.ts"),
							"render-server": src("render-server.ts"),
							"load-full": src("load-full.ts"),
						},
						formats: ["es"],
					},
			// The standalone build stays one file to copy next to a page: its
			// lazily loaded parts (versions, windowing…) are inlined. The ESM
			// build keeps them as chunks fetched on first use, and leaves
			// CodeMirror (a dependency, imported only by the large-document
			// source editor's chunk) to the app's bundler.
			rollupOptions: standalone
				? { output: { inlineDynamicImports: true } }
				: {
						external: [
							/^react($|\/)/,
							/^react-dom($|\/)/,
							/^vue($|\/)/,
							/^@codemirror\//,
						],
					},
		},
	};
});
