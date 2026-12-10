import { existsSync, readFileSync } from "node:fs";
import { type CDPSession, expect, type Locator, type Page, test } from "@playwright/test";

// Uses the package build (packages/folio/dist); `pnpm test:e2e` builds it first.
const dist = new URL("../packages/folio/dist/", import.meta.url);

async function open(page: Page, head: string, script: string) {
	await page.route("http://folio.test/**", (route) => {
		const name = new URL(route.request().url()).pathname.slice(1);
		if (name === "") {
			return route.fulfill({
				contentType: "text/html",
				body: `<!doctype html><html><head><meta charset="utf-8">${head}</head><body><div id="a"></div><div id="b"></div><script type="module">${script}</script></body></html>`,
			});
		}
		return route.fulfill({
			contentType: name.endsWith(".css") ? "text/css" : "text/javascript",
			body: readFileSync(new URL(name, dist)),
		});
	});
	await page.goto("http://folio.test/");
}

/** The text the placeholder pseudo-element draws, or null when it draws nothing. */
function hint(target: Locator) {
	return target.evaluate((el) => {
		const content = getComputedStyle(el, "::before").content;
		return content === "none" || content === "normal" || content === '""' ? null : content.replace(/^"|"$/g, "");
	});
}

async function compose(cdp: CDPSession, text: string) {
	await cdp.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
}

test("the full editor's hint can be changed and turned off, and hides while composing", async ({ page }) => {
	test.skip(!existsSync(new URL("folio.standalone.js", dist)), "run `pnpm --dir packages/folio build` first");
	await open(
		page,
		'<link rel="stylesheet" href="/style.css">',
		`import { createEditor } from "/folio.standalone.js";
const base = { locale: "zh", layout: "compact", header: false, statusbar: false, versions: false };
window.a = createEditor("#a", { ...base, placeholder: "写下你的评论…" });
window.b = createEditor("#b", { locale: "zh", header: false, statusbar: false, versions: false, placeholder: false });
window.b.setBlocks([
  { id: "h", type: "heading", props: { level: 1 }, content: [] },
  { id: "p", type: "paragraph", props: {}, content: [] },
  { id: "l", type: "bulleted", props: {}, content: [] },
]);`,
	);
	const a = page.locator("#a .fo-rich").first();
	await expect(a).toHaveAttribute("data-empty", "");
	expect(await hint(a)).toBe("写下你的评论…");

	// Composing pinyin: the hint goes as soon as the letters appear.
	await a.click();
	const cdp = await page.context().newCDPSession(page);
	await compose(cdp, "ni");
	await expect(a).not.toHaveAttribute("data-empty", "");
	expect(await hint(a)).toBeNull();
	await compose(cdp, "nihao");
	expect(await hint(a)).toBeNull();
	await cdp.send("Input.insertText", { text: "你好" });
	await expect(a).toHaveText("你好");
	expect(await hint(a)).toBeNull();

	// Deleting everything brings it back; a cancelled composition too.
	await page.keyboard.press("Backspace");
	await page.keyboard.press("Backspace");
	await expect(a).toHaveAttribute("data-empty", "");
	expect(await hint(a)).toBe("写下你的评论…");
	await compose(cdp, "a");
	expect(await hint(a)).toBeNull();
	await compose(cdp, "");
	await expect(a).toHaveAttribute("data-empty", "");
	expect(await hint(a)).toBe("写下你的评论…");

	// Changed at run time.
	await page.evaluate(() => (window as any).a.update({ placeholder: "说点什么" }));
	expect(await hint(a)).toBe("说点什么");

	// `false`: no hint in any block, headings and lists included.
	const empties = page.locator("#b .fo-rich");
	await expect(empties).toHaveCount(3);
	for (const el of await empties.all()) {
		await el.click();
		expect(await hint(el)).toBeNull();
	}
});

test("the modular editor's hint can be turned off and hides while composing", async ({ page }) => {
	test.skip(!existsSync(new URL("modular.js", dist)), "Build the Folio package first.");
	await open(
		page,
		'<link rel="stylesheet" href="/modular.css">',
		`import { createModularEditor } from "/modular.js";
window.a = createModularEditor("#a", { label: "A", placeholder: "写下你的评论…" });
window.b = createModularEditor("#b", { label: "B", placeholder: false });`,
	);
	const a = page.locator("#a .fo-m-surface");
	expect(await hint(a)).toBe("写下你的评论…");
	expect(await hint(page.locator("#b .fo-m-surface"))).toBeNull();

	await a.click();
	const cdp = await page.context().newCDPSession(page);
	await compose(cdp, "ni");
	expect(await hint(a)).toBeNull();
	await cdp.send("Input.insertText", { text: "你" });
	await expect(a).toHaveText("你");
	expect(await hint(a)).toBeNull();

	await page.evaluate(() => (window as any).a.update({ placeholder: false }));
	await page.evaluate(() => (window as any).a.setText(""));
	expect(await hint(a)).toBeNull();
});
