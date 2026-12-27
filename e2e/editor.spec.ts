import { expect, test } from "@playwright/test";
import { clearStorage } from "./fixtures/storage";

test.beforeEach(async ({ page }) => {
	await page.goto("/");
	await clearStorage(page);
	await page.reload();
	await expect(page.locator(".fo-blocks .fo-blk").first()).toBeVisible();
});

test("renders the sample document and SSR metadata", async ({ page }) => {
	await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
	await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://example.com/");
	await expect(page.locator(".fo-blk-heading").first()).toContainText("Folio");
});

test("markdown shortcuts convert blocks while typing", async ({ page }) => {
	await page.getByRole("button", { name: /文件|File/ }).click();
	page.once("dialog", (d) => d.accept());
	await page.getByText("新建文档").click();
	await page.keyboard.type("Title");
	await page.keyboard.press("Enter");
	await page.keyboard.type("- item **bold** ");
	await expect(page.locator(".fo-blk-bulleted strong")).toHaveText("bold");
	await page.getByRole("tab", { name: /源码/ }).click();
	await expect(page.locator(".fo-md-source textarea")).toHaveValue("# Title\n\n- item **bold**\n");
});

test("slash menu inserts a block", async ({ page }) => {
	await page.getByRole("button", { name: /文件|File/ }).click();
	page.once("dialog", (d) => d.accept());
	await page.getByText("新建文档").click();
	await page.keyboard.press("Enter");
	await page.keyboard.type("/divider");
	await page.keyboard.press("Enter");
	await expect(page.locator(".fo-blk-divider")).toHaveCount(1);
});

test("split view keeps source and editor in sync", async ({ page }) => {
	await page.getByRole("tab", { name: /双栏/ }).click();
	const source = page.locator(".fo-split .fo-md-source textarea");
	await source.fill("# Hello\n\nworld\n");
	await expect(page.locator(".fo-split .fo-blk-heading")).toHaveText("Hello");
});

test("returns a noindex 404 page and protected response headers", async ({ page, request }) => {
	const missing = await page.goto("/missing-page");
	expect(missing?.status()).toBe(404);
	await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex, nofollow");
	const health = await request.get("/health");
	expect(await health.json()).toEqual({ status: "ok" });
	const home = await request.get("/");
	expect(home.headers()["x-content-type-options"]).toBe("nosniff");
});

async function newDoc(page: import("@playwright/test").Page) {
	await page.getByRole("button", { name: /文件|File/ }).click();
	page.once("dialog", (d) => d.accept());
	await page.getByText("新建文档").click();
	await page.keyboard.type("Doc");
	await page.keyboard.press("Enter");
}

