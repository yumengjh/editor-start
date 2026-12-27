import { devices, expect, type Locator, type Page, test } from "@playwright/test";

// What is around the conversation: its button, the page's own menu, the lists
// one chooses from, and the keys.

const corner = (page: Page) => page.locator('[data-item="agentChat"]');
const more = (page: Page) => page.locator('[data-part="more"]');
const side = (page: Page) => page.locator(".fo-side");
const current = (page: Page) =>
	page.locator(".fo-annotations > [aria-pressed='true']");

async function start(page: Page, width = 1320) {
	await page.setViewportSize({ width, height: 844 });
	await page.goto("/trial#mark");
	await page.locator(".fo-blocks > .fo-blk").first().waitFor();
}
const boxOf = async (page: Page, selector: string) => {
	const box = await page.locator(selector).boundingBox();
	if (!box) throw new Error(`No ${selector}`);
	return box;
};
async function mark(page: Page, at: number) {
	await page
		.locator(".fo-blocks > .fo-blk")
		.nth(at)
		.locator("[data-rich]")
		.click({ clickCount: 3 });
	await page.keyboard.press("ControlOrMeta+Shift+M");
	await expect(
		page.locator(".fo-annotation-card.is-current textarea"),
	).toBeFocused();
	await page.keyboard.press("Enter");
}

test("the button is there at every width, as large as the one beside it", async ({
	page,
}) => {
	await start(page);
	for (const width of [1320, 1000, 760, 720, 710, 690, 390, 320]) {
		await page.setViewportSize({ width, height: 844 });
		await expect(corner(page)).toBeVisible();
		const mine = await boxOf(page, ".fo-corner");
		const other = await boxOf(page, ".ui-top-right .ui-round:last-child");
		expect([mine.y, mine.width, mine.height]).toEqual([
			other.y,
			other.width,
			other.height,
		]);
		expect(other.x - mine.x - mine.width).toBeCloseTo(10, 0);
		// The one to mark: in the tools, or on the page.
		await expect(
			page.locator(
				'[data-part="mark"]:visible, .fo-format-toolbar [data-item="agentMark"]:visible',
			),
		).toHaveCount(1);
	}
	await corner(page).click();
	await expect(side(page)).toHaveAttribute("data-look", "sheet");
});

for (const look of ["docked", "floating"])
	test(`the page's menu is over the panel: ${look}`, async ({ page }) => {
		await start(page);
		await corner(page).click();
		await expect(side(page)).toHaveAttribute("data-shown", "");
		if (look === "floating")
			await page.locator(".fo-side-head > button").first().click();
		await expect(side(page)).toHaveAttribute("data-look", look);
		await more(page).click();
		const entry = page.getByRole("menuitem", { name: "修改记录" });
		// Pressed for real: what covers it would take the click.
		await entry.click({ timeout: 3000 });
		await expect(page.getByRole("dialog", { name: "修改记录" })).toBeVisible();
	});

test("the menu has what the other notes have", async ({ page }) => {
	const entries = async (note: string) => {
		await page.goto(`/trial#${note}`);
		await page.locator(".fo-blocks > .fo-blk").first().waitFor();
		await more(page).click();
		const all = await page.locator(".scrim .ui-item").allInnerTexts();
		await page.keyboard.press("Escape");
		await expect(page.locator(".scrim")).toHaveCount(0);
		return all.map((name) => name.replace(/^(收起|显示)改动$/, "改动"));
	};
	await page.setViewportSize({ width: 1320, height: 844 });
	const others = await entries("meeting");
	const mine = await entries("mark");
	for (const name of others) expect(mine).toContain(name);
	expect(mine).toContain("显示全部连线");
	expect(mine).toContain("模拟别处改了前两段");
});

test("a service is chosen from a list like the others", async ({ page }) => {
	await start(page);
	await corner(page).click();
	await side(page).locator(".ya-model-button").click();
	await side(page).getByText("加一个连接").click();
	await expect(side(page).locator("select")).toHaveCount(0);
	const field = side(page).getByRole("combobox", { name: "服务" });
	const list = side(page).getByRole("listbox", { name: "服务" });
	await field.click();
	await expect(list).toBeVisible();
	await list.getByRole("option", { name: "硅基流动" }).click();
	await expect(field).toHaveText("硅基流动");
	await expect(list).toBeHidden();
	// By the keys: the first letters, up and down, and away without choosing.
	await field.focus();
	await page.keyboard.type("dee");
	await expect(list.locator('[aria-selected="true"]')).toHaveText("DeepSeek");
	await page.keyboard.press("Enter");
	await expect(field).toHaveText("DeepSeek");
	await page.keyboard.press("ArrowDown");
	await page.keyboard.press("ArrowDown");
	await page.keyboard.press("Escape");
	await expect(field).toHaveText("DeepSeek");
	await expect(side(page)).toBeVisible();
	await field.click();
	await side(page).getByText("连接模型").first().click();
	await expect(list).toBeHidden();
});

