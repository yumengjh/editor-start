import { devices, expect, type Page, test } from "@playwright/test";

/* The home page as a visitor finds it: one row, an outline and a menu. */

test.use({ storageState: { cookies: [], origins: [] } });

const LOOKS = ["float-glass", "default"] as const;
const blocks = (page: Page) => page.locator(".fo-blocks > .fo-blk");
const menu = (page: Page) => page.locator(".home-menu");
const item = (page: Page, name: string | RegExp) =>
	menu(page).getByRole("button", { name });
const outline = (page: Page) => page.locator('[data-item="homeOutline"]');
const more = (page: Page) => page.locator('[data-item="homeMore"]');
const toast = (page: Page) => page.locator('.ui-toast[data-open="true"]');

async function open(page: Page, path = "/") {
	await page.goto(path);
	await blocks(page).first().waitFor();
}

for (const skin of LOOKS) {
	test(`${skin}: one row, and nothing covers another`, async ({ page }) => {
		for (const width of [760, 1024, 1360, 1800]) {
			await page.setViewportSize({ width, height: 800 });
			await open(page, `/?skin=${skin}`);
			await expect(page.locator(".fo-topbar")).toHaveCount(0);
			const [left, right] = await Promise.all(
				[outline(page), page.locator('[data-item="agentChat"]')].map((each) =>
					each.boundingBox(),
				),
			);
			const end = await more(page).boundingBox();
			if (!left || !right || !end) throw new Error("A button is not there");
			expect(left.x).toBeLessThan(24);
			expect(end.x + end.width).toBeLessThanOrEqual(width);
			expect(end.x).toBeGreaterThanOrEqual(right.x + right.width);
			// All in one line.
			expect(Math.abs(left.y - end.y)).toBeLessThan(2);
			// The buttons get the press, whatever slides below them.
			for (const each of [left, right, end])
				expect(
					await page.evaluate(
						([x, y]) =>
							Boolean(
								document.elementFromPoint(x, y)?.closest(".fo-corner button"),
							),
						[each.x + each.width / 2, each.y + each.height / 2],
					),
				).toBe(true);
			const undo = await page
				.locator(".fo-format-toolbar")
				.getByRole("button", { name: /^撤销/ })
				.boundingBox();
			expect(undo?.x).toBeGreaterThanOrEqual(left.x + left.width);
		}
	});

	test(`${skin}: a phone has two buttons at the left and two at the right`, async ({
		browser,
	}) => {
		const context = await browser.newContext({
			...devices["Pixel 7"],
			locale: "zh-CN",
		});
		const page = await context.newPage();
		await open(page, `/?skin=${skin}`);
		await expect(page.locator('.fo-corner[data-at="start"] button')).toHaveCount(
			2,
		);
		await expect(page.locator(".fo-corner:not([data-at]) button")).toHaveCount(2);
		// The text begins below them.
		const button = await more(page).boundingBox();
		const title = await blocks(page).first().boundingBox();
		expect(title?.y).toBeGreaterThanOrEqual(
			(button?.y ?? 0) + (button?.height ?? 0),
		);

		// "Mark" is there without the keyboard: then one points at a place.
		const mark = page.locator('[data-item="homeMark"]');
		await mark.tap();
		await expect(mark).toHaveAttribute("aria-pressed", "true");
		await mark.tap();
		await expect(mark).toHaveAttribute("aria-pressed", "false");

		// The outline is a list there: it closes and goes to the heading, and
		// leaves the keyboard where it is.
		await outline(page).tap();
		await menu(page).getByRole("button", { name: "代码与表格" }).tap();
		await expect(menu(page)).toHaveCount(0);
		const heading = blocks(page).filter({ hasText: /^代码与表格$/ });
		await expect
			.poll(async () => (await heading.boundingBox())?.y)
			.toBeLessThan(200);
		expect(
			await page.evaluate(() =>
				Boolean(document.activeElement?.closest("[data-rich]")),
			),
		).toBe(false);

		// The menu is under its button also while one writes.
		await page.locator(".fo-blocks [data-rich]").first().tap();
		await more(page).tap();
		await expect(async () => {
			// It grows out of the button first.
			const under = await menu(page).boundingBox();
			const end = await more(page).boundingBox();
			if (!under || !end) throw new Error("The menu is not there");
			expect(under.y).toBeGreaterThanOrEqual(end.y + end.height);
			expect(under.y + under.height).toBeLessThanOrEqual(
				page.viewportSize()?.height ?? 0,
			);
		}).toPass({ timeout: 5000 });
		await expect(item(page, "撤销")).toBeDisabled();
		// Laid out, not as it grows.
		const heights = await menu(page)
			.locator(".fo-menu-item")
			.evaluateAll((rows) => rows.map((row) => (row as HTMLElement).offsetHeight));
		expect(Math.min(...heights)).toBeGreaterThanOrEqual(44);
		await context.close();
	});
}

