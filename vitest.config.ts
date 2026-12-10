import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
	resolve: {
		alias: {
			"@yumg/yueditor/versions": fileURLToPath(
				new URL("./packages/folio/src/versions.ts", import.meta.url),
			),
		},
	},
	test: {
		environment: "node",
		exclude: ["e2e/**", "node_modules/**", ".worktrees/**"],
	},
});
