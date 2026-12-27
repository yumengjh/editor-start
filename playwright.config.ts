import { defineConfig, devices } from "@playwright/test";

// Parallel workers on one machine each pass their own E2E_PORT.
const port = process.env.E2E_PORT ?? "4173";
const baseURL = `http://127.0.0.1:${port}`;
// The specs describe the editor's own look. E2E_SKIN=float-glass runs them in
// the other one; float-glass.spec.ts and theme-switch.spec.ts choose themselves.
const skin = process.env.E2E_SKIN ?? "default";
// E2E_BROWSER=webkit runs them in the engine of Safari, as far as Playwright has it.
const browser = process.env.E2E_BROWSER === "webkit" ? "webkit" : "chromium";

export default defineConfig({
	fullyParallel: true,
	forbidOnly: Boolean(process.env.CI),
	reporter: process.env.CI ? "github" : "list",
	retries: process.env.CI ? 2 : 0,
	testDir: "./e2e",
	// These run under their own configs: playwright.spike.config.ts, playwright.perf.config.ts.
	testIgnore: ["**/ime-spike.spec.ts", "**/perf.spec.ts"],
	use: {
		baseURL,
		storageState: {
			cookies: [],
			origins: [
				{
					origin: baseURL,
					localStorage: [
						{ name: "skin", value: skin },
						// With the editor's own header; the home page has a spec of its own.
						{ name: "folio-header", value: "1" },
					],
				},
			],
		},
		trace: "on-first-retry",
	},
	webServer: {
		command: `NITRO_HOST=127.0.0.1 NITRO_PORT=${port} node .output/server/index.mjs`,
		env: { ...process.env, NITRO_HOST: "127.0.0.1", NITRO_PORT: port },
		reuseExistingServer: !process.env.CI,
		timeout: 120_000,
		url: `${baseURL}/health`,
	},
	projects: [
		{
			name: browser,
			use: {
				...devices[browser === "webkit" ? "Desktop Safari" : "Desktop Chrome"],
			},
		},
	],
});