test("headings fold in the outline beside the text and in the list", async ({
	page,
}) => {
	await page.setViewportSize({ width: 1360, height: 800 });
	await open(page);
	const beside = page.locator(".fo-outline");
	const heads = beside.locator(".fo-heading");
	await expect(outline(page)).toHaveAttribute("aria-pressed", "true");
	const all = await heads.count();
	const fold = beside.getByRole("button", { name: "折叠: 快速上手" });
	await expect(fold).toHaveAttribute("aria-expanded", "true");
	await fold.click();
	await expect(heads).toHaveCount(all - 3);
	// What is read in it is shown by the heading it is folded into.
	await blocks(page)
		.filter({ hasText: /^移动和选择$/ })
		.evaluate((el) => el.scrollIntoView({ block: "start" }));
	await expect(beside.locator("[aria-current]")).toHaveText("快速上手");

	await outline(page).click();
	await expect(beside).toHaveCount(0);
	await expect(outline(page)).toHaveAttribute("aria-pressed", "false");
	await outline(page).click();
	await expect(heads).toHaveCount(all - 3);

	// Without room for it the same button opens it as a list, still folded.
	await page.setViewportSize({ width: 900, height: 800 });
	await expect(outline(page)).toHaveAttribute("aria-pressed", "false");
	await outline(page).click();
	await expect(menu(page).locator(".fo-heading")).toHaveCount(all - 3);
	await menu(page).getByRole("button", { name: "展开: 快速上手" }).click();
	await expect(menu(page).locator(".fo-heading")).toHaveCount(all);
	await outline(page).click();
	await expect(menu(page)).toHaveCount(0);
});

test("the menu has all that the bar had", async ({ page }) => {
	await page.setViewportSize({ width: 1360, height: 800 });
	await open(page);
	await more(page).click();
	for (const [mode, seen] of [
		["预览", ".fo-preview"],
		["源码", ".fo-md-source"],
		["所见即所得", ".fo-blocks"],
	] as const) {
		await menu(page).getByRole("tab", { name: mode }).click();
		await expect(page.locator(seen).first()).toBeVisible();
	}

	await item(page, "文件").click();
	const download = page.waitForEvent("download");
	await item(page, "导出 Markdown").click();
	expect((await download).suggestedFilename()).toMatch(/\.md$/);

	await more(page).click();
	await item(page, "显示设置").click();
	await menu(page).getByText("显示工具栏").click();
	await expect(page.locator(".fo-format-toolbar")).toHaveCount(0);
	await menu(page).getByText("显示工具栏").click();
	await expect(page.locator(".fo-format-toolbar")).toBeVisible();
	await menu(page).getByRole("button", { name: "显示设置" }).click();

	await item(page, /^主题/).click();
	await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
	await expect(item(page, /^主题/)).toContainText("浅色");
	await item(page, /^外观/).click();
	await expect(page.locator("html")).not.toHaveAttribute("data-skin");
	await expect(item(page, /^外观/)).toContainText("默认");

	await item(page, "快捷键").click();
	await expect(page.getByRole("dialog", { name: "快捷键" })).toBeVisible();
	await page.keyboard.press("Escape");
	await more(page).click();
	await item(page, "版本历史").click();
	await expect(page.locator(".fo-versions").first()).toBeVisible();
	await page.keyboard.press("Escape");

	await more(page).click();
	await item(page, /^语言/).click();
	await expect(page).toHaveURL(/\/en$/);
	await blocks(page).first().waitFor();
	await more(page).click();
	await expect(item(page, /^Language/)).toContainText("English");
});

