import { existsSync, readFileSync } from "node:fs";
import {
	type BrowserContextOptions,
	devices,
	expect,
	type Page,
	test,
} from "@playwright/test";

/*
 * Code blocks: the language menu, wrapping, line numbers, colors, and the same
 * in the preview and the renderer. From the package builds, in both looks.
 */

const packages = new URL("../packages/", import.meta.url);
test.skip(
	!existsSync(new URL("folio/dist/folio.standalone.js", packages)) ||
		!existsSync(new URL("float-glass/dist/index.js", packages)),
	"build packages/folio and packages/float-glass first",
);

const LONG = `const long = "${"0123456789".repeat(30)}";`;
const DOC = `before\n\n\`\`\`ts\n/* one\n   two */\n${LONG}\n\nlast();\n\`\`\`\n\nafter\n`;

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
		const skin = glass
			? 'import { floatGlass } from "/float-glass/dist/index.js"; const skin = floatGlass;'
			: "const skin = undefined;";
		const start = render
			? `import { renderDocument } from "/folio/dist/render.js";
window.a = renderDocument(document.getElementById("a"), { markdown: ${JSON.stringify(value)}, ...(${options}) });`
			: `import { createEditor } from "/folio/dist/folio.standalone.js"; ${skin}
window.a = createEditor("#a", { locale: "zh", versions: false, defaultValue: ${JSON.stringify(value)}, skin, ...(${options}) });`;
		return route.fulfill({
			contentType: "text/html",
			body: `<!doctype html><html lang="zh"${glass ? ' data-skin="float-glass"' : ""}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/folio/dist/style.css">${css}</head><body style="margin:0"><div id="a" style="height:100vh"></div><script type="module">${start}</script></body></html>`,
		});
	});
	await page.goto("http://folio.test/");
	await page
		.locator(render ? "pre[data-language-name] .fo-code-tools" : ".fo-code-block")
		.first()
		.waitFor();
}

const markdown = (page: Page) =>
	page.evaluate(() =>
		(window as unknown as { a: { getMarkdown(): string } }).a.getMarkdown(),
	);
const setMode = (page: Page, mode: string) =>
	page.evaluate(
		(m) =>
			(window as unknown as { a: { setMode(m: string): void } }).a.setMode(m),
		mode,
	);
const block = (page: Page) => page.locator(".fo-code-block").first();
const field = (page: Page) => page.locator(".fo-code-area-input").first();
const language = (page: Page) => page.locator("button.fo-code-lang").first();
/** On the block, not in the keyboard toolbar. */
const tool = (page: Page, name: string) =>
	page
		.locator("button:not(.fo-dock button)")
		.and(page.getByRole("button", { name, exact: true }));
const menu = (page: Page) => page.locator(".fo-lang-menu:not([data-leaving])");

/**
 * Where the text drawn below and the field over it begin and end. They have to
 * agree, or the caret is not where the letters are.
 */
const layers = (page: Page) =>
	block(page).evaluate((el) => {
		const layer = el.querySelector(".fo-code-area-layer") as HTMLElement;
		const ta = el.querySelector("textarea") as HTMLTextAreaElement;
		const line = layer.firstElementChild as HTMLElement;
		const text = document.createRange();
		text.selectNodeContents(line);
		const style = getComputedStyle(ta);
		return {
			left:
				text.getBoundingClientRect().left -
				(ta.getBoundingClientRect().left + Number.parseFloat(style.paddingLeft)),
			height: layer.offsetHeight - ta.offsetHeight,
			// Nothing of the text is outside the field.
			over: [ta.scrollWidth - ta.clientWidth, ta.scrollHeight - ta.clientHeight],
			font: style.font === getComputedStyle(line).font,
			lineHeight: style.lineHeight === getComputedStyle(line).lineHeight,
		};
	});
const ALIGNED = { height: 0, over: [0, 0], font: true, lineHeight: true };
async function expectAligned(page: Page) {
	const { left, ...rest } = await layers(page);
	expect(Math.abs(left)).toBeLessThan(0.6);
	expect(rest).toEqual(ALIGNED);
}