test("toolbar inserts a table from the size grid; cells range-select and have a context menu", async ({ page }) => {
	await newDoc(page);
	await page.getByRole("button", { name: "表格", exact: true }).click();
	const grid = page.locator(".fo-table-picker-grid button");
	// Row 3, column 4 → 3 rows × 4 columns.
	await grid.nth(2 * 10 + 3).hover();
	await expect(page.locator(".fo-table-picker-label")).toHaveText("3 行 × 4 列");
	await grid.nth(2 * 10 + 3).click();
	const table = page.locator(".fo-table-block table");
	await expect(table.locator("tr")).toHaveCount(3);
	await expect(table.locator("tr").first().locator("th")).toHaveCount(4);
	// Full width by default.
	const [tw, pw] = await page.evaluate(() => [
		document.querySelector(".fo-table-block table")!.getBoundingClientRect().width,
		document.querySelector(".fo-blk-table")!.getBoundingClientRect().width,
	]);
	expect(Math.abs(tw - pw)).toBeLessThan(2);

	// Type in a cell; no browser focus ring on the editing surface.
	const cell = (r: number, c: number) => page.locator(`[data-cell="${r}:${c}"] [data-rich]`);
	await cell(1, 0).click();
	await page.keyboard.type("a");
	expect(await cell(1, 0).evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("none");

	// Drag from (1,0) to (2,1) selects 4 cells.
	const from = await cell(1, 0).boundingBox();
	const to = await cell(2, 1).boundingBox();
	await page.mouse.move(from!.x + 5, from!.y + 5);
	await page.mouse.down();
	await page.mouse.move(to!.x + 5, to!.y + 5, { steps: 5 });
	await page.mouse.up();
	await expect(page.locator(".fo-table-block td.selected")).toHaveCount(4);

	// Backspace clears the range.
	await page.keyboard.press("Backspace");
	await expect(cell(1, 0)).toHaveText("");

	// Right-click → delete 2 rows leaves only the header row.
	await cell(2, 1).click({ button: "right" });
	await page.getByRole("menuitem", { name: "删除 2 行" }).click();
	await expect(table.locator("tr")).toHaveCount(1);

	// Right-click on a single cell → insert column right.
	await cell(0, 0).click({ button: "right" });
	await page.getByRole("menuitem", { name: "在右侧插入列" }).click();
	await expect(table.locator("tr").first().locator("th")).toHaveCount(5);
});

test("clear format and indent from the toolbar", async ({ page }) => {
	await newDoc(page);
	await page.keyboard.type("- item **bold** ");
	await page.keyboard.press("Shift+Home");
	await page.getByRole("button", { name: "清除格式" }).click();
	await expect(page.locator(".fo-blk-bulleted strong")).toHaveCount(0);
	await page.keyboard.press("End");
	await page.keyboard.press("Enter");
	await page.keyboard.type("child");
	await page.getByRole("button", { name: "增加缩进", exact: true }).click();
	await expect(page.locator(".fo-blk-bulleted").last()).toHaveAttribute("style", /--indent: 1/);
});

test("--- on an empty line becomes a divider in place", async ({ page }) => {
	await newDoc(page);
	await page.keyboard.type("---");
	await expect(page.locator(".fo-blk-divider")).toHaveCount(1);
	// Doc title, divider, then the paragraph the caret moved to.
	await expect(page.locator(".fo-blocks .fo-blk")).toHaveCount(3);
	await expect(page.locator(".fo-blocks .fo-blk").nth(1)).toHaveClass(/fo-blk-divider/);
	await page.keyboard.type("after");
	await expect(page.locator(".fo-blocks .fo-blk").nth(2)).toContainText("after");
});

test("text color, font size, alignment and indent round-trip through Markdown", async ({ page }) => {
	await newDoc(page);
	await page.keyboard.type("hello");
	await page.keyboard.press("Shift+Home");
	await page.getByRole("button", { name: "字体颜色 ▾" }).click();
	await page.getByRole("button", { name: "#245bdb" }).click();
	await page.locator(".fo-size-select").click();
	await page.getByRole("menuitem", { name: "19px" }).click();
	await page.getByRole("button", { name: "对齐方式" }).click();
	await page.getByRole("menuitem", { name: "居中对齐" }).click();
	await page.getByRole("button", { name: "增加缩进", exact: true }).click();
	await expect(page.locator('.fo-blk-paragraph span[data-fo][style*="color"]')).toHaveText("hello");
	await page.getByRole("tab", { name: /源码/ }).click();
	await expect(page.locator(".fo-md-source textarea")).toHaveValue(
		'# Doc\n\n<span style="color: #245bdb; font-size: 19px">hello</span> <!-- indent: 1; align: center -->\n',
	);
});

test("drag handle moves a list item with its children; menu adds a block below", async ({ page }) => {
	await page.getByRole("tab", { name: /源码/ }).click();
	await page.locator(".fo-md-source textarea").fill("- a\n  - a1\n- b\n\nend\n");
	await page.getByRole("tab", { name: /所见即所得/ }).click();
	const items = page.locator(".fo-blocks .fo-blk");
	await expect(items).toHaveCount(4);
	const grip = items.nth(0).locator(".fo-grip");
	await items.nth(0).hover();
	const g = await grip.boundingBox();
	const target = await items.nth(2).boundingBox();
	await page.mouse.move(g!.x + g!.width / 2, g!.y + g!.height / 2);
	await page.mouse.down();
	await page.mouse.move(g!.x + 4, target!.y + target!.height + 6, { steps: 12 });
	await page.mouse.up();
	await page.getByRole("tab", { name: /源码/ }).click();
	await expect(page.locator(".fo-md-source textarea")).toHaveValue("- b\n- a\n  - a1\n\nend\n");
	await page.getByRole("tab", { name: /所见即所得/ }).click();

	// Click the grip of "end" → add below → heading 2.
	const last = page.locator(".fo-blocks .fo-blk").last();
	await last.hover();
	await last.locator(".fo-grip").click();
	await page.getByRole("menuitem", { name: "在下方添加" }).click();
	await page.getByRole("menuitem", { name: "二级标题" }).click();
	await expect(page.locator(".fo-blocks .fo-blk").last()).toHaveClass(/fo-blk-heading/);
});

test("what to add below opens beside the block menu, which stays", async ({ page }) => {
	await newDoc(page);
	await page.keyboard.type("one");
	const block = page.locator(".fo-blocks .fo-blk").last();
	await block.hover();
	await block.locator(".fo-grip").click();
	const add = page.locator(".fo-add-menu:not([data-leaving])");
	const main = page.locator(".fo-block-menu:not(.fo-add-menu, [data-leaving])");
	const row = main.getByRole("menuitem", { name: "在下方添加" });
	const place = async (menu: typeof main) => {
		await menu.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
		const box = await menu.boundingBox();
		if (!box) throw new Error("not open");
		return box;
	};
	// Resting on the row is enough; another row closes it again.
	await row.hover();
	await expect(add).toBeVisible();
	await expect(row).toHaveAttribute("aria-expanded", "true");
	const [left, right] = [await place(main), await place(add)];
	expect(right.x).toBeGreaterThanOrEqual(left.x + left.width);
	expect(right.x).toBeLessThan(left.x + left.width + 12);
	expect(right.y + right.height).toBeLessThanOrEqual(page.viewportSize()!.height);
	await main.getByRole("menuitem", { name: "删除" }).hover();
	await expect(add).toHaveCount(0);
	await expect(main).toBeVisible();

	// A kind of something is asked for in the same place.
	await row.click();
	await add.getByRole("menuitem", { name: "提示框" }).click();
	await expect(main).toBeVisible();
	await add.getByRole("menuitem", { name: "警告" }).click();
	await expect(page.locator(".fo-block-menu:not([data-leaving])")).toHaveCount(0);
	await expect(page.locator(".fo-blocks .fo-blk").last()).toHaveClass(/fo-blk-callout/);
	await page.keyboard.type("careful");
	await expect(page.locator(".fo-blocks .fo-blk").last()).toContainText("careful");

	// The first row of either is as high as the pointer, also low on the screen:
	// there they are only as far up as it takes to fit.
	const middle = async (of: typeof main) => {
		const box = await of.boundingBox();
		return box ? box.y + box.height / 2 : Number.NaN;
	};
	const height = page.viewportSize()!.height;
	for (const down of [0, height - 260]) {
		await page.evaluate((px) => {
			(document.querySelector(".fo-blocks") as HTMLElement).style.paddingTop = `${px}px`;
		}, down);
		await block.hover();
		const pressed = await middle(block.locator(".fo-grip"));
		await block.locator(".fo-grip").click();
		await place(main);
		const at = await middle(row);
		await row.click();
		const box = await place(add);
		const first = await middle(add.getByRole("menuitem").first());
		const low = (menu: { y: number; height: number }) => height - 8 - menu.y - menu.height;
		for (const [there, wanted, menu] of [
			[at, pressed, await place(main)],
			[first, at, box],
		] as const) {
			expect(low(menu)).toBeGreaterThanOrEqual(-1);
			if (Math.abs(there - wanted) > 2) expect(low(menu)).toBeLessThan(2);
		}
		if (!down) expect(Math.abs(first - at)).toBeLessThanOrEqual(2);
		// Its kinds come to where it was picked.
		const kind = add.getByRole("menuitem", { name: "提示框" });
		await kind.scrollIntoViewIfNeeded();
		const picked = await middle(kind);
		await kind.click();
		const kinds = await place(add);
		const nearest = await middle(add.getByRole("menuitem").first());
		if (Math.abs(nearest - picked) > 2) expect(low(kinds)).toBeLessThan(2);
		await page.keyboard.press("Escape");
		await expect(main).toHaveCount(0);
	}
	await page.evaluate(() => {
		(document.querySelector(".fo-blocks") as HTMLElement).style.paddingTop = "";
	});

	// Without room on the right it is on the left; a press elsewhere closes both.
	await page.evaluate(() => {
		(document.querySelector(".fo-blocks") as HTMLElement).style.marginLeft = `${innerWidth - 560}px`;
	});
	await block.hover();
	await block.locator(".fo-grip").click();
	await row.click();
	const [near, beside] = [await place(main), await place(add)];
	expect(beside.x + beside.width).toBeLessThanOrEqual(near.x);
	await page.mouse.click(5, page.viewportSize()!.height / 2);
	await expect(page.locator(".fo-block-menu:not([data-leaving])")).toHaveCount(0);
});

test("table size grid grows past its initial 10 × 8", async ({ page }) => {
	await newDoc(page);
	await page.getByRole("button", { name: "表格", exact: true }).click();
	const cells = page.locator(".fo-table-picker-grid button");
	await expect(cells).toHaveCount(80);
	// A skin may let the menu grow: its cells would move away under the pointer.
	await page
		.locator(".fo-table-menu")
		.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
	await page.getByRole("button", { name: "8 行 × 10 列", exact: true }).hover();
	await expect(cells).toHaveCount(99);
	await page.getByRole("button", { name: "9 行 × 11 列", exact: true }).click();
	await expect(page.locator(".fo-table-block tr")).toHaveCount(9);
});

test("floating toolbar can be switched off in settings", async ({ page }) => {
	await newDoc(page);
	await page.keyboard.type("select me");
	await page.keyboard.press("Shift+Home");
	await expect(page.locator(".fo-inline-toolbar")).toBeVisible();
	await page.getByRole("button", { name: /显示设置/ }).click();
	await page.getByText("选中文字时显示浮动工具栏").click();
	await page.keyboard.press("Escape");
	await page.locator(".fo-blk-paragraph [data-rich]").last().click();
	await page.keyboard.press("Shift+Home");
	await expect(page.locator(".fo-inline-toolbar")).toHaveCount(0);
});

test("underline: shortcut and toolbar button, saved as <u> in Markdown", async ({ page }) => {
	await page.getByRole("button", { name: /文件|File/ }).click();
	page.once("dialog", (d) => d.accept());
	await page.getByText("新建文档").click();
	await page.keyboard.type("one two");
	await page.keyboard.press("Shift+ArrowLeft");
	await page.keyboard.press("Shift+ArrowLeft");
	await page.keyboard.press("Shift+ArrowLeft");
	await page.keyboard.press("ControlOrMeta+u");
	await expect(page.locator(".fo-blk u")).toHaveText("two");
	const button = page.getByRole("toolbar", { name: "格式工具栏" }).getByRole("button", { name: /^下划线/ });
	await expect(button).toHaveAttribute("aria-pressed", "true");
	await page.keyboard.press("Home");
	await page.keyboard.press("Shift+ArrowRight");
	await page.keyboard.press("Shift+ArrowRight");
	await page.keyboard.press("Shift+ArrowRight");
	await button.click();
	await expect(page.locator(".fo-blk u")).toHaveCount(2);
	await page.getByRole("tab", { name: /源码/ }).click();
	await expect(page.locator(".fo-md-source textarea")).toHaveValue("# <u>one</u> <u>two</u>\n");
});

test("the outline's button is there only where an outline can be", async ({ page }) => {
	const button = page.getByRole("button", { name: "显示 / 隐藏大纲" });
	const outline = page.locator(".fo-outline");
	await page.setViewportSize({ width: 1280, height: 800 });
	await expect(outline).toBeVisible();
	await expect(button).toHaveAttribute("aria-pressed", "true");
	await page.getByRole("tab", { name: /双栏/ }).click();
	await expect(outline).toBeHidden();
	await expect(button).toBeDisabled();
	await expect(button).toHaveAttribute("aria-pressed", "false");
	await page.getByRole("tab", { name: /所见即所得/ }).click();
	await page.setViewportSize({ width: 1100, height: 800 });
	await expect(outline).toBeHidden();
	await expect(button).toBeHidden();
});
