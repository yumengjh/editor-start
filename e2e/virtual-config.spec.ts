import { expect, type Page, test } from "@playwright/test";
import type {} from "../packages/folio/bench/types";

const ROW = ".fo-blocks-virtual [data-virtual-index]";
const SOURCE = ".fo-md-source .cm-content";
const PREVIEW = ".fo-preview-virtual";

async function openBench(page: Page, blocks: number, query: string) {
	await page.goto(`/?bench=${blocks}&${query}`);
	await page.waitForFunction(() => window.__folioBench?.status === "ready");
}

async function settle(page: Page) {
	await page.evaluate(() => window.__folioBench?.probes.settle(10, 10_000));
}

function observeVirtualChunks(page: Page) {
	const chunks = new Set<string>();
	page.on("request", (request) => {
		const path = new URL(request.url()).pathname;
		const match =
			/\/(SourceViews|CmSource|VirtualPreview|virtualRuntime)-[\w-]+\.js$/.exec(path);
		if (match) chunks.add(match[1]);
	});
	return chunks;
}

test("custom thresholds virtualize a small document and disabled preload waits for each mode", async ({
	page,
}) => {
	const requested = observeVirtualChunks(page);
	await openBench(
		page,
		80,
		"virtualizeAfter=20&sourceAfter=30&previewAfter=40&preload=0&preloadAfter=0",
	);
	await expect(page.locator(ROW).first()).toBeVisible();

	const source = page.getByRole("tab", { name: "源码" });
	const preview = page.getByRole("tab", { name: "预览" });
	await preview.hover();
	await preview.focus();
	await source.hover();
	await source.focus();
	await settle(page);
	expect([...requested]).toEqual(["virtualRuntime"]);

	await source.click();
	await expect(page.locator(SOURCE)).toBeVisible();
	expect([...requested].sort()).toEqual(["CmSource", "SourceViews", "virtualRuntime"]);

	await preview.click();
	await expect(page.locator(PREVIEW)).toBeVisible();
	expect(requested.has("VirtualPreview")).toBe(true);
});

test("idle preloading requests all three modes' chunks before their render thresholds", async ({
	page,
}) => {
	const requested = observeVirtualChunks(page);
	await openBench(
		page,
		80,
		"virtualizeAfter=100&sourceAfter=100&previewAfter=100&preload=idle&preloadAfter=10",
	);
	await expect.poll(() => [...requested].sort()).toEqual([
		"CmSource",
		"SourceViews",
		"VirtualPreview",
		"virtualRuntime",
	]);
	await expect(page.locator(".fo-blocks > .fo-blk")).toHaveCount(80);
	await expect(page.locator(ROW)).toHaveCount(0);
});

test("boolean query switches take precedence over custom thresholds", async ({ page }) => {
	await openBench(
		page,
		80,
		"virtualize=0&virtualizeAfter=0&virtualSource=1&sourceAfter=100&virtualPreview=0&previewAfter=0",
	);
	await expect(page.locator(".fo-blocks > .fo-blk")).toHaveCount(80);
	await expect(page.locator(ROW)).toHaveCount(0);

	await page.getByRole("tab", { name: "源码" }).click();
	await expect(page.locator(SOURCE)).toBeVisible();
	await page.getByRole("tab", { name: "预览" }).click();
	await expect(page.locator(".fo-preview")).toBeVisible();
	await expect(page.locator(PREVIEW)).toHaveCount(0);
});

test("more WYSIWYG overscan mounts more rows", async ({ page }) => {
	const blocks = 240;
	const rows = page.locator(ROW);
	const counts: number[] = [];
	for (const screens of [0, 6]) {
		await openBench(
			page,
			blocks,
			`virtualizeAfter=20&overscanBefore=0&overscanAfter=${screens}`,
		);
		await expect(rows.first()).toBeVisible();
		await settle(page);
		counts.push(await rows.count());
	}
	expect(counts[1]).toBeGreaterThan(counts[0]);
	expect(counts[1]).toBeLessThan(blocks);
});
