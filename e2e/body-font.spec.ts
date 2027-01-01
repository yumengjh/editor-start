import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";

/* The font of the text: chosen in the display settings, or by the host for one document. */

const dist = new URL("../packages/folio/dist/", import.meta.url);
async function open(page: Page, options = "{}") {
	await page.route("http://folio.test/**", (route) => {
		const file = new URL(route.request().url()).pathname.slice(1);
		if (!file)
			return route.fulfill({
				contentType: "text/html",
				body: `<!doctype html><html lang="zh"><head><meta charset="utf-8"><link rel="stylesheet" href="/style.css"></head><body style="margin:0"><div id="a" style="height:100vh"></div><script type="module">
import { createEditor } from "/folio.standalone.js";
window.asked = [];
window.a = createEditor("#a", { locale: "zh", versions: false, defaultValue: "# 标题\\n\\n正文 \`code\`", loadFont: (id) => { window.asked.push(id); }, ...(${options}) });
</script></body></html>`,
			});
		return route.fulfill({
			contentType: file.endsWith(".css") ? "text/css" : "text/javascript",
			body: readFileSync(new URL(file, dist)),
		});
	});
	await page.goto("http://folio.test/");
	await page.locator(".folio").waitFor();
}
const family = (page: Page, selector: string) =>
	page
		.locator(selector)
		.first()
		.evaluate((el) => getComputedStyle(el).fontFamily);
const TEXT = ".fo-blk-paragraph .fo-rich";
const asked = (page: Page) => page.evaluate("window.asked");

test("is one of six, and asks for its files when it is used", async ({
	page,
}) => {
	await open(page);
	const usual = await family(page, TEXT);
	expect(await asked(page)).toEqual([]);
	await page.getByRole("button", { name: "显示设置" }).click();
	const fonts = page.getByRole("group", { name: "正文字体" });
	await expect(fonts.getByRole("button")).toHaveText([
		"系统",
		"苹方",
		"宋体",
		"仿宋",
		"楷体",
		"等宽",
	]);
	// On every device already, as the usual one.
	await fonts.getByRole("button", { name: "苹方" }).click();
	expect(await family(page, TEXT)).toMatch(/^"?PingFang SC/);
	expect(await asked(page)).toEqual([]);
	const kai = fonts.getByRole("button", { name: "楷体" });
	await kai.click();
	await expect(kai).toHaveAttribute("aria-pressed", "true");
	expect(await family(page, TEXT)).toContain("Yue Kai");
	expect(await family(page, ".fo-blk-heading .fo-rich")).toContain("Yue Kai");
	expect(await family(page, `${TEXT} code`)).not.toContain("Yue Kai");
	await fonts.getByRole("button", { name: "系统" }).click();
	expect(await family(page, TEXT)).toBe(usual);
	await kai.click();
	await expect.poll(() => asked(page)).toEqual(["kai"]);
	// Everything is inside of the panel.
	const panel = await page.locator(".fo-settings").boundingBox();
	const row = await fonts.boundingBox();
	if (!panel || !row) throw new Error("No panel");
	expect(row.x + row.width).toBeLessThanOrEqual(panel.x + panel.width);
	// The preview too.
	await page.evaluate("a.setMode('preview')");
	expect(await family(page, ".fo-preview p")).toContain("Yue Kai");
});

test("can be the host's own, beside the emoji's; one it does not know is the usual", async ({
	page,
}) => {
	await open(
		page,
		`{ fonts: ["sans", { id: "mine", label: "我的", family: "Mine, serif" }], settings: { font: "mine" }, emojiFont: "Folio Emoji" }`,
	);
	expect(await family(page, TEXT)).toMatch(/^"?Folio Emoji"?, Mine, serif/);
	expect(await asked(page)).toEqual(["mine"]);
	await page.evaluate("a.setSettings({ font: 'sans' })");
	const usual = await family(page, TEXT);
	await page.evaluate("a.setSettings({ font: 'gone' })");
	expect(await family(page, TEXT)).toBe(usual);
});
