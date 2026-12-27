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

test("marks: said in the list, gone when it starts again", async ({ page }) => {
	await page.setViewportSize({ width: 1300, height: 900 });
	await page.goto("/trial");
	await page.locator('[data-part="marks"] button').click();
	const first = page.locator(".fo-blocks [data-rich]").nth(1);
	await expect(page.locator('.fo-format-toolbar [title^="标记"]')).toBeEnabled();
	await first.click({ position: { x: 5, y: 12 } });
	await page.keyboard.press("Home");
	for (let i = 0; i < 4; i++) await page.keyboard.press("Shift+ArrowRight");
	await page.keyboard.press("ControlOrMeta+Shift+m");
	await page.keyboard.type("换个说法");
	await page.keyboard.press("Enter");
	// This page has its tools at the top; where they are at the bottom, a card is above them.
	await page.locator(".folio").evaluate((el) => el.setAttribute("data-toolbar", "bottom"));
	const toolbar = await page.locator(".fo-format-toolbar").boundingBox();
	// A narrow window.
	await page.setViewportSize({ width: 900, height: 900 });
	await page.locator(".fo-annotations > button").click();
	const card = page.locator(".fo-annotation-card.is-below");
	await expect(card).toBeVisible();
	await page.waitForTimeout(400);
	const box = await card.boundingBox();
	expect((box?.y ?? 0) + (box?.height ?? 999)).toBeLessThanOrEqual(toolbar?.y ?? 0);
	await page.locator('[data-part="back"]').click();
	await expect(page.locator('[data-part="marks"]')).toContainText("标了 1 处");
	await page.locator('[data-part="marks"] button').click();
	await expect(page.locator(".fo-annotations > button")).toHaveCount(1);
	await page.locator('[data-part="more"]').click();
	await page.getByRole("menuitem", { name: "这一篇重新来" }).click();
	await expect(page.locator(".fo-annotations > button")).toHaveCount(0);
});

test("what is typed before there is a card goes to the mark, not to the text", async ({
	page,
}) => {
	let release = () => {};
	const wait = new Promise<void>((done) => {
		release = done;
	});
	// The part that draws cards is on its way for long.
	let held = 0;
	await page.route("**/*.js", async (route) => {
		const response = await route.fetch();
		if ((await response.text()).includes("fo-annotation-controls")) {
			held++;
			await wait;
		}
		await route.fulfill({ response });
	});
	await page.setViewportSize({ width: 1300, height: 900 });
	await page.goto("/trial#mark");
	const first = page.locator(".fo-blocks [data-rich]").nth(1);
	await first.click({ position: { x: 5, y: 12 } });
	const text = await first.innerText();
	await page.keyboard.press("Home");
	for (let i = 0; i < 4; i++) await page.keyboard.press("Shift+ArrowRight");
	await page.keyboard.press("ControlOrMeta+Shift+m");
	await page.keyboard.type("early");
	await expect(page.locator(".ya-early textarea")).toHaveValue("early");
	expect(held).toBe(1);
	release();
	const field = page.locator(".fo-annotation-card textarea");
	await expect(field).toBeFocused();
	await page.keyboard.type("!");
	await expect(field).toHaveValue("early!");
	expect(await first.innerText()).toBe(text);
});

test("the note is copied from the menu", async ({ page }) => {
	await page.goto("/trial#mark");
	await page.locator(".fo-blocks > .fo-blk").first().waitFor();
	const more = page.getByRole("button", { name: "更多" });
	for (const name of ["复制全文", "复制全文 Markdown"]) {
		await more.click();
		await page.getByRole("menuitem", { name, exact: true }).click();
		await expect(page.locator('[data-part="toast"]')).toHaveText("已经复制");
		// It fades out.
		await expect(page.getByRole("menuitem")).toHaveCount(0);
	}
});