test("a new document asks first, and the sample can be brought back", async ({
	page,
}) => {
	await open(page);
	const count = await blocks(page).count();
	const answers = [false, true];
	page.on("dialog", (d) => (answers.shift() ? d.accept() : d.dismiss()));
	const start = async () => {
		await more(page).click();
		await item(page, "文件").click();
		await item(page, "新建文档").click();
	};
	await start();
	await expect(blocks(page)).toHaveCount(count);
	await start();
	await expect(blocks(page)).toHaveCount(1);
	await page.keyboard.type("mine");

	await more(page).click();
	await item(page, "审阅和试用 AI").click();
	await item(page, "换回示例文档").click();
	await expect(blocks(page)).toHaveCount(count);
	await expect(toast(page)).toContainText("撤销");
	await page
		.locator(".fo-format-toolbar")
		.getByRole("button", { name: /^撤销/ })
		.click();
	await expect(blocks(page)).toHaveCount(1);
	await expect(blocks(page)).toHaveText("mine");
});

for (const { path, page: name, once, wants, elsewhere, records, looks } of [
	{
		path: "/",
		page: "审阅和试用 AI",
		once: "模拟 AI 改一处",
		wants: "AI 想",
		elsewhere: "模拟别处改了前两段",
		records: "修改记录",
		looks: "改后",
	},
	{
		path: "/en",
		page: "Review and try the AI",
		once: "Pretend: the AI changes one place",
		wants: "The AI wants to",
		elsewhere: "Pretend: two paragraphs change elsewhere",
		records: "",
		looks: "Compare",
	},
])
	test(`${path}: reviewing can be tried from the menu`, async ({ page }) => {
		await page.setViewportSize({ width: 1360, height: 800 });
		await open(page, path);
		const go = async (row?: string) => {
			await more(page).click();
			await item(page, name).click();
			if (row) await item(page, row).click();
		};
		await go();
		const rows = menu(page).locator(".fo-menu-item");
		await expect(rows).toHaveCount(10);
		await expect(rows.first()).toBeDisabled();
		await rows.nth(2).click();
		await expect(menu(page)).toContainText(looks);
		// Back by one, not to the start.
		await menu(page).locator(".fo-menu-back").click();
		await item(page, once).click();
		await expect(toast(page)).toContainText(wants);
		const accept = page.locator(".fo-review-accept").first();
		await expect(accept).toBeVisible();
		// In the language of the page, also what it writes and why.
		if (path === "/en")
			expect(await page.locator(".folio").innerText()).not.toMatch(
				/[\u4e00-\u9fff]/,
			);

		// What one writes meanwhile is marked as well, once one is done with it. The
		// title: the pretend AI leaves that alone.
		await blocks(page).nth(0).locator("[data-rich]").first().click();
		await page.keyboard.press("End");
		await page.keyboard.type("zz");
		await blocks(page).nth(2).locator("[data-rich]").first().click();
		const mine = page.locator(".fo-versions-ins", { hasText: "zz" });
		await expect(mine.first()).toBeVisible();
		await go();
		await rows.nth(3).click();
		await expect(rows.nth(3)).toContainText(path === "/" ? "关闭" : "Off");
		expect(
			await page.evaluate(() => localStorage.getItem("folio-own")),
		).toBe("no");
		await rows.nth(3).click();
		await page.keyboard.press("Escape");

		// Out of sight and back.
		await go();
		await expect(rows.first()).toBeEnabled();
		await rows.first().click();
		await expect(accept).toHaveCount(0);
		await go();
		await rows.first().click();
		await expect(accept).toBeVisible();
		while (await accept.count()) await accept.click();

		if (records) {
			await go(records);
			await expect(page.locator(".fo-records").first()).toContainText(
				"另一个 AI",
			);
			await page.keyboard.press("Escape");
		}

		const second = await blocks(page).nth(1).innerText();
		await go(elsewhere);
		await expect(blocks(page).nth(1)).not.toHaveText(second);
	});

