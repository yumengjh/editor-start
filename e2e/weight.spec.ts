import { existsSync, readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";

/*
 * How heavy text is: a tool for the words that are selected or the heading
 * with the caret, and a setting for all headings. From the package builds, in
 * both looks.
 */

const packages = new URL("../packages/", import.meta.url);
test.skip(
	!existsSync(new URL("folio/dist/folio.standalone.js", packages)) ||
		!existsSync(new URL("float-glass/dist/index.js", packages)),
	"build packages/folio and packages/float-glass first",
);

interface Editor {
	getMarkdown(): string;
	setMode(mode: string): void;
	setSettings(settings: object): void;
}
const call = <T>(page: Page, run: (editor: Editor) => T) =>
	page.evaluate(
		`(${run.toString()})(window.a)`,
	) as Promise<T>;

async function open(page: Page, glass: boolean) {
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
		return route.fulfill({
			contentType: "text/html",
			body: `<!doctype html><html lang="zh"${glass ? ' data-skin="float-glass"' : ""}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/folio/dist/style.css">${css}</head><body style="margin:0"><div id="a" style="height:100vh"></div><script type="module">import { createEditor } from "/folio/dist/folio.standalone.js";
${glass ? 'import { floatGlass as skin } from "/float-glass/dist/index.js";' : "const skin = undefined;"}
window.a = createEditor("#a", { locale: "zh", versions: false, defaultValue: "# 大标题\\n\\n一段文字\\n\\n## 小标题\\n", skin });</script></body></html>`,
		});
	});
	await page.goto("http://folio.test/");
	await page.locator("[data-rich]").first().waitFor();
}

/** In the text, not in the outline or the header. */
const heading = (page: Page, text: string) =>
	page.getByRole("heading", { name: text, exact: true });
const weightOf = (page: Page, text: string) =>
	heading(page, text).evaluate(
		(el) => getComputedStyle(el.querySelector("span") ?? el).fontWeight,
	);
async function pick(page: Page, name: string) {
	await page.getByRole("button", { name: /^字重/ }).click();
	await page
		.locator(".fo-menu:not([data-leaving])")
		.getByRole("menuitem", { name, exact: true })
		.click();
}

for (const glass of [false, true]) {
	test.describe(glass ? "float glass" : "the editor's own look", () => {
		test("the heading with the caret is light, and then as usual", async ({
			page,
		}) => {
			await open(page, glass);
			await heading(page, "大标题").click();
			const button = page.getByRole("button", { name: /^字重/ });
			await expect(button).toHaveAttribute("title", "字重  粗");
			await pick(page, "细");
			await expect(button).toHaveAttribute("title", "字重  细");
			expect(await weightOf(page, "大标题")).toBe("300");
			expect(await weightOf(page, "小标题")).toBe("700");
			expect(await call(page, (editor) => editor.getMarkdown())).toContain(
				'# <span style="font-weight: 300">大标题</span>',
			);
			// The caret stays, and what one types goes on like that.
			await page.keyboard.press("End");
			await page.keyboard.type("x");
			expect(await weightOf(page, "大标题x")).toBe("300");
			await pick(page, "默认字重");
			expect(await call(page, (editor) => editor.getMarkdown())).toContain(
				"# 大标题x\n",
			);
		});

		test("selected words; bold takes its place, and the other way round", async ({
			page,
		}) => {
			await open(page, glass);
			await page.getByText("一段文字").dblclick();
			await page.keyboard.press("ControlOrMeta+a");
			await pick(page, "中等");
			const now = () => call(page, (editor) => editor.getMarkdown());
			expect(await now()).toContain("font-weight: 500");
			await page.keyboard.press("ControlOrMeta+b");
			expect(await now()).toContain("**一段文字**");
			expect(await now()).not.toContain("font-weight");
			await pick(page, "细");
			expect(await now()).toContain(
				'<span style="font-weight: 300">一段文字</span>',
			);
			expect(await now()).not.toContain("**");
		});

		test("the setting is for all headings that say nothing, also in the preview", async ({
			page,
		}) => {
			await open(page, glass);
			await heading(page, "大标题").click();
			await pick(page, "中等");
			await call(page, (editor) =>
				editor.setSettings({ headingWeight: 400, font: "pingfang" }),
			);
			expect(await weightOf(page, "大标题")).toBe("500");
			expect(await weightOf(page, "小标题")).toBe("400");
			const family = () =>
				heading(page, "小标题").evaluate((el) => {
						const { fontFamily, letterSpacing } = getComputedStyle(el);
						return [fontFamily.split(",")[0], letterSpacing];
					});
			expect(await family()).toEqual(['"PingFang SC"', "normal"]);
			await call(page, (editor) => editor.setMode("preview"));
			await page.locator(".fo-preview h2").waitFor();
			expect(await weightOf(page, "大标题")).toBe("500");
			expect(await weightOf(page, "小标题")).toBe("400");
			expect(await family()).toEqual(['"PingFang SC"', "normal"]);
		});
	});
}
