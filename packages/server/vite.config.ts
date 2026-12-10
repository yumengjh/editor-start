import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
	resolve: {
		alias: {
			"@yumg/yueditor/versions": fileURLToPath(
				new URL("../folio/src/versions.ts", import.meta.url),
			),
		},
	},
	build: {
		target: "es2022",
		outDir: "dist",
		lib: {
			entry: {
				index: "src/index.ts",
				hono: "src/hono.ts",
				"storage/memory": "src/storage/memory.ts",
				"storage/sql": "src/storage/sql.ts",
				"storage/node-sqlite": "src/storage/node-sqlite.ts",
			},
			formats: ["es"],
			fileName: (_format, entry) => `${entry}.js`,
		},
		rolldownOptions: { external: [/^node:/] },
	},
});