for (const glass of [false, true]) {
	test.describe(glass ? "float glass" : "own look", () => {
		test("the language is picked from a menu one can search", async ({
			page,
		}) => {
			await open(page, { glass });
			await expect(language(page)).toHaveText("TypeScript");
			await field(page).click();
			await language(page).click();
			const search = menu(page).getByRole("textbox");
			await expect(search).toBeFocused();
			await expect(menu(page).locator(".on")).toHaveText("TypeScript");
			await search.fill("py");
			await expect(menu(page).getByRole("menuitemradio").first()).toHaveText(
				"Python",
			);
			await page.keyboard.press("Enter");
			await expect(menu(page)).toHaveCount(0);
			await expect(language(page)).toHaveText("Python");
			expect(await markdown(page)).toContain("```python\n");
			// Back where one was writing.
			await expect(field(page)).toBeFocused();

			await language(page).click();
			await expect(search).toBeFocused();
			await page.keyboard.press("Escape");
			await expect(menu(page)).toHaveCount(0);
			await expect(field(page)).toBeFocused();

			// Any other name is fine too.
			await language(page).click();
			await search.fill("brain fuck");
			await menu(page).getByText("使用“brain-fuck”").click();
			await expect(language(page)).toHaveText("brain-fuck");
			await language(page).click();
			await menu(page).getByText("纯文本").click();
			expect(await markdown(page)).toContain("```\n/* one");
		});

		test("wrapping and line numbers, with the caret on the letters", async ({
			page,
		}) => {
			await open(page, { glass });
			const scroll = page.locator(".fo-code-scroll");
			const room = () =>
				scroll.evaluate((el) => el.scrollWidth - el.clientWidth);
			expect(await room()).toBeGreaterThan(500);
			await expectAligned(page);

			await tool(page, "行号").click();
			await expect(tool(page, "行号")).toHaveAttribute("aria-pressed", "true");
			expect(await markdown(page)).toContain("```ts showLineNumbers\n");
			await expectAligned(page);
			// The numbers stay while the code goes under them.
			const number = () =>
				page
					.locator(".fo-ln")
					.nth(2)
					.evaluate((el) => {
						const box = el.closest(".fo-code-scroll") as HTMLElement;
						const range = document.createRange();
						range.selectNodeContents(el);
						return {
							content: getComputedStyle(el, "::before").content,
							text: range.getBoundingClientRect().left -
								box.getBoundingClientRect().left,
						};
					});
			expect((await number()).content).toBe('"3"');
			const before = (await number()).text;
			await scroll.evaluate((el) => {
				el.scrollLeft = 200;
			});
			expect((await number()).text).toBeCloseTo(before - 200, 0);
			await scroll.evaluate((el) => {
				el.scrollLeft = 0;
			});

			await tool(page, "自动换行").click();
			expect(await room()).toBe(0);
			await expectAligned(page);
			expect(await markdown(page)).toContain("```ts showLineNumbers wrap\n");
			await tool(page, "行号").click();
			await expectAligned(page);
			await tool(page, "自动换行").click();
			// What is the default needs no word.
			expect(await markdown(page)).toContain("```ts\n");
			// Each is a step to undo.
			await field(page).click();
			await page.keyboard.press("ControlOrMeta+z");
			await expect(tool(page, "自动换行")).toHaveAttribute(
				"aria-pressed",
				"true",
			);
		});

		test("the caret stays in view and clear of the numbers", async ({
			page,
		}) => {
			await open(page, { glass });
			await tool(page, "行号").click();
			const scroll = page.locator(".fo-code-scroll");
			const left = () => scroll.evaluate((el) => el.scrollLeft);
			await field(page).evaluate((el: HTMLTextAreaElement) => {
				el.focus();
				const at = el.value.indexOf(";");
				el.setSelectionRange(at, at);
			});
			await page.keyboard.type("x");
			await expect.poll(left).toBeGreaterThan(500);
			await page.keyboard.press("Home");
			await expect.poll(left).toBe(0);
		});

		test("lines get a background, which follows them", async ({ page }) => {
			await open(page, { glass, value: "```js\none\ntwo\nthree\nfour\n```\n" });
			const select = (from: number, to: number) =>
				field(page).evaluate(
					(el: HTMLTextAreaElement, [from, to]) => {
						el.focus();
						el.setSelectionRange(from, to);
					},
					[from, to],
				);
			const colors = () =>
				page
					.locator(".fo-code-area-layer .fo-ln")
					.evaluateAll((lines) =>
						lines.map((el) => (el as HTMLElement).dataset.lineColor ?? ""),
					);
			const lines = page.locator(".fo-line-colors:not([data-leaving])");
			// From "two" to the start of "four", which is not selected itself.
			await select(5, 14);
			await tool(page, "行高亮").click();
			await expect(lines).toContainText("高亮第 2–3 行");
			await expect(lines.locator("button.fo-swatch")).toHaveCount(5);
			await lines.getByRole("button", { name: "黄色" }).click();
			await expect(lines).toHaveCount(0);
			await expect(field(page)).toBeFocused();
			expect(await colors()).toEqual(["", "yellow", "yellow", ""]);
			expect(await markdown(page)).toContain("```js {2-3}\n");

			await select(5, 5);
			await tool(page, "行高亮").click();
			await expect(lines).toContainText("高亮第 2 行");
			await lines.getByRole("button", { name: "绿色" }).click();
			expect(await markdown(page)).toContain("```js {3} ins={2}\n");

			// A line more above.
			await select(3, 3);
			await page.keyboard.press("Enter");
			await page.keyboard.type("new");
			expect(await colors()).toEqual(["", "", "green", "yellow", ""]);
			await expectAligned(page);
			// Over the whole width of the block, in the one color.
			const line = await page.locator(".fo-ln").nth(2).evaluate((el) => {
				const box = el.getBoundingClientRect();
				const block = (
					el.closest(".fo-code-scroll") as HTMLElement
				).getBoundingClientRect();
				return {
					reach: [box.left - 16 <= block.left, box.right + 20 >= block.right],
					color: getComputedStyle(el).backgroundColor,
				};
			});
			expect(line).toEqual({
				reach: [true, true],
				color: "rgb(218, 251, 225)",
			});

			// The same color again takes it away, and undo brings it back.
			await select(9, 9);
			await tool(page, "行高亮").click();
			await expect(lines.getByRole("button", { name: "绿色" })).toHaveAttribute(
				"aria-pressed",
				"true",
			);
			await lines.getByRole("button", { name: "绿色" }).click();
			expect(await colors()).toEqual(["", "", "", "yellow", ""]);
			await page.keyboard.press("ControlOrMeta+z");
			expect(await colors()).toEqual(["", "", "green", "yellow", ""]);
			await select(9, 15);
			await tool(page, "行高亮").click();
			await lines.getByText("无背景色").click();
			expect(await markdown(page)).toContain("```js\n");
		});

		test("a block folds to its head", async ({ page }) => {
			await open(page, { glass });
			await field(page).click();
			await tool(page, "折叠代码").click();
			await expect(field(page)).toHaveCount(0);
			const unfold = tool(page, "展开 5 行");
			await page.mouse.move(0, 0);
			await expect(unfold).toBeVisible();
			await expect(unfold).toHaveCSS("opacity", "1");
			await expect(tool(page, "行号")).toHaveCount(0);
			expect((await block(page).boundingBox())?.height).toBeLessThan(45);
			expect(await markdown(page)).toContain("```ts collapsed\n");
			await expect(page.locator(".fo-blk-code.selected")).toHaveCount(1);
			await page.keyboard.press("ControlOrMeta+z");
			await expect(field(page)).toBeVisible();
			await page.keyboard.press("ControlOrMeta+Shift+z");
			await expect(field(page)).toHaveCount(0);

			// The preview has it the same way.
			const height = (await block(page).boundingBox())?.height;
			await setMode(page, "preview");
			const pre = page.locator(".fo-preview pre");
			await expect(pre).toHaveAttribute("data-folded", "true");
			expect((await pre.boundingBox())?.height).toBeCloseTo(height ?? 0, 0);
			await tool(page, "展开 5 行").click();
			await expect(pre.locator("code")).toBeVisible();
			await tool(page, "折叠代码").click();
			await expect(pre.locator("code")).toBeHidden();
			await setMode(page, "wysiwyg");

			// What is searched for is shown, the document stays as it is.
			await page.evaluate(() =>
				(window as unknown as { a: { openFind(): void } }).a.openFind(),
			);
			await page.locator(".fo-find input").fill("last()");
			await expect(field(page)).toBeVisible();
			expect(await markdown(page)).toContain("```ts collapsed\n");
			await page.keyboard.press("Escape");
			await tool(page, "折叠代码").click();
			await expect(field(page)).toHaveCount(0);
			await unfold.click();
			await expect(field(page)).toBeVisible();
			expect(await markdown(page)).toContain("```ts\n");
		});

		test("a phone: lines get a background, a folded block moves and goes", async ({
			browser,
		}) => {
			const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];
			const context = await browser.newContext(phone as BrowserContextOptions);
			const page = await context.newPage();
			await open(page, { glass });
			// All buttons are on the screen, next to the language.
			const name = await language(page).boundingBox();
			const first = await tool(page, "行高亮").boundingBox();
			expect((name?.x ?? 0) + (name?.width ?? 0)).toBeLessThan(first?.x ?? 0);
			await page.locator(".fo-code-scroll").tap({ position: { x: 30, y: 10 } });
			await expect(field(page)).toBeFocused();
			await tool(page, "行高亮").tap();
			await page.getByRole("button", { name: "蓝色" }).tap();
			await expect(field(page)).toBeFocused();
			expect(await markdown(page)).toContain("```ts blue={1}\n");

			await tool(page, "折叠代码").tap();
			// The caret stays, out of sight, until it goes elsewhere.
			await expect(page.locator(".fo-code-scroll")).toHaveCSS("opacity", "0");
			await page.locator(".fo-rich", { hasText: "before" }).tap();
			await expect(field(page)).toHaveCount(0);
			await expect(page.locator(".fo-blk-code.selected")).toHaveCount(0);
			const head = await page.locator(".fo-code-head").boundingBox();
			if (!head) throw new Error("no head");
			await page.touchscreen.tap(
				head.x + head.width / 2 - 20,
				head.y + head.height / 2,
			);
			await expect(page.locator(".fo-blk-code.selected")).toHaveCount(1);
			const bar = page.getByRole("toolbar", { name: "键盘工具栏" });
			await bar.getByRole("button", { name: "下移" }).tap();
			expect(await markdown(page)).toMatch(/^before\n\nafter\n\n```ts/);
			await tool(page, "展开 5 行").tap();
			await expect(field(page)).toBeVisible();
			await tool(page, "折叠代码").tap();
			await page.touchscreen.tap(
				head.x + head.width / 2 - 20,
				((await page.locator(".fo-code-head").boundingBox())?.y ?? 0) +
					head.height / 2,
			);
			await bar.getByRole("button", { name: "删除" }).tap();
			await expect(block(page)).toHaveCount(0);
			await context.close();
		});

		test("a second press on the emoji button closes the panel", async ({
			page,
		}) => {
			await open(page, { glass });
			await page.locator(".fo-rich", { hasText: "before" }).click();
			const button = page.locator('.fo-format-toolbar [aria-label="表情"]').first();
			const panel = page.locator(".fo-emoji-panel:not([data-leaving])");
			for (let i = 0; i < 2; i++) {
				await button.click();
				await expect(panel).toBeVisible();
				await expect(panel.locator("input")).toBeFocused();
				await button.click();
				await page.waitForTimeout(200);
				await expect(panel).toHaveCount(0);
			}
			// Back where one was writing.
			await page.keyboard.type("!");
			expect(await markdown(page)).toMatch(/^(before!|bef!ore|be!fore|befo!re|befor!e)/);

			// The menu of a block's handle had the same fault.
			await page.locator(".fo-rich", { hasText: "after" }).hover();
			const handle = page.locator(".fo-grip:visible").first();
			const menu_ = page.locator(".fo-block-menu:not([data-leaving])");
			await handle.click();
			await expect(menu_).toBeVisible();
			await handle.click();
			await page.waitForTimeout(200);
			await expect(menu_).toHaveCount(0);
		});

		test("an emoji goes where the caret is in the code", async ({
			page,
			browser,
		}) => {
			const value = "```js\none\ntwo\nthree\n```\n\nafter\n";
			const caretAt = (on: Page, from: number, to = from) =>
				field(on).evaluate(
					(el: HTMLTextAreaElement, [from, to]) => {
						el.focus();
						el.setSelectionRange(from, to);
					},
					[from, to],
				);
			const caret = (on: Page) =>
				field(on).evaluate((el: HTMLTextAreaElement) => el.selectionStart);
			await open(page, { glass, value });
			const button = page.locator('.fo-format-toolbar [aria-label="表情"]');
			const pick = () =>
				page.locator(".fo-emoji-panel .fo-emoji").first().click();
			await caretAt(page, 5);
			await button.first().click();
			await pick();
			await expect(field(page)).toHaveValue(/^one\nt[^\w\n]+wo\nthree$/);
			await expect(field(page)).toBeFocused();
			// Behind the emoji, to write on.
			await page.keyboard.type("x");
			await expect(field(page)).toHaveValue(/^one\nt[^\w\n]+xwo\nthree$/);
			// Over what is selected; and closing it leaves the caret alone.
			await caretAt(page, 0, 3);
			await button.first().click();
			await pick();
			await expect(field(page)).toHaveValue(/^[^\w\n]+\nt/);
			await caretAt(page, 1);
			await button.first().click();
			await expect(page.locator(".fo-emoji-panel:not([data-leaving]) input")).toBeFocused();
			await page.keyboard.press("Escape");
			await expect(field(page)).toBeFocused();
			expect(await caret(page)).toBe(1);
			expect(await markdown(page)).toMatch(/\nafter\n$/);

			const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];
			const context = await browser.newContext(phone as BrowserContextOptions);
			const mobile = await context.newPage();
			await open(mobile, {
				glass,
				value,
				options: '{ keyboardToolbar: { code: ["emoji", "undo"] } }',
			});
			await field(mobile).tap();
			await caretAt(mobile, 5);
			const bar = mobile.getByRole("toolbar", { name: "键盘工具栏" });
			await bar.getByRole("button", { name: "表情" }).tap();
			await mobile
				.locator(".fo-emoji-panel .fo-emoji")
				.first()
				.tap();
			await expect(field(mobile)).toHaveValue(/^one\nt[^\w\n]+wo\nthree$/);
			await context.close();
		});

		test("a phone: the toolbar has what is for code", async ({ browser }) => {
			const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];
			const context = await browser.newContext(phone as BrowserContextOptions);
			const page = await context.newPage();
			await open(page, { glass, value: "```js\none\ntwo\nthree\n```\n" });
			await field(page).tap();
			await field(page).evaluate((el: HTMLTextAreaElement) =>
				el.setSelectionRange(0, 5),
			);
			const bar = page.getByRole("toolbar", { name: "键盘工具栏" });
			const press = (name: string) =>
				bar.getByRole("button", { name, exact: true });
			await press("行高亮").tap();
			const colors = page.locator(".fo-line-colors:not([data-leaving])");
			await expect(colors).toContainText("高亮第 1–2 行");
			// Over the toolbar, not under it.
			await expect
				.poll(async () => {
					const over = await colors.boundingBox();
					const under = await bar.boundingBox();
					return over && under && over.y + over.height - under.y;
				})
				.toBeLessThanOrEqual(1);
			await colors.getByRole("button", { name: "绿色" }).tap();
			await expect.poll(() => markdown(page)).toContain("```js ins={1-2}");
			await expect(field(page)).toBeFocused();
			await press("自动换行").tap();
			await expect(press("自动换行")).toHaveAttribute("aria-pressed", "true");
			await press("行号").tap();
			await expect(press("行号")).toHaveAttribute("aria-pressed", "true");
			await expect(field(page)).toBeFocused();
			await expect
				.poll(() => markdown(page))
				.toContain("```js showLineNumbers wrap ins={1-2}");
			// Room for a finger on the block's own buttons.
			for (const box of await page
				.locator(".fo-code-tools button")
				.evaluateAll((all) =>
					all.map((el) => {
						const { width, height } = el.getBoundingClientRect();
						return Math.min(width, height);
					}),
				))
				expect(box).toBeGreaterThanOrEqual(36);

			// Folded, everything stays where the finger left it, to unfold again.
			await field(page).evaluate((el: HTMLTextAreaElement) =>
				el.setSelectionRange(5, 5),
			);
			await press("折叠代码").tap();
			await expect(block(page)).toHaveAttribute("data-folded", "true");
			await expect(page.locator(".fo-blk-code.selected")).toHaveCount(0);
			await expect(field(page)).toBeFocused();
			await expect(press("行高亮")).toBeDisabled();
			await expect(press("增加缩进")).toBeDisabled();
			await press("展开 3 行").tap();
			await expect(block(page)).not.toHaveAttribute("data-folded", "true");
			await expect(field(page)).toBeFocused();
			await expect(press("增加缩进")).toBeEnabled();
			// What is written goes on in the same place, and shows.
			await press("折叠代码").tap();
			await expect(block(page)).toHaveAttribute("data-folded", "true");
			await page.keyboard.type("X");
			await expect(block(page)).not.toHaveAttribute("data-folded", "true");
			await expect(field(page)).toHaveValue("one\ntXwo\nthree");
			// Undo takes the letter away and leaves the caret there.
			await press("撤销").tap();
			await expect(field(page)).toHaveValue("one\ntwo\nthree");
			await expect(block(page)).not.toHaveAttribute("data-folded", "true");
			expect(
				await field(page).evaluate(
					(el: HTMLTextAreaElement) => el.selectionStart,
				),
			).toBe(5);
			// A copy appears below, and the caret stays in this one.
			await press("复制块").tap();
			await expect(page.locator(".fo-code-area-input")).toHaveCount(2);
			await expect(field(page)).toBeFocused();
			await expect(page.locator(".fo-blk-code.selected")).toHaveCount(0);
			await expect(press("行高亮")).toBeVisible();
			await context.close();
		});

		test("a phone: nothing zooms, a finger finds code, block and buttons", async ({
			browser,
		}) => {
			const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];
			const context = await browser.newContext(phone as BrowserContextOptions);
			const page = await context.newPage();
			await open(page, { glass });
			/** iOS zooms in on a field under 16px. */
			const smallest = () =>
				page.evaluate(() =>
					Math.min(
						...Array.from(
							document.querySelectorAll(
								"input:not([hidden]), textarea:not(.fo-code-area-input)",
							),
							(el) => Number.parseFloat(getComputedStyle(el).fontSize),
						),
					),
				);
			expect(await smallest()).toBeGreaterThanOrEqual(16);
			// Code has the size that was chosen, as on a computer.
			await expect(field(page)).toHaveCSS("font-size", "13.44px");
			await page.evaluate(() =>
				document.documentElement.style.setProperty("--fo-code-size", "12px"),
			);
			await expect(field(page)).toHaveCSS("font-size", "12px");
			await expect(page.locator(".fo-code-area-layer .fo-ln").first()).toHaveCSS(
				"font-size",
				"12px",
			);
			await expectAligned(page);

			// The whole of the code is for the code, also its right corner.
			const area = await page.locator(".fo-code-scroll").boundingBox();
			if (!area) throw new Error("no code");
			await page.touchscreen.tap(area.x + area.width - 12, area.y + 8);
			await expect(field(page)).toBeFocused();

			// Buttons leave the focus, and with it the keyboard, where it is.
			await tool(page, "自动换行").tap();
			await expect(field(page)).toBeFocused();
			await expect(block(page)).toHaveAttribute("data-wrap", "true");
			await expectAligned(page);
			await language(page).tap();
			await expect(menu(page)).toBeVisible();
			await expect(language(page)).toHaveCSS("background-clip", "padding-box");
			await expect(field(page)).toBeFocused();
			expect(await smallest()).toBeGreaterThanOrEqual(16);
			await menu(page).getByText("Go", { exact: true }).tap();
			await expect(language(page)).toHaveText("Go");
			await expect(field(page)).toBeFocused();

			// Between the buttons the block is selected, moved and deleted.
			const name = await language(page).boundingBox();
			const tools = await page.locator(".fo-code-tools").boundingBox();
			if (!name || !tools) throw new Error("no head");
			const gap = [name.x + name.width, tools.x];
			// A finger beside a button is taken for one on it.
			expect(gap[1] - gap[0]).toBeGreaterThan(48);
			const selectBlock = () =>
				page.touchscreen.tap(
					(gap[0] + gap[1]) / 2,
					tools.y + tools.height / 2,
				);
			await selectBlock();
			await expect(page.locator(".fo-blk-code.selected")).toHaveCount(1);
			await expect(field(page)).not.toBeFocused();
			const bar = page.getByRole("toolbar", { name: "键盘工具栏" });
			await bar.getByRole("button", { name: "下移" }).tap();
			expect(await markdown(page)).toMatch(/^before\n\nafter\n\n```go/);
			await bar.getByRole("button", { name: "删除" }).tap();
			await expect(block(page)).toHaveCount(0);
			await context.close();
		});

		test("a phone's source mode: the letters are as large as the field over them", async ({
			browser,
		}) => {
			const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];
			const context = await browser.newContext(phone as BrowserContextOptions);
			const page = await context.newPage();
			await open(page, { glass });
			await setMode(page, "source");
			const source = page.locator(".fo-md-source");
			await source.waitFor();
			const sizes = await source.evaluate((el) =>
				[el.querySelector("textarea"), el.querySelector(".fo-ln")].map(
					(part) => getComputedStyle(part as Element).fontSize,
				),
			);
			expect(sizes).toEqual(["16px", "16px"]);
			await context.close();
		});

		test("the preview shows code as the editor does", async ({ page }) => {
			await open(page, {
				glass,
				value: DOC.replace("```ts", "```ts showLineNumbers {1,3} del={5}"),
			});
			const look = (selector: string, line: string) =>
				page.locator(selector).evaluate((el, line) => {
					const style = getComputedStyle(el);
					const rows = Array.from(el.querySelectorAll<HTMLElement>(line));
					const at = (row: HTMLElement) => {
						const range = document.createRange();
						range.selectNodeContents(row);
						const { left, top } = range.getBoundingClientRect();
						const box = el.getBoundingClientRect();
						return [Math.round(left - box.left), Math.round(top - box.top)];
					};
					return {
						height: Math.round(el.getBoundingClientRect().height),
						background: style.backgroundColor,
						radius: style.borderRadius,
						text: [at(rows[0]), at(rows[4])],
						lines: rows.map((row) => getComputedStyle(row).backgroundColor),
						colors: Array.from(
							el.querySelectorAll('[class^="fo-tk-"]'),
							(token) =>
								`${token.textContent} ${getComputedStyle(token).color}`,
						),
					};
				}, line);
			const editor = await look(".fo-code-block", ".fo-ln");
			await setMode(page, "preview");
			await page.locator(".fo-preview pre").waitFor();
			expect(await look(".fo-preview pre", ".fo-code-line")).toEqual(editor);
		});
	});
}

test("GitHub's colors, on every line of a comment, light and dark", async ({
	page,
}) => {
	await open(page, { options: '{ theme: "light" }' });
	await expect(block(page)).toHaveCSS("background-color", "rgb(246, 248, 250)");
	const comments = page.locator(".fo-tk-comment");
	await expect(comments).toHaveText(["/* one", "   two */"]);
	await expect(comments.last()).toHaveCSS("color", "rgb(89, 99, 110)");
	await expect(page.locator(".fo-tk-keyword").first()).toHaveCSS(
		"color",
		"rgb(207, 34, 46)",
	);
	await page.evaluate(() =>
		(
			window as unknown as { a: { update(o: object): void } }
		).a.update({ theme: "dark" }),
	);
	await expect(page.locator(".fo-tk-keyword").first()).toHaveCSS(
		"color",
		"rgb(255, 123, 114)",
	);
	await expect(block(page)).toHaveCSS("background-color", "rgb(21, 27, 35)");
});

test("typing: brackets open up, an input method's Enter stays one", async ({
	page,
}) => {
	await open(page, { value: "```js\n  f({})\n```\n" });
	await field(page).evaluate((el: HTMLTextAreaElement) => {
		el.focus();
		el.setSelectionRange(5, 5);
	});
	await page.keyboard.press("Enter");
	await expect(field(page)).toHaveValue("  f({\n    \n  })");
	await page.keyboard.type("a");
	await expect(field(page)).toHaveValue("  f({\n    a\n  })");
	await field(page).evaluate((el) =>
		el.dispatchEvent(
			new KeyboardEvent("keydown", {
				key: "Enter",
				keyCode: 229,
				bubbles: true,
				cancelable: true,
			}),
		),
	);
	await expect(field(page)).toHaveValue("  f({\n    a\n  })");
});

test("the host's defaults, and a reader who changes the view only", async ({
	page,
}) => {
	await open(page, {
		value: `${DOC}\n\`\`\`js showLineNumbers=false\nx\n\`\`\`\n`,
		options: "{ readOnly: true, codeBlock: { lineNumbers: true, wrap: true } }",
	});
	const blocks = page.locator(".fo-code-block");
	await expect(blocks.nth(0)).toHaveAttribute("data-line-numbers", "true");
	await expect(blocks.nth(0)).toHaveAttribute("data-wrap", "true");
	await expect(blocks.nth(1)).not.toHaveAttribute("data-line-numbers");
	await expect(page.locator("button.fo-code-lang")).toHaveCount(0);
	const before = await markdown(page);
	await tool(page, "自动换行").first().click();
	await expect(blocks.nth(0)).not.toHaveAttribute("data-wrap");
	expect(await markdown(page)).toBe(before);

	await setMode(page, "preview");
	const pre = page.locator(".fo-preview pre");
	await expect(pre.nth(0)).toHaveAttribute("data-line-numbers", "true");
	await expect(pre.nth(1)).not.toHaveAttribute("data-line-numbers");
	await expect(pre.nth(1)).toHaveAttribute("data-wrap", "true");
});

test("an exported page has the colors, and all of the code", async ({ page }) => {
	await open(page, {
		value: DOC.replace("```ts", "```ts collapsed {2} showLineNumbers"),
	});
	const download = page.waitForEvent("download");
	await page.evaluate(() =>
		(
			window as unknown as { a: { download(as: string): void } }
		).a.download("html"),
	);
	const html = readFileSync(await (await download).path(), "utf8");
	await page.setContent(html);
	await expect(page.locator("pre code")).toBeVisible();
	await expect(page.locator(".fo-code-line").nth(1)).toHaveCSS(
		"background-color",
		"rgb(255, 248, 197)",
	);
	await expect(page.locator(".fo-code-line").nth(0)).toHaveCSS(
		"background-color",
		"rgba(0, 0, 0, 0)",
	);
	await expect(page.locator(".fo-tk-keyword").first()).toHaveCSS(
		"color",
		"rgb(207, 34, 46)",
	);
});

test("the renderer: names, numbers, wrapping and copying", async ({ page }) => {
	const value = DOC.replace("```ts", "```ts showLineNumbers");
	await open(page, { value, render: true });
	const pre = page.locator("pre");
	await expect(pre).toHaveAttribute("data-language-name", "TypeScript");
	await expect(page.locator(".fo-code-line")).toHaveCount(5);
	await expect(page.locator(".fo-tk-keyword").first()).toHaveText("const");
	const code = `/* one\n   two */\n${LONG}\n\nlast();`;
	expect(await pre.locator("code").evaluate((el) => el.textContent)).toBe(code);

	const room = () =>
		pre
			.locator("code")
			.evaluate((el) => el.scrollWidth - el.clientWidth);
	expect(await room()).toBeGreaterThan(300);
	await tool(page, "自动换行").click();
	expect(await room()).toBe(0);

	const copied = page.evaluate(
		() =>
			new Promise<string>((resolve) => {
				Object.defineProperty(navigator, "clipboard", {
					value: { writeText: async (text: string) => resolve(text) },
				});
			}),
	);
	await tool(page, "复制代码").click();
	expect(await copied).toBe(code);

	const update = (options: object) =>
		page.evaluate(
			(o) =>
				(window as unknown as { a: { update(o: object): void } }).a.update(o),
			options,
		);
	// Folding is the reader's; without a button for it nothing is folded.
	await update({ markdown: value.replace("Numbers", "Numbers collapsed {2}") });
	await expect(pre.locator("code")).toBeHidden();
	await tool(page, "展开 5 行").click();
	await expect(pre.locator("code")).toBeVisible();
	await expect(page.locator(".fo-code-line").nth(1)).toHaveCSS(
		"background-color",
		"rgb(255, 248, 197)",
	);
	await update({ codeBlock: { tools: false, wrap: true } });
	await expect(pre.locator("code")).toBeVisible();
	await expect(page.locator(".fo-code-tools")).toHaveCount(0);
	await expect(pre).toHaveAttribute("data-wrap", "true");
	await update({ highlight: false });
	await expect(page.locator('[class^="fo-tk-"]')).toHaveCount(0);
	await expect(page.locator(".fo-code-line")).toHaveCount(5);
});
