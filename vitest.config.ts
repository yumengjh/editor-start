import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
	resolve: {
		alias: {
			...Object.fromEntries(
				["core", "edit", "review", "storage", "transfer", "versions"].map((name) => [
					`@yumg/yueditor/${name}`,
					fileURLToPath(
						new URL(`./packages/folio/src/${name}.ts`, import.meta.url),
					),
				]),
			),
			"@yumg/pi-mcp": fileURLToPath(
				new URL("./node_modules/@earendil-works/pi-mcp/dist", import.meta.url),
			),
			"@yumg/yuetodo/tasks": fileURLToPath(
				new URL("./packages/todo/src/tasks.ts", import.meta.url),
			),
		},
	},
	test: {
		environment: "node",
		exclude: ["e2e/**", "node_modules/**", ".worktrees/**"],
	},
});
