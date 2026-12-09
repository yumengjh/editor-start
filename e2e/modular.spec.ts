import { existsSync, readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import type { ModularEditor } from "../packages/folio/src/modular";

const dist = new URL("../packages/folio/dist/", import.meta.url);
type FixtureWindow = Window & { editor: ModularEditor; answered: unknown };

async function openFixture(page: Page, script: string, styles: string[] = []) {
	test.skip(!existsSync(new URL("modular.js", dist)), "Build the Folio package first.");
	const js: string[] = [];
	page.on("request", (request) => {
		const path = new URL(request.url()).pathname;
		if (path.endsWith(".js")) js.push(path);
	});
	await page.route("http://modular-folio.test/**", (route) => {
		const path = new URL(route.request().url()).pathname.slice(1);
		if (!path) {
			return route.fulfill({
				contentType: "text/html",
				body: `<!doctype html><html><head><link rel="stylesheet" href="/modular.css">${styles.map((x) => `<link rel="stylesheet" href="/${x}">`).join("")}</head><body><div id="editor"></div><div id="outside" contenteditable="true">Do not edit</div><script type="module">${script}</script></body></html>`,
			});
		}
		return route.fulfill({
			contentType: path.endsWith(".css") ? "text/css" : "text/javascript",
			body: readFileSync(new URL(path, dist)),
		});
	});
	await page.goto("http://modular-folio.test/");
	await expect(page.getByRole("textbox", { name: "Comment" })).toBeVisible();
	await page.evaluate(async () => { await (window as unknown as FixtureWindow).editor.ready; });
	return js;
}

test("plain DOM entry downloads no adapters, feature code or full editor", async ({ page }) => {
	const js = await openFixture(page, `import { createModularEditor } from "/modular.js";
		window.editor = createModularEditor("#editor",{label:"Comment",placeholder:"Write a comment"});`);
	expect(js).toHaveLength(2);
	expect(js.every((x) => /\/(modular\.js|html-[^/]+\.js)$/.test(x))).toBe(true);
	await expect(page.locator(".fo-m-toolbar,.fo-m-footer,.folio")).toHaveCount(0);
	const box = page.getByRole("textbox", { name: "Comment" });
	await box.fill("Hello 世界");
	await box.press("End");
	await box.press("Enter");
	await page.keyboard.insertText("Second line");
	expect(await page.evaluate(() => (window as unknown as FixtureWindow).editor.getText())).toBe("Hello 世界\nSecond line");
	await page.evaluate(() => (window as unknown as FixtureWindow).editor.destroy());
	await expect(box).toHaveCount(0);
});

test("UI loads at mount, marks at first use, other chunks never load", async ({ page }) => {
	const js = await openFixture(page, `import { createModularEditor } from "/modular.js";
		import { formatting } from "/features/formatting.js";
		import { toolbar } from "/features/toolbar.js";
		window.editor = createModularEditor("#editor",{label:"Comment",text:"Folio",
			extensions:[formatting(["bold"]),toolbar([{command:"bold",label:"Bold"}])]});`, ["toolbar.css"]);
	await expect(page.getByRole("button", { name: "Bold" })).toBeVisible();
	expect(js.some((x) => /\/toolbar-.*\.js/.test(x))).toBe(true);
	expect(js.some((x) => /\/marks-/.test(x))).toBe(false);
	await page.getByRole("textbox", { name: "Comment" }).press("ControlOrMeta+a");
	await page.getByRole("button", { name: "Bold" }).click();
	await expect(page.locator("strong, b")).toHaveText("Folio");
	expect(js.filter((x) => /\/marks-/.test(x))).toHaveLength(1);
	expect(js.some((x) => /FolioEditor|inlineDiff|\/(vue|modular-react|lists|counter|links|snapshots)[.-]/.test(x))).toBe(false);
	await expect(page.locator("#outside")).toHaveText("Do not edit");
});

test("snapshots work without UI and only comparing fetches the diff engine", async ({page}) => {
	const js = await openFixture(page, `import { createModularEditor } from "/modular.js";
		import { snapshots } from "/features/snapshots.js";
		window.editor = createModularEditor("#editor",{label:"Comment",text:"hello",extensions:[snapshots()]});`);
	await page.evaluate(() => (window as unknown as FixtureWindow).editor.run("saveSnapshot", "a"));
	expect(js.some((x) => /\/snapshots-/.test(x))).toBe(true);
	expect(js.some((x) => /\/inlineDiff-/.test(x))).toBe(false);
	await page.getByRole("textbox", { name: "Comment" }).fill("hello world");
	const diff = await page.evaluate(() => (window as unknown as FixtureWindow).editor.run("compareSnapshot","a"));
	expect(diff).toEqual([{kind:"equal",text:"hello"},{kind:"insert",text:" world"}]);
	expect(js.some((x) => /\/inlineDiff-/.test(x))).toBe(true);
	await page.evaluate(() => (window as unknown as FixtureWindow).editor.run("restoreSnapshot", "a"));
	await expect(page.getByRole("textbox", {name:"Comment"})).toHaveText("hello");
});

test("HTML is normalized, pasted markup is plain text, and stock features can be combined", async ({page}) => {
	await openFixture(page, `import { createModularEditor } from "/modular.js";
		import { links } from "/features/links.js";
		import { lists } from "/features/lists.js";
		import { markdown } from "/features/markdown.js";
		window.editor = createModularEditor("#editor",{label:"Comment",extensions:[links(),lists(),markdown()]});`);
	const data = await page.evaluate(() => {
		const ed = (window as unknown as FixtureWindow).editor;
		ed.setHTML('<b data-external="x">Folio</b><script>discard</script><a href="invalid">Link</a>');
		return ed.getHTML();
	});
	expect(data).toBe("<strong>Folio</strong>Link");
	const box = page.getByRole("textbox", {name:"Comment"});
	await box.press("ControlOrMeta+a");
	expect(await page.evaluate(() => (window as unknown as FixtureWindow).editor.run("link", "https://example.com/"))).toBe(true);
	expect(await page.evaluate(() => (window as unknown as FixtureWindow).editor.run("exportMarkdown"))).toContain("https://example.com/");
	const changed = await page.evaluate(() => (window as unknown as FixtureWindow).editor.run("link", "data:text/plain,no"));
	expect(changed).toBe(false);
	await box.press("ControlOrMeta+a");
	await box.evaluate((surface) => {
		const clipboard = new DataTransfer();
		clipboard.setData("text/plain", "Plain");
		clipboard.setData("text/html", "<em>Plain</em>");
		surface.dispatchEvent(new ClipboardEvent("paste", { clipboardData: clipboard, bubbles: true, cancelable: true }));
	});
	await expect(box).toHaveText("Plain");
	await expect(box.locator("em")).toHaveCount(0);
	await page.evaluate(() => (window as unknown as FixtureWindow).editor.run("bulletList"));
	await expect(box.locator("ul li")).toHaveText("Plain");
});
