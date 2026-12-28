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
 * No comments that say which file each part is from: with dependencies outside
 * the package they hold the full path on the computer that built it.
 */
const experimental = { attachDebugInfo: "none" } as const;

const bundledReact = { "process.env.NODE_ENV": JSON.stringify("production") };

const globalBuilds = new Map([
	["globals", { entry: "modular.ts", basename: "folio" }],
	["cdn-full", { entry: "index.ts", basename: "folio.full" }],
	["cdn-render", { entry: "render.ts", basename: "folio.render" }],
]);

function copyModularUmdForNode(): Plugin {
	return {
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
	};
}

export default defineConfig(({ mode }) => {
	const standalone = mode === "standalone";
	const globalBuild = globalBuilds.get(mode);
	if (globalBuild) {
		const full = mode === "cdn-full";
		const plugins = [];
		if (full) plugins.push(react());
		if (mode === "globals") plugins.push(copyModularUmdForNode());
		return {
			plugins,
			define: full ? bundledReact : {},
			build: {
				emptyOutDir: false,
				outDir: "dist",
				minify: true,
				lib: {
					entry: src(globalBuild.entry),
					name: "Folio",
					formats: mode === "cdn-render" ? ["iife"] : ["iife", "umd"],
					fileName: (format) => `${globalBuild.basename}.${format}.js`,
				},
				rolldownOptions: {
					experimental,
					output: { codeSplitting: false, extend: true },
				},
			},
		};
	}
	return {
		plugins: [react(), emitStyles()],
		define: standalone ? bundledReact : {},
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
							review: src("review.ts"),
							edit: src("edit.ts"),
							storage: src("storage.ts"),
							transfer: src("transfer.ts"),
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
				? { experimental, output: { inlineDynamicImports: true } }
				: {
						experimental,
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
