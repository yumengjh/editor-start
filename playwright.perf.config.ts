import { defineConfig, devices } from "@playwright/test";

/**
 * Large-document performance suite (e2e/perf.spec.ts), separate from the
 * regular e2e tests. It measures the production build: run `pnpm bench`, or
 * after a build, `playwright test -c playwright.perf.config.ts`. Its server
 * uses its own port (PERF_PORT, default 4273), so it never collides with the
 * regular suite.
 */
const PORT = Number(process.env.PERF_PORT ?? 4273);

// e2e/perf.spec.ts skips itself unless this config loaded it.
process.env.FOLIO_PERF = "1";

export default defineConfig({
	testDir: "./e2e",
	testMatch: "perf.spec.ts",
	// Measurements must not compete with each other for the CPU.
	fullyParallel: false,
	workers: 1,
	retries: 0,
	reporter: "list",
	// Each size sets its own, longer timeout from its phase limits.
	timeout: 60_000,
	use: {
		...devices["Desktop Chrome"],
		baseURL: `http://127.0.0.1:${PORT}`,
		trace: "off",
	},
	webServer: {
		command: `NITRO_HOST=127.0.0.1 NITRO_PORT=${PORT} node .output/server/index.mjs`,
		env: { ...process.env, NITRO_HOST: "127.0.0.1", NITRO_PORT: String(PORT) },
		reuseExistingServer: false,
		timeout: 120_000,
		url: `http://127.0.0.1:${PORT}/health`,
	},
	projects: [{ name: "perf", use: { ...devices["Desktop Chrome"] } }],
});
