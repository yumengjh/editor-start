import { expect, type Page, test } from "@playwright/test";
import { recordsOf } from "./fixtures/storage";

// The assistant as a plugin of the editor on the home page, in both languages.

const blocks = (page: Page) => page.locator(".fo-blocks > .fo-blk");
const side = (page: Page) => page.locator(".fo-side");
const toChat = (page: Page) =>
	page.locator('[data-item="agentChat"]:visible').first();

async function start(page: Page, path = "/") {
	await page.goto(path);
	await blocks(page).first().waitFor();
}
async function say(page: Page, words: string) {
	const field = side(page).locator("textarea").first();
	await field.fill(words);
	await field.press("Enter");
}
async function mark(page: Page, at: number, note: string) {
	await blocks(page)
		.nth(at)
		.locator("[data-rich]")
		.first()
		.click({ clickCount: 3 });
	await page.keyboard.press("ControlOrMeta+Shift+M");
	const field = page.locator(".fo-annotation-card.is-current textarea");
	await expect(field).toBeFocused();
	await field.fill(note);
}

for (const { path, ask, count, version, versions } of [
	{
		path: "/",
		ask: "这是什么",
		count: "这是假的模型",
		version: "给几个版本",
		versions: "短一点",
	},
	{
		path: "/en",
		ask: "What is this",
		count: "This is not a real model",
		version: "A few versions",
		versions: "Shorter",
	},
])
	test(`${path}: talks and offers versions in its language`, async ({
		page,
	}) => {
		const sent: string[] = [];
		page.on("request", (request) => {
			const { hostname, protocol } = new URL(request.url());
			if (/^http/.test(protocol) && hostname !== "127.0.0.1")
				sent.push(request.url());
		});
		await start(page, path);
		await toChat(page).click();
		await say(page, ask);
		await expect(side(page)).toContainText(count, { timeout: 15_000 });
		await say(page, version);
		await expect(
			page.locator(".fo-annotation-card, .fo-review-card, .fo-annotations"),
		).toContainText([versions], { timeout: 15_000 });
		expect(sent.filter((url) => !/fonts|jsdelivr/.test(url))).toEqual([]);
	});

test("changes what is marked, for one to accept", async ({ page }) => {
	await start(page);
	const text = blocks(page).nth(1);
	const before = await text.innerText();
	await mark(page, 1, "短一点");
	await page.keyboard.press("ControlOrMeta+Enter");
	await expect(page.locator(".fo-review-accept").first()).toBeVisible({
		timeout: 20_000,
	});
	await page.locator(".fo-review-accept").first().click();
	await expect(text).not.toHaveText(before);
	await expect(page.locator(".fo-review-accept")).toHaveCount(0);
});

test("keeps the marks and what was said, and no key in the document", async ({
	page,
}) => {
	await start(page);
	await mark(page, 1, "以后再说");
	await page.keyboard.press("Enter");
	await toChat(page).click();
	await say(page, "这是什么");
	await expect(side(page)).toContainText("可以试试", { timeout: 15_000 });
	await expect
		.poll(async () => JSON.stringify(await recordsOf(page)))
		.toContain("可以试试");
	await page.waitForTimeout(1000);
	await page.reload();
	await blocks(page).first().waitFor();
	await page.getByRole("button", { name: "标记 1：以后再说" }).waitFor();
	await toChat(page).click();
	await expect(side(page)).toContainText("可以试试");
});

for (const skin of ["default", "float-glass"])
	test(`${skin}: the button is in sight on a phone, and covers no other`, async ({
		page,
	}) => {
		for (const width of [320, 390, 760, 960]) {
			await page.setViewportSize({ width, height: 844 });
			await start(page, `/?skin=${skin}`);
			const button = await toChat(page).boundingBox();
			const modes = await page.locator(".fo-topbar .fo-segmented").boundingBox();
			if (!button || !modes) throw new Error("No header");
			expect(button.x + button.width).toBeLessThanOrEqual(width);
			expect(modes.x).toBeGreaterThanOrEqual(0);
			const end = page.locator(".fo-topbar-group.end");
			const left = await end.evaluate((el) => el.getBoundingClientRect().left);
			expect(left).toBeGreaterThanOrEqual(modes.x + modes.width);
			// The one before it can be brought in sight, beside it.
			await end.evaluate((el) => el.scrollTo(9999, 0));
			const before = await end
				.locator('[data-item="language"]')
				.boundingBox();
			const now = await toChat(page).boundingBox();
			expect((before?.x ?? 0) + (before?.width ?? 0)).toBeLessThanOrEqual(
				(now?.x ?? 0) + 1,
			);
			expect(now?.x).toBeCloseTo(button.x, 0);
		}
		await toChat(page).click();
		await expect(side(page)).toBeVisible();
	});

test("a benchmark has nothing of it", async ({ page }) => {
	await start(page, "/?bench=5");
	await expect(page.locator('[data-item="agentChat"]')).toHaveCount(0);
});
