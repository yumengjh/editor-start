import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";

/* Android's emoji instead of the device's: drawn, and only what is in use downloaded. */

const dist = new URL("../packages/folio/dist/", import.meta.url);
const fonts = new URL("../packages/emoji/", import.meta.url);

async function open(
	page: Page,
	options: string,
	reader = false,
	/** The font comes when this is over. */
	held?: Promise<void>,
) {
	const files: string[] = [];
	await page.route("http://folio.test/**", async (route) => {
		const name = new URL(route.request().url()).pathname.slice(1);
		if (name.startsWith("emoji/")) {
			if (name.endsWith(".woff2")) {
				files.push(name);
				await held;
			}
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
	await page.goto("http://folio.test/", {
		waitUntil: held ? "commit" : "load",
	});
	await page.getByText("买菜").first().waitFor();
	if (!held) await page.evaluate(() => document.fonts.ready);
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

test("the panel is ready before it opens, and who only looks downloads nothing", async ({ page }) => {
	const code: string[] = [];
	page.on("request", (request) => {
		if (/\.js$/.test(request.url())) code.push(request.url());
	});
	const files = await open(page, '{ defaultValue: "买菜", emojiFont: "Folio Emoji", stickers: { packs: [] } }');
	await page.waitForTimeout(1500);
	expect(files).toEqual([]);
	const only = code.length;
	// The first touch: somebody is going to write.
	await page.locator(".fo-blocks [data-rich]").last().click();
	await expect.poll(() => files.length).toBeGreaterThan(0);
	await page.waitForTimeout(700);
	const before = [files.length, code.length];
	expect(code.length).toBeGreaterThanOrEqual(only);
	await expect(page.locator(".fo-emoji-ahead")).toHaveCount(0);
	await page.getByRole("button", { name: "表情", exact: true }).click();
	const panel = page.locator(".fo-emoji-panel");
	await expect(panel.locator(".fo-emoji").first()).toBeVisible();
	await page.waitForTimeout(300);
	expect([files.length, code.length]).toEqual(before);
	// Only the first of them at once: the rest comes by itself.
	await expect.poll(() => panel.locator(".fo-emoji").count()).toBeGreaterThan(400);
	await expect(panel.locator("section")).toHaveCount(await panel.locator(".fo-emoji-tab").count());
});

test("the end of the panel is there at once for who goes to it at once", async ({ page }) => {
	await open(page, '{ defaultValue: "买菜" }');
	await page.locator(".fo-blocks [data-rich]").last().click();
	await page.getByRole("button", { name: "表情", exact: true }).click();
	const panel = page.locator(".fo-emoji-panel");
	await panel.locator(".fo-emoji-tab").last().click();
	await expect(panel.locator("section h3").last()).toBeInViewport();
});

test("emoji or stickers are chosen with the same control as anything else", async ({ page }) => {
	await open(page, '{ defaultValue: "买菜", stickers: { packs: [{ id: "fish", label: "小鱼", stickers: [] }] } }');
	const look = (selector: string) =>
		page.locator(selector).first().evaluate((row) => {
			const of = (e: Element) => {
				const { backgroundColor, borderRadius, boxShadow, color, fontSize } = getComputedStyle(e);
				return { backgroundColor, borderRadius, boxShadow, color, fontSize };
			};
			// The frame has no text of its own.
			const { fontSize: _, color: __, ...frame } = of(row);
			return [frame, ...[".on", "button:not(.on)"].map((name) => of(row.querySelector(name) as Element))];
		});
	await page.getByRole("button", { name: "显示设置" }).click();
	await page.waitForTimeout(500);
	const other = await look(".fo-settings .fo-choice");
	await page.keyboard.press("Escape");
	await page.locator(".fo-blocks [data-rich]").last().click();
	await page.getByRole("button", { name: "表情", exact: true }).click();
	await page.waitForTimeout(500);
	expect(await look(".fo-emoji-parts")).toEqual(other);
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

test("the reader chooses the emoji and the spacing in the display settings", async ({ page }) => {
	await open(page, '{ defaultValue: "买菜🛒", emojiFont: "Folio Emoji", storageKey: "choice" }');
	const text = ".fo-blocks [data-rich]";
	const settings = page.locator(".fo-settings");
	const show = () => page.getByRole("button", { name: "显示设置" }).click();
	await show();
	await expect(settings.getByRole("group", { name: "表情样式" }).getByRole("button", { name: "安卓" })).toHaveAttribute("aria-pressed", "true");
	await settings.getByRole("group", { name: "表情样式" }).getByRole("button", { name: "系统" }).click();
	expect(await font(page, text)).toMatch(/^-apple-system/);
	expect(await font(page, ".folio-layer")).toMatch(/^-apple-system/);
	await settings.getByText("中英文间距").click();
	await expect(page.locator(".folio")).toHaveAttribute("data-autospace", "off");
	await expect(page.locator(".folio-layer")).toHaveAttribute("data-autospace", "off");

	// Kept for the next visit.
	await page.waitForTimeout(400);
	await page.reload();
	await page.getByText("买菜").first().waitFor();
	expect(await font(page, text)).toMatch(/^-apple-system/);
	await show();
	await settings.getByRole("group", { name: "表情样式" }).getByRole("button", { name: "安卓" }).click();
	expect(await font(page, text)).toMatch(/^"?Folio Emoji/);
});

test("no choice where the host offers none, and another font under its own name", async ({ page }) => {
	await open(page, '{ defaultValue: "买菜", typography: false }');
	await page.getByRole("button", { name: "显示设置" }).click();
	const settings = page.locator(".fo-settings");
	await expect(settings.getByText("页面宽度")).toBeVisible();
	await expect(settings.getByText("表情样式")).toHaveCount(0);
	await expect(settings.getByText("中英文间距")).toHaveCount(0);
	await open(page, "{ defaultValue: '买菜', emojiFont: '\"My Emoji\", serif' }");
	await page.getByRole("button", { name: "显示设置" }).click();
	await expect(settings.getByRole("button", { name: "My Emoji" })).toBeVisible();
});

test("the demo site uses them, and has stickers", async ({ page }) => {
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	await page.goto("/");
	const text = page.locator(".fo-blocks [data-rich]");
	await text.first().waitFor();
	expect(await font(page, ".fo-blocks [data-rich]")).toMatch(/^"?Folio Emoji/);
	await expect
		.poll(() => page.evaluate(() => [...document.fonts].some((f) => f.family.includes("Folio Emoji") && f.status === "loaded")))
		.toBe(true);
	await text.nth(1).click();
	await page.getByRole("button", { name: "表情", exact: true }).click();
	await page.getByRole("button", { name: "贴纸", exact: true }).click();
	await page.getByRole("button", { name: "小鱼" }).click();
	const picture = page.locator(".fo-sticker img");
	await expect(picture).toBeVisible();
	expect(await picture.evaluate((e: HTMLImageElement) => e.naturalWidth)).toBe(240);
	expect(errors).toEqual([]);
});

test("a title does not jump when the font comes", async ({ page, browserName }) => {
	// Other devices draw other emoji of their own.
	test.skip(process.platform !== "darwin", "Apple's emoji are only there");
	let release = () => {};
	const held = new Promise<void>((done) => {
		release = done;
	});
	const width = (index: number) =>
		page
			.locator(".fo-blocks [data-rich]")
			.nth(index)
			.evaluate((element) => {
				const range = document.createRange();
				range.selectNodeContents(element);
				const { width, height } = range.getBoundingClientRect();
				return { width, height };
			});
	await open(
		page,
		'{ defaultValue: "# 买菜🎉 2026\\n\\n## 😀小标题 1\\n\\n### 小标题🐟 3\\n", emojiFont: "Folio Emoji" }',
		false,
		held,
	);
	const before = await Promise.all([0, 1, 2].map(width));
	const asked = await page.evaluate(() => document.fonts.status);
	expect(asked).toBe("loading");
	release();
	await page.evaluate(() => document.fonts.ready);
	await page.waitForTimeout(300);
	const after = await Promise.all([0, 1, 2].map(width));
	for (const [i, { width: was, height }] of before.entries()) {
		expect(Math.abs(after[i].width - was), `${browserName} ${i}`).toBeLessThan(1.2);
		expect(after[i].height).toBe(height);
	}
	// Figures are of the text's font, not of the emoji's.
	expect(after[0].width).toBeLessThan(260);
});
