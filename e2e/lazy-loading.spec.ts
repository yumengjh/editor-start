/**
 * Parts downloaded on first use (version history, source view, find,
 * windowing) on a slow or broken network: a notice while the download takes
 * a moment, a retry when it fails, and the editor keeps working throughout.
 */
import { expect, type Page, test } from "@playwright/test";

// Patterns end in `*` so they also match a retry, which adds a query to the URL.

/** Hold matching chunk requests for `ms`, then let them through. */
async function slow(page: Page, pattern: string, ms: number) {
	await page.route(pattern, async (route) => {
		await new Promise((resolve) => setTimeout(resolve, ms));
		await route.continue();
	});
}

/** Fail matching chunk requests until `heal()` is called. */
async function broken(page: Page, pattern: string) {
	await page.route(pattern, (route) => route.abort("failed"));
	return () => page.unroute(pattern);
}

test.beforeEach(({ page }) => {
	// A failed chunk is reported to the console by design; keep page errors strict.
	page.on("pageerror", (error) => {
		throw error;
	});
});

test("version history: says it is loading on a slow network, retries after a failure", async ({
	page,
}) => {
	const heal = await broken(page, "**/VersionsOverlay-*.js*");
	await page.goto("/");
	await expect(page.locator(".fo-blocks .fo-blk").first()).toBeVisible();
	const history = page.getByRole("button", { name: "版本历史", exact: true });
	await history.click();
	const alert = page.getByRole("alert");
	await expect(alert).toContainText("版本历史加载失败");
	// The editor underneath is still there and editable.
	await expect(page.locator(".fo-blocks .fo-blk").first()).toBeVisible();

	await heal();
	await slow(page, "**/VersionsOverlay-*.js*", 1200);
	await alert.getByRole("button", { name: "重试" }).click();
	await expect(page.getByText("正在加载版本历史…")).toBeVisible();
	await expect(page.locator(".fo-versions")).toBeVisible({ timeout: 10_000 });
	await expect(page.getByText("正在加载版本历史…")).toHaveCount(0);
});

test("source view: a failed download can be closed back to WYSIWYG", async ({ page }) => {
	const heal = await broken(page, "**/SourceViews-*.js*");
	await page.goto("/");
	await expect(page.locator(".fo-blocks .fo-blk").first()).toBeVisible();
	await page.getByRole("tab", { name: "源码" }).click();
	const alert = page.getByRole("alert");
	await expect(alert).toContainText("源码视图加载失败");
	await alert.getByRole("button", { name: "关闭" }).click();
	await expect(page.getByRole("tab", { name: "所见即所得" })).toHaveAttribute("aria-selected", "true");
	await expect(page.locator(".fo-blocks .fo-blk").first()).toBeVisible();

	// Once the network is back, the same switch works.
	await heal();
	await page.getByRole("tab", { name: "源码" }).click();
	await expect(page.locator(".fo-md-source textarea")).toBeVisible();
});

test("CodeMirror source editor: slow and failed downloads, then retry", async ({ page }) => {
	const heal = await broken(page, "**/CmSource-*.js*");
	await page.goto("/?virtualSource=1");
	await expect(page.locator(".fo-blocks .fo-blk").first()).toBeVisible();
	await page.getByRole("tab", { name: "源码" }).click();
	const alert = page.getByRole("alert");
	await expect(alert).toContainText("源码视图加载失败");
	await heal();
	await slow(page, "**/CmSource-*.js*", 1200);
	await alert.getByRole("button", { name: "重试" }).click();
	await expect(page.getByText("正在加载源码视图…")).toBeVisible();
	await expect(page.locator(".fo-md-source .cm-content")).toBeVisible({ timeout: 10_000 });
	await expect(page.locator(".fo-load-notice .fo-load-card")).toHaveCount(0);
});

test("emoji panel: a failed download can be retried, a slow one shows a notice", async ({ page }) => {
	const heal = await broken(page, "**/EmojiPanel-*.js*");
	await page.goto("/");
	await page.locator(".fo-blocks .fo-blk [data-rich]").first().click();
	await page.getByRole("button", { name: "表情", exact: true }).click();
	const alert = page.getByRole("alert");
	await expect(alert).toContainText("表情加载失败");
	await heal();
	await slow(page, "**/EmojiPanel-*.js*", 1200);
	await alert.getByRole("button", { name: "重试" }).click();
	await expect(page.getByText("正在加载表情…")).toBeVisible();
	await expect(page.locator(".fo-emoji-panel")).toBeVisible({ timeout: 10_000 });
});

test("find: a slow download shows a notice, then the panel", async ({ page }) => {
	await slow(page, "**/FindPanel-*.js*", 1200);
	await page.goto("/");
	await page.locator(".fo-blocks .fo-blk [data-rich]").first().click();
	await page.keyboard.press("ControlOrMeta+f");
	await expect(page.getByText("正在加载查找…")).toBeVisible();
	await expect(page.locator(".fo-find")).toBeVisible({ timeout: 10_000 });
	await expect(page.getByText("正在加载查找…")).toHaveCount(0);
});

test("long document: a failed windowing download shows a retry instead of an empty page", async ({
	page,
}) => {
	const heal = await broken(page, "**/virtualRuntime-*.js*");
	await page.goto("/?bench=5000");
	const alert = page.getByRole("alert");
	await expect(alert).toContainText("长文档视图加载失败");
	await heal();
	await alert.getByRole("button", { name: "重试" }).click();
	await expect(page.locator(".fo-blocks-virtual")).toBeVisible({ timeout: 10_000 });
	expect(await page.locator(".fo-blocks-virtual .fo-blk").count()).toBeLessThan(400);
});

test("a document past the threshold is not drawn whole first, unless the code never comes", async ({
	page,
}) => {
	await slow(page, "**/virtualRuntime-*.js*", 1200);
	await page.goto("/?bench=600");
	await expect(page.locator(".fo-blocks[data-loading] .fo-load-card")).toBeVisible();
	expect(await page.locator(".fo-blocks .fo-blk").count()).toBe(0);
	await expect(page.locator(".fo-blocks-virtual .fo-blk").first()).toBeVisible();

	await page.unrouteAll({ behavior: "ignoreErrors" });
	await broken(page, "**/virtualRuntime-*.js*");
	await page.reload();
	await expect(page.locator(".fo-blocks > .fo-blk")).toHaveCount(600);
});

test("a quick download shows no notice at all", async ({ page }) => {
	await page.goto("/");
	await page.locator(".fo-blocks .fo-blk [data-rich]").first().click();
	await page.keyboard.press("ControlOrMeta+f");
	await expect(page.locator(".fo-find")).toBeVisible();
	await expect(page.locator(".fo-load-notice .fo-load-card")).toHaveCount(0);
});
