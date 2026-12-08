import { defineConfig, devices } from "@playwright/test";

/**
 * IME × cross-block selection spike (wave 1, T6). Opens the self-contained
 * prototype in prototypes/ime-selection straight from file://: no build and
 * no web server. Run it with:
 *
 *   node_modules/.bin/playwright test -c playwright.spike.config.ts
 *
 * Both Chromium builds that Playwright ships are covered: the headless shell
 * (Playwright's default) and the full browser in new headless mode.
 */
export default defineConfig({
	testDir: "./e2e",
	testMatch: "ime-spike.spec.ts",
	outputDir: "test-results/ime-spike",
	fullyParallel: true,
	forbidOnly: Boolean(process.env.CI),
	reporter: "list",
	use: {
		baseURL: new URL("./prototypes/ime-selection/", import.meta.url).href,
		trace: "retain-on-failure",
	},
	projects: [
		{
			name: "chromium-headless-shell",
			use: { ...devices["Desktop Chrome"] },
		},
		{
			name: "chromium",
			use: { ...devices["Desktop Chrome"], channel: "chromium" },
		},
	],
});
