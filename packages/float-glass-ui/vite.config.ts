import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const file = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export const aliases = [
	{ find: /^@yumg\/float-glass-ui$/, replacement: file("./src/index.ts") },
	{ find: "@yumg/float-glass-ui/style.css", replacement: file("./style.css") },
	{
		find: /^@yumg\/float-glass$/,
		replacement: file("../float-glass/dist/index.js"),
	},
	{
		find: "@yumg/float-glass/react",
		replacement: file("../float-glass/dist/react.js"),
	},
	{
		find: "@yumg/float-glass/tokens.css",
		replacement: file("../float-glass/dist/tokens.css"),
	},
	{
		find: "@yumg/float-glass/ui.css",
		replacement: file("../float-glass/dist/ui.css"),
	},
];

export default defineConfig(({ command, mode }) => {
	const example = command === "serve" || mode === "example";
	return {
		root: example ? file("./examples") : file("."),
		plugins: [
			react(),
			!example && {
				name: "float-glass-style-types",
				generateBundle() {
					this.emitFile({
						type: "asset",
						fileName: "style.css.d.ts",
						source: "export {};\n",
					});
				},
			},
		],
		resolve: { alias: aliases, dedupe: ["react", "react-dom"] },
		server: { fs: { allow: [file("../../")] } },
		build: example
			? { outDir: file("./examples/dist"), emptyOutDir: true }
			: {
					lib: {
						entry: {
							index: file("./src/index.ts"),
							style: file("./style.css"),
						},
						formats: ["es"],
					},
					cssCodeSplit: true,
					rollupOptions: {
						external: [/^react($|\/)/, /^@yumg\/float-glass($|\/react$)/],
						output: {
							banner: '"use client";',
							assetFileNames: "[name][extname]",
						},
					},
				},
	};
});