test("the keys: from mark to mark, and to stop it", async ({ page }) => {
	await start(page);
	await mark(page, 2);
	await mark(page, 1);
	await page.locator(".fo-blocks [data-rich]").first().click();
	await page.keyboard.press("ControlOrMeta+Alt+ArrowDown");
	await expect(current(page)).toHaveText("2");
	await page.keyboard.press("ControlOrMeta+Alt+ArrowDown");
	await expect(current(page)).toHaveText("1");
	await page.keyboard.press("ControlOrMeta+Alt+ArrowDown");
	await expect(current(page)).toHaveText("2");
	await page.keyboard.press("ControlOrMeta+Alt+ArrowUp");
	await expect(current(page)).toHaveText("1");
	await page.keyboard.press("ControlOrMeta+Enter");
	await expect(page.locator(".fo-annotation-busy")).toHaveCount(1);
	await page.keyboard.press("ControlOrMeta+.");
	await expect(page.locator(".fo-annotation-busy")).toHaveCount(0);
	await expect(page.locator(".fo-annotation-card.is-current")).toContainText(
		"停下了",
	);
	// In the conversation as well.
	await page.keyboard.press("ControlOrMeta+j");
	const field = side(page).locator("textarea").first();
	await field.fill("改短一点");
	await field.press("Enter");
	await expect(
		side(page).locator(".ya-live-stop"),
	).toBeVisible();
	await page.keyboard.press("ControlOrMeta+.");
	await expect(side(page)).toContainText("停下了");
	await page.keyboard.press("ControlOrMeta+j");
	await expect(side(page)).toHaveCount(0);
});

test("the keys are in the help, and on the button", async ({ page }) => {
	await start(page);
	expect(await corner(page).getAttribute("title")).toMatch(
		/^对话 {2}(⌘J|Ctrl J)$/,
	);
	await expect(corner(page)).toHaveAttribute("aria-label", "对话");
	await page.locator(".fo-blocks [data-rich]").first().click();
	await page.keyboard.press("ControlOrMeta+/");
	const part = page
		.getByRole("dialog", { name: "快捷键" })
		.locator("section", { has: page.locator("h3", { hasText: /^AI$/ }) });
	for (const name of ["标记", "对话", "停下", "下一个标记", "现在改", "命令"])
		await expect(part).toContainText(name);
});

test.describe("on a phone", () => {
	const { defaultBrowserType: _, ...iphone } = devices["iPhone 13"];
	test.use(iphone);
	test("the button opens the conversation, and nothing is on top of another", async ({
		page,
	}) => {
		await page.goto("/trial#mark");
		await expect(corner(page)).toBeVisible();
		const all = await Promise.all(
			['[data-part="mark"]', ".fo-corner", '[data-part="more"]'].map((each) =>
				boxOf(page, each),
			),
		);
		for (const [i, box] of all.slice(1).entries())
			expect(all[i].x + all[i].width).toBeLessThanOrEqual(box.x);
		await corner(page).tap();
		await expect(side(page)).toHaveAttribute("data-look", "sheet");
		// A list has less room there, and is all to be seen.
		await side(page).locator(".ya-model-button").tap();
		await side(page).getByText("加一个连接").tap();
		await side(page).getByRole("combobox", { name: "服务" }).tap();
		const list = side(page).getByRole("listbox", { name: "服务" });
		await expect(list).toBeVisible();
		const inside = await list.boundingBox();
		const room = await boxOf(page, ".fo-side .ya-chat");
		if (!inside) throw new Error("No list");
		expect(inside.y).toBeGreaterThanOrEqual(room.y);
		expect(inside.y + inside.height).toBeLessThanOrEqual(844);
		await list.getByRole("option", { name: "硅基流动" }).tap();
		await expect(
			side(page).getByRole("combobox", { name: "服务" }),
		).toHaveText("硅基流动");
	});

	for (const width of [390, 360, 320])
		test(`what is at the bottom while one marks stays on the screen: ${width}`, async ({
			page,
		}) => {
			await page.setViewportSize({ width, height: 664 });
			await page.goto("/trial#mark");
			await page.locator('[data-part="mark"]').tap();
			const fits = async () => {
				// It comes with a spring.
				await page.waitForTimeout(500);
				const parts = page.locator(
					".ya-bar:not([data-leaves]), .ya-bar:not([data-leaves]) > :visible",
				);
				let end = 0;
				for (const part of await parts.all()) {
					const box = await part.boundingBox();
					if (!box) continue;
					expect(box.x).toBeGreaterThanOrEqual(11);
					expect(box.x + box.width).toBeLessThanOrEqual(width - 11);
					end++;
				}
				expect(end).toBeGreaterThan(1);
			};
			await fits();
			const text = page.locator(".fo-blocks > .fo-blk [data-rich]");
			for (const at of [1, 2, 4]) {
				await text.nth(at).tap({ position: { x: 60, y: 12 } });
				await fits();
			}
			await expect(page.locator(".ya-bar")).toContainText("标了 3 处");
			await page.getByRole("button", { name: "完成" }).tap();
			await expect(page.locator(".ya-bar")).toHaveCount(0);
			// And the one that offers to take it back.
			await page.locator(".fo-annotations > button").first().tap();
			await page
				.locator(".fo-annotation-card")
				.getByRole("button", { name: "去掉" })
				.first()
				.tap();
			const notice = page.locator(".ya-notice");
			await expect(notice).toContainText("撤回");
			await fits();
			// One line, as high as the bar it takes the place of.
			const middle = async (of: Locator) => {
				const box = await of.boundingBox();
				return box ? box.y + box.height / 2 : Number.NaN;
			};
			expect((await notice.boundingBox())?.height).toBe(44);
			const at = await middle(notice);
			expect(await middle(notice.locator(".ya-bar-text"))).toBeCloseTo(at, 0);
			expect(await middle(notice.getByRole("button"))).toBeCloseTo(at, 0);
		});
});
