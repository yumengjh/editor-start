import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";

/* Android's emoji instead of the device's: drawn, and only what is in use downloaded. */

const dist = new URL("../packages/folio/dist/", import.meta.url);
const fonts = new URL("../packages/emoji/", import.meta.url);

async function open(page: Page, options: string, reader = false) {
	const files: string[] = [];
	await page.route("http://folio.test/**", (route) => {
		const name = new URL(route.request().url()).pathname.slice(1);
		if (name.startsWith("emoji/")) {
			if (name.endsWith(".woff2")) files.push(name);
			return route.fulfill({
				contentType: name.endsWith(".css") ? "text/css" : "font/woff2",
				body: readFileSync(new URL(name.slice(6), fonts)),
			});
		}
		if (name)
			return route.fulfill({
				contentType: name.endsWith(".css") ? "text/css" : "text/javascript",
				body: readFileSync(new URL(name, dist)),
			});
		return route.fulfill({
			contentType: "text/html",
			body: `<!doctype html><html lang="zh"><head><meta charset="utf-8"><link rel="stylesheet" href="/emoji/style.css"><link rel="stylesheet" href="/style.css"></head><body style="margin:0"><div id="a" style="height:100vh"></div><script type="module">
${
	reader
		? `import { renderDocument } from "/render.js";
window.a = renderDocument(document.querySelector("#a"), ${options});`
		: `import { createEditor } from "/folio.standalone.js";
window.a = createEditor("#a", { locale: "zh", versions: false, ...(${options}) });`
}
</script></body></html>`,
		});
	});
	await page.goto("http://folio.test/");
	await page.getByText("买菜").first().waitFor();
	await page.evaluate(() => document.fonts.ready);
	return files;
}

const font = (page: Page, selector: string) =>
	page
		.locator(selector)
		.first()
		.evaluate((e) => getComputedStyle(e).fontFamily);

test("the device's emoji by default: no other font, nothing downloaded", async ({ page }) => {
	const files = await open(page, '{ defaultValue: "买菜🛒❤️" }');
	expect(await font(page, ".fo-blocks [data-rich]")).toMatch(/^-apple-system/);
	expect(files).toEqual([]);
});

test("a text without emoji downloads none, everyday ones a single file", async ({ page }) => {
	expect(await open(page, "{ defaultValue: '买菜 123 #1', emojiFont: 'Folio Emoji' }")).toEqual([]);
	for (const text of ["🛒", "❤️☀️✈️", "👍🏻👋", "🇨🇳", "🏳️‍🌈"]) {
		const context = await page.context().browser()?.newContext();
		if (!context) throw new Error("no browser");
		const fresh = await context.newPage();
		const files = await open(fresh, `{ defaultValue: "买菜${text}", emojiFont: "Folio Emoji" }`);
		await expect.poll(() => files.length, text).toBe(1);
		await fresh.waitForTimeout(300);
		expect(files, text).toHaveLength(1);
		await context.close();
	}
});

test("text, headings, code, menus and the emoji panel all use it", async ({ page }) => {
	const files = await open(
		page,
		'{ defaultValue: "# 标题🐟\\n\\n## 小标题🐟\\n\\n买菜🛒 `a🐟`\\n\\n```\\n🐟\\n```\\n", emojiFont: "Folio Emoji" }',
	);
	for (const part of [".fo-doc-title", ".fo-blocks [data-rich]", ".fo-blocks code", ".folio-layer"])
		expect(await font(page, part), part).toMatch(/^"?Folio Emoji/);
	await page.locator(".fo-blocks [data-rich]").last().click();
	await page.getByRole("button", { name: "表情", exact: true }).click();
	const panel = page.locator(".fo-emoji-panel");
	await expect(panel).toBeVisible();
	expect(await font(page, ".fo-emoji")).toMatch(/^"?Folio Emoji/);
	// A group further down keeps the device's emoji, and its files wait, until it is scrolled to.
	const people = panel.locator("section").nth(1);
	const cell = people.locator(".fo-emoji").first();
	const family = () => cell.evaluate((e) => getComputedStyle(e).fontFamily);
	expect(await family()).not.toContain("Folio Emoji");
	const size = await cell.boundingBox();
	await page.waitForTimeout(500);
	const before = files.length;
	expect(before).toBeLessThan(9);
	await panel.locator(".fo-emoji-tab").nth(1).click();
	await expect(people.locator("h3")).toBeInViewport();
	await expect.poll(family).toContain("Folio Emoji");
	await expect.poll(() => files.length).toBeGreaterThan(before);
	const after = await cell.boundingBox();
	expect([after?.width, after?.height]).toEqual([size?.width, size?.height]);
	// Found by searching: at once.
	await panel.locator("input").fill("程序员");
	expect(await font(page, ".fo-emoji-list > .fo-emoji-grid .fo-emoji")).toMatch(/^"?Folio Emoji/);
});

test("it can be set and taken away while the editor is open, in the renderer too", async ({ page }) => {
	await open(page, '{ markdown: "买菜🛒", emojiFont: "Folio Emoji" }', true);
	const root = page.locator(".folio-view");
	expect(await font(page, ".fo-preview")).toMatch(/^"?Folio Emoji/);
	await page.evaluate(() =>
		(window as unknown as { a: { update(o: object): void } }).a.update({ emojiFont: undefined }),
	);
	await expect(root).not.toHaveAttribute("data-emoji-font");
	expect(await font(page, ".fo-preview")).toMatch(/^-apple-system/);
});
