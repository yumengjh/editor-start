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
const tool = (page: Page, name: string) =>
	page.getByRole("button", { name, exact: true });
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
							document.querySelectorAll("input:not([hidden]), textarea"),
							(el) => Number.parseFloat(getComputedStyle(el).fontSize),
						),
					),
				);
			expect(await smallest()).toBeGreaterThanOrEqual(16);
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
			const head = await page.locator(".fo-code-head").boundingBox();
			if (!head) throw new Error("no head");
			const selectBlock = () =>
				page.touchscreen.tap(
					head.x + head.width / 2 - 20,
					head.y + head.height / 2,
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
				value: DOC.replace("```ts", "```ts showLineNumbers"),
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
	await update({ codeBlock: { tools: false, wrap: true } });
	await expect(page.locator(".fo-code-tools")).toHaveCount(0);
	await expect(pre).toHaveAttribute("data-wrap", "true");
	await update({ highlight: false });
	await expect(page.locator('[class^="fo-tk-"]')).toHaveCount(0);
	await expect(page.locator(".fo-code-line")).toHaveCount(5);
});
