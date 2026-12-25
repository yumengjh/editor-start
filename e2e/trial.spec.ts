import { expect, test } from "@playwright/test";

// The page to try out the review of proposed changes (src/routes/trial.tsx).

test.beforeEach(({ page }) => {
	page.on("pageerror", (error) => {
		throw error;
	});
});

const NOTES = [
	"meeting",
	"since",
	"polish",
	"trip",
	"moves",
	"house",
	"rewrite",
	"code",
	"two",
	"long",
];

test("the list has all of them", async ({ page }) => {
	await page.goto("/trial");
	const rows = page.locator('[data-part="rows"] button');
	await expect(rows).toHaveCount(NOTES.length);
	for (const row of await rows.all()) await expect(row).toContainText(" 处");
});

for (const note of NOTES)
	test(`${note} shows what is asked where it is`, async ({ page }) => {
		await page.goto(`/trial#${note}`);
		// With much to change it begins with how it would be.
		await page
			.locator(".fo-review-switch button", { hasText: "对照" })
			.click();
		await expect(page.locator(".fo-review-row").first()).toBeVisible();
		await page.getByRole("button", { name: "返回" }).click();
		await expect(page.locator('[data-part="rows"]')).toBeVisible();
	});

test("what was decided is told in the list, until one starts again", async ({
	page,
}) => {
	await page.goto("/trial#code");
	const row = page.locator('[data-part="rows"] button', {
		hasText: "脚本备忘",
	});
	const bar = page.locator(".fo-review-bar");
	const back = page.getByRole("button", { name: "返回" });
	await bar.locator(".fo-review-accept").click();
	await back.click();
	await expect(row).toContainText("1 处");
	await row.click();
	await bar.locator(".fo-review-reject").click();
	await back.click();
	await expect(row).toContainText("接受 1 · 拒绝 1");
	await row.click();
	await page.getByRole("button", { name: "更多" }).click();
	await page.getByRole("menuitem", { name: "这一篇重新来" }).click();
	await back.click();
	await expect(row).toContainText("2 处");
});

test("the AI proposes more, and the three ways to see it are explained", async ({
	page,
}) => {
	await page.goto("/trial#meeting");
	await expect(page.locator(".fo-review-bar")).toBeVisible();
	const count = page.locator(".fo-review-switch button", { hasText: "对照" });
	const before = await count.innerText();
	const more = page.getByRole("button", { name: "更多" });
	await more.click();
	await page.getByRole("menuitem", { name: "模拟 AI 改一处" }).click();
	await expect(page.locator('[data-part="toast"]')).toContainText("AI 想");
	await expect(count).not.toHaveText(before);
	await more.click();
	await page.getByRole("menuitem", { name: "编辑、对照、改后" }).click();
	const sheet = page.getByRole("dialog", { name: "三种看法" });
	await expect(sheet).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(sheet).toHaveCount(0);
});

test("fits a phone", async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto("/trial");
	await expect(page.locator('[data-part="rows"] button')).toHaveCount(10);
	const wide = () =>
		page.evaluate(
			() => document.documentElement.scrollWidth - window.innerWidth,
		);
	expect(await wide()).toBeLessThanOrEqual(0);
	await page.goto("/trial#trip");
	await expect(page.locator(".fo-blk").first()).toBeVisible();
	expect(await wide()).toBeLessThanOrEqual(0);
});
