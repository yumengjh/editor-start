import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";

/* Mixed Chinese and Latin text: wider where they meet, the same text. */

const dist = new URL("../packages/folio/dist/", import.meta.url);
const TEXT = "用React写App共3个";
const DOC = `${TEXT}\n\n用 React 写\n\n\`${TEXT}\`\n\n「好。」（笑）\n\n\`\`\`\n${TEXT}\n\`\`\`\n`;

async function open(page: Page, options: string, reader = false) {
	await page.route("http://folio.test/**", (route) => {
		const name = new URL(route.request().url()).pathname.slice(1);
		if (!name)
			return route.fulfill({
				contentType: "text/html",
				body: `<!doctype html><html lang="zh"><head><meta charset="utf-8"><link rel="stylesheet" href="/style.css"></head><body style="margin:0"><div id="a" style="height:100vh"></div><script type="module">
${
	reader
		? `import { renderDocument } from "/render.js";
window.a = renderDocument(document.querySelector("#a"), { markdown: ${JSON.stringify(DOC)}, ...(${options}) });`
		: `import { createEditor } from "/folio.standalone.js";
window.a = createEditor("#a", { locale: "zh", versions: false, defaultValue: ${JSON.stringify(DOC)}, ...(${options}) });`
}
</script></body></html>`,
			});
		return route.fulfill({
			contentType: name.endsWith(".css") ? "text/css" : "text/javascript",
			body: readFileSync(new URL(name, dist)),
		});
	});
	await page.goto("http://folio.test/");
	await page.getByText(TEXT).first().waitFor();
}

/** Widths of the first text inside each element that has one of these. */
const widths = (page: Page, root: string) =>
	page.evaluate((root) => {
		const found: Record<string, number> = {};
		const walk = document.createTreeWalker(
			document.querySelector(root) as Element,
			NodeFilter.SHOW_TEXT,
		);
		for (let n = walk.nextNode(); n; n = walk.nextNode()) {
			const text = n.textContent ?? "";
			const code = n.parentElement?.closest("code, pre, .fo-code-area");
			const range = document.createRange();
			range.selectNodeContents(n);
			found[`${code ? "code " : ""}${text.trim()}`] ??=
				range.getBoundingClientRect().width;
		}
		return found;
	}, root);

const SPACED = "用 React 写";
const MARKS = "「好。」（笑）";

test("a gap where Chinese meets Latin letters and digits, and none in code", async ({
	page,
}) => {
	await open(page, "{ typography: false }");
	const plain = await widths(page, ".fo-blocks");
	await open(page, "{}");
	const wide = await widths(page, ".fo-blocks");
	// Six places, an eighth of a character each.
	expect(wide[TEXT] - plain[TEXT]).toBeCloseTo(12, 0);
	expect(wide[SPACED]).toBeCloseTo(plain[SPACED], 1);
	expect(wide[`code ${TEXT}`]).toBeCloseTo(plain[`code ${TEXT}`], 1);
	const markdown = await page.evaluate(() =>
		(window as unknown as { a: { getMarkdown(): string } }).a.getMarkdown(),
	);
	expect(markdown).toBe(DOC);

	// Typing in the middle goes where the caret is.
	const first = page.locator(".fo-blocks [data-rich]").first();
	await first.click();
	await page.keyboard.press("Home");
	await page.keyboard.press("ArrowRight");
	await page.keyboard.type("x");
	await expect(first).toHaveText(`用x${TEXT.slice(1)}`);

	await page.evaluate(() =>
		(window as unknown as { a: { setMode(m: string): void } }).a.setMode(
			"preview",
		),
	);
	await page.locator(".fo-preview").waitFor();
	expect((await widths(page, ".fo-preview"))[SPACED]).toBeCloseTo(
		wide[SPACED],
		0,
	);
	await expect(page.locator(".fo-preview p").first()).toHaveCSS(
		"text-autospace",
		"normal",
	);
});

test("punctuation can keep its full width", async ({ page }) => {
	await open(page, "{}");
	const auto = await widths(page, ".fo-blocks");
	await open(page, '{ typography: { punctuation: "full" } }');
	const full = await widths(page, ".fo-blocks");
	expect(full[MARKS]).toBeGreaterThan(auto[MARKS]);
	expect(full[TEXT]).toBeCloseTo(auto[TEXT], 1);
	const root = page.locator(".folio");
	await expect(root).toHaveAttribute("data-punctuation", "full");
	await expect(root).not.toHaveAttribute("data-autospace");
});

test("the read-only renderer takes the same option, also later", async ({
	page,
}) => {
	await open(page, "{}", true);
	const wide = await widths(page, ".fo-preview");
	const view = page.locator(".folio-view");
	await expect(view).not.toHaveAttribute("data-autospace");
	await page.evaluate(() =>
		(
			window as unknown as { a: { update(o: object): void } }
		).a.update({ typography: false }),
	);
	await expect(view).toHaveAttribute("data-autospace", "off");
	const plain = await widths(page, ".fo-preview");
	expect(wide[TEXT] - plain[TEXT]).toBeCloseTo(12, 0);
	expect(wide[`code ${TEXT}`]).toBeCloseTo(plain[`code ${TEXT}`], 1);
});

test("an exported page has the same spacing", async ({ page }) => {
	const exported = async (options: string) => {
		await open(page, options);
		const [file] = await Promise.all([
			page.waitForEvent("download"),
			page.evaluate(() =>
				(
					window as unknown as { a: { download(f: string): void } }
				).a.download("html"),
			),
		]);
		return readFileSync(await file.path(), "utf8");
	};
	const html = await exported("{}");
	expect(html).toContain("body{text-autospace:normal}");
	expect(html).toContain("pre,code{text-autospace:no-autospace");
	expect(html).toContain(TEXT);
	expect(await exported("{ typography: false }")).not.toContain("autospace");
});
