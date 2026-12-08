import { defineConfig, devices } from "@playwright/test";

// Parallel workers on one machine each pass their own E2E_PORT.
const port = process.env.E2E_PORT ?? "4173";

export default defineConfig({
	fullyParallel: true,
	forbidOnly: Boolean(process.env.CI),
	reporter: process.env.CI ? "github" : "list",
	retries: process.env.CI ? 2 : 0,
	testDir: "./e2e",
	// These run under their own configs: playwright.spike.config.ts, playwright.perf.config.ts.
	testIgnore: ["**/ime-spike.spec.ts", "**/perf.spec.ts"],
	use: {
		baseURL: `http://127.0.0.1:${port}`,
		trace: "on-first-retry",
	},
	webServer: {
		command: `NITRO_HOST=127.0.0.1 NITRO_PORT=${port} node .output/server/index.mjs`,
		env: { ...process.env, NITRO_HOST: "127.0.0.1", NITRO_PORT: port },
		reuseExistingServer: !process.env.CI,
		timeout: 120_000,
		url: `http://127.0.0.1:${port}/health`,
	},
	projects: [
		{
			name: "chromium",
			use: { ...devices["Desktop Chrome"] },
		},
	],
});