test("what is not shown beside the text without room is not offered", async ({
	page,
}) => {
	await page.setViewportSize({ width: 900, height: 800 });
	await open(page);
	await more(page).click();
	await item(page, "审阅和试用 AI").click();
	await expect(menu(page).locator(".fo-menu-item")).toHaveCount(8);
});

test("the keyboard opens the menu, and closes it to where it was", async ({
	page,
}) => {
	await open(page);
	await more(page).focus();
	await page.keyboard.press("Enter");
	await expect(menu(page).locator(":focus")).toHaveCount(1);
	await page.keyboard.press("Escape");
	await expect(menu(page)).toHaveCount(0);
	await expect(more(page)).toBeFocused();
});

for (const [name, use] of [
	["computer", { viewport: { width: 1360, height: 800 } }],
	["phone", { viewport: { width: 390, height: 780 }, hasTouch: true }],
] as const)
	test.describe(name, () => {
		test.use(use);
		const top = (page: Page) =>
			page.locator("[data-scroller]").evaluate((el) => el.scrollTop);

		test("an AI that goes on is followed through the document", async ({
			page,
		}) => {
			test.setTimeout(60_000);
			await open(page);
			await more(page).click();
			await item(page, "审阅和试用 AI").click();
			await item(page, "模拟 AI 连着改几处").click();
			// Down to where the last of them are, without a hand on the page.
			await expect
				.poll(() => top(page), { timeout: 40_000, intervals: [500] })
				.toBeGreaterThan(700);
			await expect(page.locator(".fo-review-accept").first()).toBeAttached();
		});

		test("so is the assistant", async ({ page }) => {
			await open(page);
			await page.locator('[data-item="agentChat"]').click();
			const side = page.locator(".fo-side");
			const edits = [{ old: "文档会自动保存在浏览器本地", new: "改过了" }];
			await side
				.locator("textarea")
				.first()
				.fill(`工具 edit_note ${JSON.stringify({ edits, why: "x" })}`);
			await side.getByRole("button", { name: "发送" }).click();
			await expect
				.poll(() => top(page), { timeout: 20_000 })
				.toBeGreaterThan(700);
		});
	});

test("all of it is copied from the menu, and one is told", async ({ page }) => {
	await open(page);
	// As on a computer's address in the local network, which has no clipboard.
	await page.evaluate(() => {
		Object.defineProperty(navigator, "clipboard", { value: undefined });
		const set = DataTransfer.prototype.setData;
		DataTransfer.prototype.setData = function (type, value) {
			(document.documentElement.dataset as Record<string, string>)[
				type === "text/plain" ? "copied" : "other"
			] = value;
			set.call(this, type, value);
		};
	});
	const copied = () => page.evaluate(() => document.documentElement.dataset.copied);
	await more(page).click();
	await item(page, "复制全文 Markdown").click();
	await expect(toast(page)).toHaveText("已经复制");
	expect(await copied()).toMatch(/^# .+\n\n[^]*\*\*/);
	await more(page).click();
	await item(page, /^复制全文$/).click();
	await expect.poll(copied).not.toMatch(/^# |\*\*/);
});
