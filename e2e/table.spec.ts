import { existsSync, readFileSync } from "node:fs";
import {
	type Browser,
	type BrowserContextOptions,
	devices,
	expect,
	type Locator,
	type Page,
	test,
} from "@playwright/test";

/*
 * Tables: backgrounds, merged cells, and what one table shows of its borders
 * and its first row. The same in the preview and the renderer. From the
 * package builds, in both looks.
 */

const packages = new URL("../packages/", import.meta.url);
test.skip(
	!existsSync(new URL("folio/dist/folio.standalone.js", packages)) ||
		!existsSync(new URL("float-glass/dist/index.js", packages)),
	"build packages/folio and packages/float-glass first",
);

const GRID =
	"| a1 | b1 | c1 |\n| --- | --- | --- |\n| a2 | b2 | c2 |\n| a3 | b3 | c3 |";
const DOC = `before\n\n${GRID}\n\nafter\n`;
const LIGHT = "#f5444433";

async function open(
	page: Page,
	{ value = DOC, options = "{}", glass = false, render = false } = {},
) {
	await page.route("http://folio.test/**", (route) => {
		const { pathname } = new URL(route.request().url());
		if (pathname !== "/")
			return route.fulfill({
				contentType: pathname.endsWith(".css") ? "text/css" : "text/javascript",
				body: readFileSync(new URL(`.${pathname}`, packages)),
			});
		const css = glass
			? '<link rel="stylesheet" href="/float-glass/dist/editor.css"><link rel="stylesheet" href="/float-glass/dist/tokens.css">'
			: "";
		const start = render
			? `import { renderDocument } from "/folio/dist/render.js";
renderDocument(document.getElementById("a"), { markdown: ${JSON.stringify(value)} });`
			: `import { createEditor } from "/folio/dist/folio.standalone.js";
${glass ? 'import { floatGlass as skin } from "/float-glass/dist/index.js";' : "const skin = undefined;"}
window.a = createEditor("#a", { locale: "zh", versions: false, defaultValue: ${JSON.stringify(value)}, skin, ...(${options}) });`;
		return route.fulfill({
			contentType: "text/html",
			body: `<!doctype html><html lang="zh"${glass ? ' data-skin="float-glass"' : ""}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/folio/dist/style.css">${css}</head><body style="margin:0"><div id="a" style="height:100vh"></div><script type="module">${start}</script></body></html>`,
		});
	});
	await page.goto("http://folio.test/");
	await page.locator("table").first().waitFor();
}

const markdown = (page: Page) =>
	page.evaluate(() =>
		(window as unknown as { a: { getMarkdown(): string } }).a.getMarkdown(),
	);
const cell = (page: Page, at: string) => page.locator(`[data-cell="${at}"]`);
const text = (page: Page, at: string) => cell(page, at).locator("[data-rich]");
const tools = (page: Page) => page.locator(".fo-table-tools");
const tool = (page: Page, name: string) =>
	tools(page).getByRole("button", { name, exact: true });
const menu = (page: Page) => page.locator(".fo-table-ctx:not([data-leaving])");
const background = (page: Page, at: string) =>
	cell(page, at).evaluate((el) => getComputedStyle(el).backgroundColor);
const CLEAR = "rgba(0, 0, 0, 0)";

async function drag(page: Page, from: string, to: string) {
	const a = await cell(page, from).boundingBox();
	const b = await cell(page, to).boundingBox();
	if (!a || !b) throw new Error("no such cell");
	await page.mouse.move(a.x + 8, a.y + 8);
	await page.mouse.down();
	await page.mouse.move(b.x + 8, b.y + 8, { steps: 6 });
	await page.mouse.up();
}

