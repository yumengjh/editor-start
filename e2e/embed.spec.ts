import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

const dist = new URL("../packages/folio/dist/", import.meta.url);

// Uses the package build (packages/folio/dist); `pnpm test:e2e` builds it first.
test("standalone build: two independent editors on one page", async ({ page }) => {
	test.skip(!existsSync(new URL("folio.standalone.js", dist)), "run `pnpm --dir packages/folio build` first");
	const errors: string[] = [];
	page.on("pageerror", (e) => errors.push(String(e)));
	await page.route("http://folio.test/**", (route) => {
		const name = new URL(route.request().url()).pathname.slice(1);
		if (name === "") {
			return route.fulfill({
				contentType: "text/html",
				body: `<!doctype html><html><head><link rel="stylesheet" href="/style.css"><style>body{margin:0;display:grid;grid-template-columns:1fr 1fr;gap:16px}#a,#b{height:600px}</style></head><body><div id="a"></div><div id="b"></div>
<script type="module">
import { createEditor, defineBlock, DEFAULT_TOOLBAR } from "/folio.standalone.js";
defineBlock({ type: "hello", defaults: () => ({ n: 1 }), render(el, ctx) { el.innerHTML = '<span class="hello">hello ' + ctx.block.props.n + '</span>'; return { update(c) { el.querySelector(".hello").textContent = "hello " + c.block.props.n; } }; }, slash: { label: "Hello", keywords: ["hello"] } });
window.clicks = 0;
window.a = createEditor("#a", { defaultValue: "# A doc\\n\\npara a", locale: "zh", header: ["title"], statusbar: false,
  toolbar: [...DEFAULT_TOOLBAR, "|", { key: "x", title: "Custom", label: "X", onClick: (ed) => { window.clicks++; ed.insertBlock("hello", { n: 7 }); } }] });
window.b = createEditor("#b", { defaultValue: "# B doc", locale: "en", theme: "dark", onChange: (change, editor) => (window.lastB = { change, markdown: editor.getMarkdown() }) });
</script></body></html>`,
			});
		}
		return route.fulfill({
			contentType: name.endsWith(".css") ? "text/css" : "text/javascript",
			body: readFileSync(new URL(name, dist)),
		});
	});
	await page.goto("http://folio.test/");
	await expect(page.locator("#a .fo-blk-heading")).toHaveText("A doc");
	await expect(page.locator("#b .fo-blk-heading")).toHaveText("B doc");
	expect(await page.locator(".folio-layer").count()).toBe(2);

	// Theme isolation: B dark, A light.
	const bg = (sel: string) => page.locator(sel).evaluate((e) => getComputedStyle(e).backgroundColor);
	expect(await bg("#a .folio")).toBe("rgb(255, 255, 255)");
	expect(await bg("#b .folio")).toBe("rgb(21, 21, 23)");

	// Locale per instance.
	await expect(page.locator("#b").getByRole("tab", { name: "Source" })).toBeVisible();
	expect(await page.locator("#a .fo-topbar").getByRole("tab").count()).toBe(0);

	// Typing in B only changes B; slash menu opens in B's layer only.
	await page.locator("#b .fo-blk-heading [data-rich]").click();
	await page.keyboard.press("End");
	await page.keyboard.type("!");
	const headingId = await page.locator("#b .fo-blk-heading").getAttribute("data-block-id");
	expect(await page.evaluate(() => (window as any).lastB)).toEqual({
		change: { revision: 1, origin: "edit", blockIds: [headingId] },
		markdown: "# B doc!\n",
	});
	expect(await page.evaluate(() => (window as any).a.getMarkdown())).toBe("# A doc\n\npara a\n");
	await page.keyboard.press("Enter");
	await page.keyboard.type("/hel");
	const layers = page.locator(".folio-layer");
	await expect(layers.nth(1).locator(".fo-slash-menu")).toBeVisible();
	expect(await layers.nth(0).locator(".fo-slash-menu").count()).toBe(0);
	await page.keyboard.press("Enter");
	await expect(page.locator("#b .hello")).toHaveText("hello 1");

	// Custom toolbar button + DOM block in A.
	await page.locator("#a .fo-tb-paragraph [data-rich]").click();
	await page.locator("#a").getByRole("button", { name: "Custom" }).click();
	await expect(page.locator("#a .hello")).toHaveText("hello 7");
	expect(await page.evaluate(() => (window as any).a.getMarkdown())).toContain("```block:hello");

	// API: update + setMode + destroy.
	await page.evaluate(() => (window as any).a.update({ theme: "dark" }));
	expect(await bg("#a .folio")).toBe("rgb(21, 21, 23)");
	await page.evaluate(() => (window as any).b.setMode("split"));
	await expect(page.locator("#b .fo-split")).toBeVisible();
	await page.evaluate(() => (window as any).b.destroy());
	await expect(page.locator("#b .folio")).toHaveCount(0);
	expect(await page.locator(".folio-layer").count()).toBe(1);
	expect(errors).toEqual([]);
});
