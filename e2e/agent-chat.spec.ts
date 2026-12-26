import { devices, expect, type Page, test } from "@playwright/test";

// The whole way: the field, the loop, the tools and the review, with a model
// that is played on the page (src/components/trial/pretend.ts).

const side = (page: Page) => page.locator(".fo-side");
const field = (page: Page) => side(page).locator("textarea").first();
const block = (page: Page, at: number) =>
	page.locator(".fo-blocks > .fo-blk").nth(at);
const card = (page: Page) => side(page).locator(".ya-changed:visible").last();

async function open(page: Page) {
	await page.goto("/trial#mark");
	await block(page, 0).waitFor();
	// Outside the editor on a phone, in its corner elsewhere.
	await page
		.locator('[data-part="talk"]:visible, [data-item="agentChat"]:visible')
		.click();
	await field(page).waitFor();
}
async function say(page: Page, words: string) {
	await field(page).fill(words);
	await side(page).getByRole("button", { name: "发送" }).click();
}

test.describe("a conversation", () => {
	test.use({ viewport: { width: 1440, height: 860 } });
	test("proposes in the document, and knows what was decided", async ({
		page,
	}) => {
		await open(page);
		await say(page, "改短一点");
		await expect(card(page)).toContainText("3 段等你看", { timeout: 20_000 });
		await expect(page.locator(".fo-review-count")).toHaveText("1 / 3");
		await page.locator(".fo-review-bar .fo-review-accept").click();
		await expect(card(page)).toContainText("2 段等你看");
		await expect(block(page, 1)).not.toContainText("不要太亮");
		await page.locator(".fo-review-bar .fo-review-reject").click();
		await expect(card(page)).toContainText("1 段等你看");
		await page.locator(".fo-review-back").click();
		await expect(card(page)).toContainText("2 段等你看");
	});

	test("does not cover the tools, nor what the page has at the top", async ({
		page,
	}) => {
		await open(page);
		await say(page, "改短一点");
		await expect(card(page)).toContainText("3 段等你看", { timeout: 20_000 });
		const box = async (selector: string) => {
			const found = await page.locator(selector).first().boundingBox();
			if (!found) throw new Error(`No ${selector}`);
			return found;
		};
		const bar = await box(".fo-review-controls");
		const tools = await box(".fo-format-toolbar");
		expect(bar.y + bar.height).toBeLessThanOrEqual(tools.y);
		const more = await box('[data-part="more"]');
		const panel = await box(".fo-side");
		const corner = await box(".fo-corner");
		expect(more.x + more.width).toBeLessThanOrEqual(panel.x);
		expect(corner.x + corner.width).toBeLessThanOrEqual(more.x);
		await page.locator('[data-part="more"]').click();
		await expect(page.locator(".ui-menu")).toBeVisible();
	});

	test("stopped, it can be taken up again", async ({ page }) => {
		await open(page);
		await say(page, "改短一点");
		await side(page).getByRole("button", { name: "停下" }).click();
		await expect(side(page)).toContainText("停下了");
		await expect(
			side(page).getByRole("button", { name: "发送" }),
		).toBeVisible();
	});

	test("asks, and takes the answer", async ({ page }) => {
		await open(page);
		await say(page, "先问我");
		await side(page).getByRole("button", { name: "随意一点" }).click();
		await expect(side(page)).toContainText("好，按这个来", { timeout: 10_000 });
	});

	test("marks go along, and what is done for them says so", async ({
		page,
	}) => {
		await open(page);
		await block(page, 2).locator("[data-rich]").click({ clickCount: 3 });
		await page.keyboard.press("ControlOrMeta+Shift+m");
		await page.keyboard.type("短一点");
		await page.keyboard.press("Enter");
		await expect(side(page).locator(".ya-chip")).toHaveCount(1);
		// Nothing written, and a mark there: the button says what it does.
		await side(page).getByRole("button", { name: "处理 1 处" }).click();
		await expect(card(page)).toContainText("1 段等你看", { timeout: 15_000 });
		// The caret was in that paragraph: it shows the change all the same.
		await expect(page.locator(".fo-review-row")).toContainText("大家请");
		// Waiting for an answer, it is not offered to be done once more.
		await expect(side(page).locator(".ya-chip")).toHaveCount(0);
		await page.locator(".fo-review-bar .fo-review-accept").click();
		await expect(page.locator(".fo-annotations > button")).toHaveCount(0);
		await page.locator(".fo-review-back").click();
		await expect(card(page)).toContainText("1 段等你看");
		await page.locator(".fo-review-bar .fo-review-reject").click();
		await expect(side(page).locator(".ya-chip")).toHaveCount(1);
	});

	test("several versions of a paragraph to choose from", async ({ page }) => {
		await open(page);
		await say(page, "给几个版本");
		const choices = page.locator(".fo-review-choice:visible");
		await expect(choices).toHaveCount(3, { timeout: 15_000 });
		await choices.nth(1).click();
		await page.locator(".fo-review-bar .fo-review-accept").click();
		await expect(block(page, 1)).toContainText("麻烦大家留意");
		await expect(card(page)).toContainText("接受了");
	});

	test("a key stays on the device, and is in nothing that is shown", async ({
		page,
	}) => {
		await page.route("https://api.example.com/**", (route) =>
			route.request().url().endsWith("/models")
				? route.fulfill({ json: { data: [{ id: "m-1" }] } })
				: route.fulfill({ status: 401, json: { error: { message: "no" } } }),
		);
		await open(page);
		await side(page).locator(".ya-model-button").click();
		await side(page).getByText("加一个连接").first().click();
		await side(page).locator(".ya-input").first().fill("sk-secret-1234567890");
		await expect(side(page).locator(".ya-input").first()).toHaveAttribute(
			"type",
			"password",
		);
		expect(await side(page).innerText()).not.toContain("sk-secret");
	});
});

test.describe("on a phone", () => {
	const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];
	test.use(phone);
	test("begins at the top, and makes way to show a change", async ({
		page,
	}) => {
		await open(page);
		await expect(side(page)).toHaveAttribute("data-look", "sheet");
		expect(
			await side(page)
				.locator(".ya-talk")
				.evaluate((box) => box.scrollTop),
		).toBe(0);
		await say(page, "改短一点");
		await expect(card(page)).toContainText("3 段等你看", { timeout: 20_000 });
		await expect(page.locator(".fo-review-bar")).toBeHidden();
		await card(page).click();
		await expect(side(page)).toHaveCount(0);
		await expect(page.locator(".fo-review-bar")).toBeVisible();
	});
});
