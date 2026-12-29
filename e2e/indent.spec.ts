import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";

/* An indented paragraph: its first line moves in, or all of it. */

const dists: Record<string, URL> = {
	"": new URL("../packages/folio/dist/", import.meta.url),
	document: new URL("../packages/document/dist/", import.meta.url),
};
const LONG = "一段够长的话，要在页面上占好几行，才看得出缩进的是第一行还是整段。".repeat(5);
const TEXT = `${LONG} <!-- indent: 1 -->

${LONG}

- 列表
	- 里面一层

中间 <!-- indent: 1; align: center -->`;

async function open(page: Page, options = "{}", value = TEXT) {
	await page.route("http://folio.test/**", (route) => {
		const [, dir, file] =
			new URL(route.request().url()).pathname.match(
				/^\/(?:(document)\/)?(.*)$/,
			) ?? [];
		if (!file)
			return route.fulfill({
				contentType: "text/html",
				body: `<!doctype html><html lang="zh"><head><meta charset="utf-8"><link rel="stylesheet" href="/style.css"></head><body style="margin:0"><div id="a" style="height:100vh"></div><script type="module">
import { createEditor } from "/folio.standalone.js";
window.a = createEditor("#a", { locale: "zh", versions: false, defaultValue: ${JSON.stringify(value)}, ...(${options}) });
</script></body></html>`,
			});
		return route.fulfill({
			contentType: file.endsWith(".css") ? "text/css" : "text/javascript",
			body: readFileSync(new URL(file, dists[dir ?? ""])),
		});
	});
	await page.goto("http://folio.test/");
	await page.locator(".folio").waitFor();
}

/** Where the first and the second line begin, beside those of a plain one. */
const lines = (page: Page, from: string, at: number) =>
	page.locator(from).nth(at).evaluate((el, other) => {
		const starts = (each: Element) => {
			const range = document.createRange();
			range.selectNodeContents(each);
			return [...range.getClientRects()].map(({ left }) => left);
		};
		const [plain] = starts(document.querySelectorAll(other)[1]);
		const [first, second] = starts(el);
		return [Math.round(first - plain), Math.round(second - plain)];
	}, from);
const RICH = ".fo-blocks [data-rich]";

test("only the first line moves in, two letters for each level", async ({
	page,
}) => {
	await open(page);
	expect(await lines(page, RICH, 0)).toEqual([32, 0]);
	const handle = page.locator(".fo-blk-gutter");
	await page.locator(RICH).first().hover();
	const at = await handle.first().boundingBox();
	await page.locator(RICH).nth(1).hover();
	expect(at?.x).toBe((await handle.nth(1).boundingBox())?.x);

	await page.locator(RICH).first().click();
	await page.keyboard.press("Tab");
	expect(await lines(page, RICH, 0)).toEqual([64, 0]);
	await page.keyboard.press("Shift+Tab");
	await page.keyboard.press("Shift+Tab");
	expect(await lines(page, RICH, 0)).toEqual([0, 0]);
	await page.keyboard.press("Tab");

	// The preview, and what goes out, are the same.
	await page.evaluate("a.setMode('preview')");
	expect(await lines(page, ".fo-preview p", 0)).toEqual([32, 0]);
	expect(await page.evaluate("a.getHTML()")).toContain("text-indent: 2em");
	await page.evaluate("a.setSettings({ paragraphIndent: 'all' })");
	expect(await lines(page, ".fo-preview p", 0)).toEqual([32, 32]);
});

test("all of it where one wants that", async ({ page }) => {
	await open(page, "{ settings: { paragraphIndent: 'all' } }");
	const [first, second] = await lines(page, RICH, 0);
	expect(first).toBeGreaterThan(20);
	expect(second).toBe(first);
	expect(await page.evaluate("a.getHTML()")).toContain("margin-left: 2em");
});