async function phone(
	browser: Browser,
	options: { glass: boolean; value?: string },
) {
	const { defaultBrowserType: _, ...device } = devices["iPhone 13"];
	const context = await browser.newContext(device as BrowserContextOptions);
	const page = await context.newPage();
	await open(page, options);
	const cdp = await context.newCDPSession(page);
	/** A finger from the middle of one thing to another, held there at the end. */
	const touch = async (
		from: Locator,
		to: Locator | { x: number; y: number },
		hold = 60,
	) => {
		const middle = async (of: Locator) => {
			const box = await of.boundingBox();
			if (!box) throw new Error("nothing there");
			return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
		};
		const a = await middle(from);
		const b = "x" in to ? to : await middle(to);
		const send = (type: "touchStart" | "touchMove" | "touchEnd", at?: typeof a) =>
			cdp.send("Input.dispatchTouchEvent", {
				type,
				touchPoints: at ? [at] : [],
			});
		await send("touchStart", a);
		for (let i = 1; i <= 8; i++)
			await send("touchMove", {
				x: a.x + ((b.x - a.x) * i) / 8,
				y: a.y + ((b.y - a.y) * i) / 8,
			});
		await page.waitForTimeout(hold);
		await send("touchEnd");
	};
	return { page, touch, close: () => context.close() };
}

