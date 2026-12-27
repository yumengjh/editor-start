import { expect, type Page, test } from "@playwright/test";

/*
 * A text that is too long to be given to a model as a whole: a rule for all of
 * it, and work that is done part by part.
 */

test.use({ locale: "zh-CN", viewport: { width: 1440, height: 860 } });

const text = Array.from(
	{ length: 6 },
	(_, s) =>
		`## 第 ${s + 1} 节\n\n${Array.from(
			{ length: 50 },
			(_, i) =>
				`第 ${s + 1} 节的第 ${i} 段，其实这里非常详细地说明了缓存怎么失效，然后也说了什么时候会同步到别的设备上去。`,
		).join("\n\n")}`,
).join("\n\n");

const side = (page: Page) => page.locator(".fo-side");

async function open(page: Page) {
	await page.addInitScript(() =>
		localStorage.setItem("folio:side:agent", JSON.stringify({ docked: true })),
	);
	await page.goto("/");
	await page.locator(".fo-blocks > .fo-blk").first().waitFor();
	await page.getByRole("tab", { name: /源码/ }).click();
	await page.locator("textarea").first().click();
	await page.keyboard.press("ControlOrMeta+a");
	await page.keyboard.insertText(text);
	await page.getByRole("tab", { name: /所见即所得/ }).click();
	await page.locator(".fo-blk-heading").first().waitFor();
	await page.locator('[data-item="agentChat"]:visible').first().click();
}

async function use(page: Page, tool: string, args: object) {
	await side(page)
		.locator("textarea")
		.first()
		.fill(`工具 ${tool} ${JSON.stringify(args)}`);
	await side(page).getByRole("button", { name: "发送" }).click();
}

test("a word becomes another one in all of the text, without reading it", async ({
	page,
}) => {
	await open(page);
	const rule = { words: [{ from: "缓存", to: "快取" }], why: "统一" };
	await use(page, "replace_words", { ...rule, preview: true });
	await expect(side(page).locator(".ya-run").last()).toContainText(
		'"places":300',
	);
	await expect(side(page).locator(".ya-changed:visible")).toHaveCount(0);

	await use(page, "replace_words", rule);
	await expect(side(page).locator(".ya-changed:visible").last()).toContainText(
		"改了 300 段",
	);
	const bar = page.locator(".fo-review-controls");
	await bar.getByText("改后").click();
	await page
		.getByRole("button", { name: /全部接受|接受全部/ })
		.first()
		.click();
	await expect(side(page).locator(".ya-changed:visible").last()).toContainText(
		"接受了",
	);
	await expect(page.locator(".fo-blk", { hasText: "快取" }).first()).toBeVisible();
	await expect(page.locator(".fo-blk", { hasText: "缓存" })).toHaveCount(0);
});

test("the first part is shown, then the others are done, and it says how far it is", async ({
	page,
}) => {
	await open(page);
	await use(page, "work_through", { task: "改短" });
	const parts = side(page).locator(".ya-parts");
	await expect(parts).toBeVisible();
	const on = side(page).getByRole("button", { name: /接着做完 \d 份/ });
	await expect(on).toBeVisible();
	await expect(side(page).locator(".ya-asked").last()).toContainText("token");
	// Something of the first one can be looked at while it asks.
	await expect(page.locator(".fo-review-controls")).toBeVisible();
	await on.click();
	await expect(parts.locator(".ya-plan-count")).toHaveText(/^(\d+)\/\1$/, {
		timeout: 15_000,
	});
	await expect(side(page).locator(".ya-changed:visible").last()).toContainText(
		"改了 300 段",
		{ timeout: 15_000 },
	);
});

test("what was left can be done later", async ({ page }) => {
	await open(page);
	await use(page, "work_through", { task: "改短" });
	await side(page).getByRole("button", { name: "先到这里" }).click();
	await expect(side(page).locator(".ya-parts .ya-plan-count")).toHaveText(
		/^1\//,
	);
	await expect(side(page).locator(".ya-changed:visible").last()).toBeVisible();
	await use(page, "work_through", { resume: true });
	await expect(
		side(page).locator(".ya-parts .ya-plan-count").last(),
	).toHaveText(/^(\d+)\/\1$/, { timeout: 15_000 });
});