for (const glass of [false, true]) {
	test.describe(glass ? "float glass" : "own look", () => {
		test("a table is plain until it is asked for more", async ({ page }) => {
			await open(page, { glass });
			for (const at of ["0:0", "0:2", "1:0", "2:2"])
				expect(await background(page, at)).toBe(CLEAR);

			await text(page, "1:1").click();
			await tool(page, "表格选项").click();
			const option = (name: string) =>
				page
					.locator(".fo-table-options:not([data-leaving])")
					.getByRole("menuitemradio", { name });
			await expect(option("表头行背景色")).toHaveAttribute(
				"aria-checked",
				"false",
			);
			await expect(option("左右外边框")).toHaveAttribute("aria-checked", "true");
			// It stays open for the next one.
			await option("表头行背景色").click();
			await option("左右外边框").click();
			await option("首列背景色").click();
			await option("上下外边框").click();
			await expect(option("表头行背景色")).toHaveAttribute(
				"aria-checked",
				"true",
			);
			await expect
				.poll(() => markdown(page))
				.toBe(
					`before\n\n${GRID}\n<!-- table: header-row; header-column; no-end-borders; no-side-borders -->\n\nafter\n`,
				);
			for (const at of ["0:0", "0:2", "1:0", "2:0"])
				await expect.poll(() => background(page, at)).not.toBe(CLEAR);
			expect(await background(page, "1:1")).toBe(CLEAR);
			await option("首列背景色").click();
			await expect.poll(() => background(page, "2:0")).toBe(CLEAR);
			// The caret never left the cell.
			await tool(page, "表格选项").click();
			await expect(option("首列背景色")).toHaveCount(0);
			await expect(text(page, "1:1")).toBeFocused();
		});

		test("lines between the cells and around them, or none", async ({
			page,
		}) => {
			await open(page, { glass });
			const table = page.locator(".fo-table-block table");
			/** Of a cell in the middle, of the table's own frame, and to find one's way. */
			const lines = () =>
				table.evaluate((el) => {
					const inside = el.querySelector('[data-cell="1:1"]') ?? el;
					return [
						getComputedStyle(inside).borderLeftStyle,
						getComputedStyle(el).borderLeftStyle,
						getComputedStyle(inside, "::before").borderRightWidth,
					];
				});
			const box = await cell(page, "1:1").boundingBox();
			const pick = async (name: string) => {
				await text(page, "0:0").click();
				await tool(page, "表格选项").click();
				const options = page.locator(".fo-table-options:not([data-leaving])");
				await options.getByRole("button", { name, exact: true }).click();
				await expect(
					options.getByRole("button", { name, exact: true }),
				).toHaveAttribute("aria-pressed", "true");
				await page.keyboard.press("Escape");
			};
			await pick("无边框");
			expect(await markdown(page)).toContain(
				"<!-- table: no-end-borders; no-side-borders; no-inner-borders -->",
			);
			// While one is at it the cells can be seen. The pointer has to move: the
			// browser does not always notice that the menu above the table is gone.
			await cell(page, "1:1").hover();
			await expect.poll(lines).toEqual(["none", "hidden", "1px"]);
			await page.mouse.move(2, 2);
			await page.getByText("after").click();
			await page.mouse.move(2, 2);
			await expect.poll(lines).toEqual(["none", "hidden", "0px"]);
			// The lines took room: a cell moves by those above it, and no more.
			const after = await cell(page, "1:1").boundingBox();
			expect(Math.abs((after?.y ?? 0) - (box?.y ?? 0))).toBeLessThanOrEqual(2);
			expect(Math.abs((after?.x ?? 0) - (box?.x ?? 0))).toBeLessThanOrEqual(2);

			await pick("仅外边框");
			await page.getByText("after").click();
			await page.mouse.move(2, 2);
			await expect.poll(lines).toEqual(["none", "solid", "0px"]);
			await pick("仅内边框");
			await page.getByText("after").click();
			await expect.poll(lines).toEqual(["solid", "hidden", "0px"]);
			await pick("全部边框");
			expect(await markdown(page)).not.toContain("<!--");
		});

		test("a new table has the lines of the settings, others keep theirs", async ({
			page,
		}) => {
			await open(page, {
				glass,
				options: '{ settings: { tableBorders: "none" } }',
			});
			await page.getByText("after").click();
			await page.keyboard.press("End");
			await page.keyboard.press("Enter");
			await page.keyboard.type("/biaoge");
			await page.keyboard.press("Enter");
			await expect(page.locator(".fo-table-block table")).toHaveCount(2);
			await expect(page.locator(".fo-table-block table").nth(0)).not.toHaveAttribute(
				"data-open",
			);
			await expect(page.locator(".fo-table-block table").nth(1)).toHaveAttribute(
				"data-open",
				"ends sides inner",
			);
		});

		test("one cell or several get a background by the right button", async ({
			page,
		}) => {
			await open(page, { glass });
			await drag(page, "1:0", "2:1");
			await expect(page.locator(".fo-table-block .selected")).toHaveCount(4);
			await cell(page, "2:1").click({ button: "right" });
			await menu(page).locator(".fo-swatch").nth(1).click();
			await expect
				.poll(() => markdown(page))
				.toContain(`<!-- table: fill ${LIGHT} A2:B3 -->`);
			await expect(menu(page)).toHaveCount(0);
			// The selection is still there, over a color that shows.
			await expect(page.locator(".fo-table-block .selected")).toHaveCount(4);
			await expect
				.poll(() => background(page, "1:0"))
				.toBe("rgba(245, 68, 68, 0.2)");

			await text(page, "2:2").click({ button: "right" });
			await menu(page).locator(".fo-swatch").nth(4).click();
			await expect.poll(() => markdown(page)).toContain("fill #34c72433 C3");
			// One of them back to none, from the bar at the table.
			await text(page, "1:0").click();
			await tool(page, "单元格背景色").click();
			await page.getByRole("button", { name: "无背景色" }).click();
			await expect
				.poll(() => markdown(page))
				.toContain(`<!-- table: fill ${LIGHT} B2 A3:B3; fill #34c72433 C3 -->`);
			await expect.poll(() => background(page, "1:0")).toBe(CLEAR);
			await page.keyboard.press("ControlOrMeta+z");
			await expect.poll(() => markdown(page)).toContain(`${LIGHT} A2:B3`);
		});

		test("cells are merged, typed in, passed by the keys, and split", async ({
			page,
		}) => {
			await open(page, { glass });
			await drag(page, "0:0", "1:1");
			await tool(page, "合并单元格").click();
			await expect(cell(page, "0:0")).toHaveAttribute("rowspan", "2");
			await expect(cell(page, "0:0")).toHaveAttribute("colspan", "2");
			await expect(page.locator("[data-cell]")).toHaveCount(6);
			await expect(text(page, "0:0")).toBeFocused();
			await page.keyboard.type("!");
			await expect
				.poll(() => markdown(page))
				.toBe(
					"before\n\n| a1<br>b1<br>a2<br>b2! |   | c1 |\n| --- | --- | --- |\n|   |   | c2 |\n| a3 | b3 | c3 |\n<!-- table: merge A1:B2 -->\n\nafter\n",
				);

			// Past all of it, and back into it from any side.
			await page.keyboard.press("ArrowRight");
			await expect(text(page, "0:2")).toBeFocused();
			await page.keyboard.press("Tab");
			await expect(text(page, "1:2")).toBeFocused();
			await page.keyboard.press("Home");
			await page.keyboard.press("ArrowLeft");
			await expect(text(page, "0:0")).toBeFocused();
			await page.keyboard.press("ArrowDown");
			await expect(text(page, "2:0")).toBeFocused();
			await text(page, "2:1").click();
			await page.keyboard.press("ArrowUp");
			await expect(text(page, "0:0")).toBeFocused();

			// A selection that touches it has all of it.
			await drag(page, "2:1", "2:2");
			await expect(page.locator(".fo-table-block .selected")).toHaveCount(2);
			await drag(page, "1:2", "0:0");
			await expect(page.locator(".fo-table-block .selected")).toHaveCount(3);

			await text(page, "0:0").click();
			await text(page, "0:0").click({ button: "right" });
			await expect(
				menu(page).getByRole("menuitem", { name: "合并单元格" }),
			).toHaveCount(0);
			await menu(page).getByRole("menuitem", { name: "拆分单元格" }).click();
			await expect(page.locator("[data-cell]")).toHaveCount(9);
			await expect(text(page, "0:0")).toBeFocused();
			expect(await markdown(page)).not.toContain("<!--");
		});

		test("rows and columns go in and out around a merged cell", async ({
			page,
		}) => {
			await open(page, {
				glass,
				value: `${GRID}\n<!-- table: merge A2:B3 -->\n`,
			});
			await text(page, "1:2").click();
			await tool(page, "在下方插入行").click();
			await expect(cell(page, "1:0")).toHaveAttribute("rowspan", "3");
			await expect(text(page, "2:2")).toBeFocused();
			await text(page, "1:2").click();
			await tool(page, "删除行").click();
			await expect(cell(page, "1:0")).toHaveAttribute("rowspan", "2");
			await expect(text(page, "1:0")).toHaveText("a2");
			await text(page, "0:0").click();
			await tool(page, "删除列").click();
			await expect(cell(page, "1:0")).toHaveAttribute("colspan", "1");
			await expect(text(page, "1:0")).toHaveText("a2");
			await expect.poll(() => markdown(page)).toContain("merge A2:A3");
		});

		test("what is done stays in the table with the selection", async ({
			page,
		}) => {
			await open(page, { glass, value: `one\n\n${GRID}\n\ntwo\n\n${GRID}\n` });
			const tables = page.locator(".fo-table-block");
			const second = await tables.nth(1).locator('[data-cell="1:1"]').boundingBox();
			const first = await cell(page, "1:1").first().boundingBox();
			if (!first || !second) throw new Error("no cells");
			// Dragged far out of the first table, into the second.
			await page.mouse.move(first.x + 8, first.y + 8);
			await page.mouse.down();
			await page.mouse.move(first.x + 8, first.y + 50, { steps: 5 });
			await page.mouse.move(second.x + 8, second.y + 8, { steps: 12 });
			await page.mouse.up();
			await expect(tables.nth(1).locator(".selected")).toHaveCount(0);
			await expect(page.locator(".fo-blk.selected")).toHaveCount(0);
			await expect(tables.first().locator(".selected")).not.toHaveCount(0);
			await expect(tools(page)).toHaveCount(1);
			await expect(tables.first().locator(".fo-table-tools")).toBeVisible();
			await tool(page, "单元格背景色").click();
			await page
				.locator(".fo-cell-fill-menu:not([data-leaving]) .fo-swatch")
				.first()
				.click();
			await expect
				.poll(async () => (await markdown(page)).match(/<!-- table/g)?.length)
				.toBe(1);
			await expect(tables.nth(1).locator("td[style*=background]")).toHaveCount(0);
		});

		test("the preview, the renderer and a reader show the same", async ({
			page,
			browser,
		}) => {
			const value = `${GRID}\n<!-- table: header-row; no-side-borders; merge A1:B2; fill ${LIGHT} C3 -->\n`;
			const look = (on: Page) =>
				on
					.locator("table")
					.first()
					.evaluate((table) => ({
						cells: Array.from(table.querySelectorAll("th, td"), (el) => {
							const { rowSpan, colSpan } = el as HTMLTableCellElement;
							const css = getComputedStyle(el);
							return [rowSpan, colSpan, css.backgroundColor, css.fontWeight];
						}),
						left: getComputedStyle(table).borderLeftStyle,
						top: getComputedStyle(table).borderTopStyle,
					}));
			await open(page, { glass, value });
			const editor = await look(page);
			expect(editor.cells).toHaveLength(6);
			expect(editor.cells[0].slice(0, 2)).toEqual([2, 2]);
			expect(editor.cells[5][2]).toBe("rgba(245, 68, 68, 0.2)");
			expect([editor.left, editor.top]).toEqual(["hidden", "solid"]);
			await page.evaluate(() =>
				(window as unknown as { a: { setMode(m: string): void } }).a.setMode(
					"preview",
				),
			);
			await page.locator(".fo-preview table").waitFor();
			expect(await look(page)).toEqual(editor);
			const reader = await browser.newPage();
			await open(reader, { value, render: true });
			expect(await look(reader)).toEqual(editor);
			await reader.close();
		});

		test("a phone: a panel of its own for the table", async ({ browser }) => {
			const { page, close } = await phone(browser, { glass });
			await text(page, "1:0").tap();
			const bar = page.getByRole("toolbar", { name: "键盘工具栏" });
			await bar.getByRole("button", { name: "表格", exact: true }).tap();
			const panel = page.locator(".fo-dock-table");
			const press = (name: string) =>
				panel.getByRole("button", { name, exact: true });
			await press("合并右侧").tap();
			await expect(cell(page, "1:0")).toHaveAttribute("colspan", "2");
			await press(`单元格背景色 ${LIGHT}`).tap();
			await press("表头行背景色").tap();
			await expect(press("表头行背景色")).toHaveAttribute(
				"aria-pressed",
				"true",
			);
			await press("上下外边框").tap();
			await expect
				.poll(() => markdown(page))
				.toContain(
					`<!-- table: header-row; no-end-borders; merge A2:B2; fill ${LIGHT} A2:B2 -->`,
				);
			await press("拆分单元格").tap();
			await expect(cell(page, "1:0")).toHaveAttribute("colspan", "1");
			await expect(press("拆分单元格")).toBeDisabled();
			// All the lines at once, and one kind of them.
			await press("无边框").tap();
			await expect(press("无边框")).toHaveAttribute("aria-pressed", "true");
			await expect
				.poll(() => markdown(page))
				.toContain("no-end-borders; no-side-borders; no-inner-borders");
			await press("内边框").tap();
			await expect(press("仅内边框")).toHaveAttribute("aria-pressed", "true");
			await press("全部边框").tap();
			await expect.poll(() => markdown(page)).not.toContain("borders");
			// The next merge starts from one cell again.
			await press("合并右侧").tap();
			await expect.poll(() => markdown(page)).toContain("merge A2:B2");
			await press("在下方插入行").tap();
			await expect(page.locator(".fo-table-block tr")).toHaveCount(4);
			await press("删除行").tap();
			await expect(page.locator(".fo-table-block tr")).toHaveCount(3);

			// The style panel has what is for text, and nothing that does nothing.
			await bar.getByRole("button", { name: "文字样式" }).tap();
			const styles = page.locator(".fo-dock-format:not(.fo-dock-table)");
			await expect(styles.getByRole("button", { name: "粗体" })).toBeVisible();
			await styles.getByRole("button", { name: "字重 细" }).tap();
			await page.keyboard.type("x");
			await expect
				.poll(() => markdown(page))
				.toContain('<span style="font-weight: 300">x</span>');
			await expect(
				styles.getByRole("button", { name: "一级标题" }),
			).toHaveCount(0);
			await close();
		});

		test("a phone: a finger chooses cells by the dots", async ({ browser }) => {
			const { page, touch, close } = await phone(browser, { glass });
			const selected = page.locator(".fo-table-block .selected");
			const dots = page.locator(".fo-table-block .fo-range-grip:visible");
			await expect(dots).toHaveCount(0);
			await text(page, "1:0").tap();
			await expect(dots).toHaveCount(1);
			const end = page.locator(".fo-table-block .fo-range-grip.end");
			const start = page.locator(".fo-table-block .fo-range-grip.start");
			await touch(end, cell(page, "2:1"));
			await expect(selected).toHaveCount(4);
			await expect(dots).toHaveCount(2);
			// Nothing the keyboard would leave for.
			await expect(text(page, "1:0")).toBeFocused();
			const bar = page.getByRole("toolbar", { name: "键盘工具栏" });
			await expect(bar).toBeVisible();

			// Smaller again, from the other corner; the caret goes along.
			await touch(start, cell(page, "2:0"));
			await expect(selected).toHaveCount(2);
			await expect(text(page, "2:0")).toBeFocused();

			// The panel keeps what is chosen, and works on all of it.
			await touch(start, cell(page, "1:0"));
			await expect(selected).toHaveCount(4);
			await bar.getByRole("button", { name: "表格", exact: true }).tap();
			const panel = page.locator(".fo-dock-table");
			await expect(panel).toContainText("4 个单元格的背景色");
			await expect(selected).toHaveCount(4);
			await panel
				.getByRole("button", { name: `单元格背景色 ${LIGHT}`, exact: true })
				.tap();
			await expect
				.poll(() => markdown(page))
				.toContain(`<!-- table: fill ${LIGHT} A2:B3 -->`);
			await panel.getByRole("button", { name: "合并单元格" }).tap();
			await expect(cell(page, "1:0")).toHaveAttribute("rowspan", "2");
			await expect(text(page, "1:0")).toHaveText("a2 b2 a3 b3");
			await expect(selected).toHaveCount(0);
			await expect(panel.getByRole("button", { name: "合并右侧" })).toBeEnabled();
			await close();
		});

		test("undo and redo leave the caret in its cell", async ({ page }) => {
			await open(page, { glass });
			await text(page, "2:1").click();
			await page.keyboard.press("End");
			await page.keyboard.type("x");
			await page.keyboard.press("ControlOrMeta+z");
			await expect(text(page, "2:1")).toHaveText("b3");
			await expect(text(page, "2:1")).toBeFocused();
			await page.keyboard.press("ControlOrMeta+Shift+z");
			await expect(text(page, "2:1")).toHaveText("b3x");
			await expect(text(page, "2:1")).toBeFocused();
			await page.keyboard.type("y");
			await expect(text(page, "2:1")).toHaveText("b3xy");
		});

		test("a phone: keys with cells chosen, and wide tables", async ({
			browser,
		}) => {
			const wide = "| a | b | c | d | e | f |\n| - | - | - | - | - | - |\n| 1 | 2 | 3 | 4 | 5 | 6 |\n| 7 | 8 | 9 | 0 | 1 | 2 |";
			const { page, touch, close } = await phone(browser, {
				glass,
				value: `${wide}\n`,
			});
			const selected = page.locator(".fo-table-block .selected");
			const end = page.locator(".fo-table-block .fo-range-grip.end");
			await text(page, "1:0").tap();
			await touch(end, cell(page, "2:1"));
			await expect(selected).toHaveCount(4);
			await page.keyboard.press("Backspace");
			await expect
				.poll(() => markdown(page))
				.toContain("|   |   | 3 | 4 | 5 | 6 |\n|   |   | 9 | 0 | 1 | 2 |");
			await expect(selected).toHaveCount(4);
			// Typing goes on in the cell with the caret.
			await page.keyboard.type("x");
			await expect(selected).toHaveCount(0);
			await expect(text(page, "1:0")).toHaveText("x");
			await touch(end, cell(page, "1:1"));
			await expect(selected).toHaveCount(2);
			await text(page, "1:2").tap();
			await expect(selected).toHaveCount(0);

			// Held at the side the table comes along; swiping it does as before.
			const scroll = page.locator(".fo-table-scroll");
			const view = await scroll.boundingBox();
			if (!view) throw new Error("no table");
			await touch(
				end,
				{ x: view.x + view.width - 4, y: view.y + view.height - 10 },
				1500,
			);
			expect(await scroll.evaluate((el) => el.scrollLeft)).toBeGreaterThan(50);
			await expect(cell(page, "2:5")).toHaveClass(/selected/);
			await expect(cell(page, "1:2")).toHaveClass(/selected/);
			await expect(cell(page, "1:1")).not.toHaveClass(/selected/);
			// The dots add nothing to scroll to.
			expect(
				await page.evaluate(() => {
					const el = document.querySelector("[data-scroller]") as HTMLElement;
					return el.scrollWidth - el.clientWidth;
				}),
			).toBe(0);
			await close();
		});
	});
}

test("find reaches the text of merged cells", async ({ page }) => {
	await open(page, { value: `${GRID}\n<!-- table: merge B1:B3 -->\n` });
	await page.evaluate(() =>
		(window as unknown as { a: { openFind(): void } }).a.openFind(),
	);
	await page.locator(".fo-find input").first().fill("c3");
	await expect
		.poll(() =>
			page.evaluate(() => {
				const found = CSS.highlights.get("fo-find-current");
				return found && Array.from(found, (range) => String(range)).join();
			}),
		)
		.toBe("c3");
});
