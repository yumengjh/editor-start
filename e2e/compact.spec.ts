import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

const dist = new URL("../packages/folio/dist/", import.meta.url);

// Uses the package build (packages/folio/dist); `pnpm test:e2e` builds it first.
test("compact layout grows with content; an overflowing toolbar starts at its left edge", async ({ page }) => {
	test.skip(!existsSync(new URL("folio.standalone.js", dist)), "run `pnpm --dir packages/folio build` first");
	const errors: string[] = [];
	page.on("pageerror", (e) => errors.push(String(e)));
	await page.setViewportSize({ width: 640, height: 900 });
	await page.route("http://folio.test/**", (route) => {
		const name = new URL(route.request().url()).pathname.slice(1);
		if (name === "") {
			return route.fulfill({
				contentType: "text/html",
				body: `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><style>body{margin:16px}#page{height:400px}</style></head><body>
<div id="c" style="--fo-max-height:10rem"></div><div id="page"></div>
<script type="module">
import { createEditor } from "/folio.standalone.js";
window.c = createEditor("#c", { locale: "zh", layout: "compact", header: false, statusbar: false, blockHandles: false,
  slashMenu: false, versions: false, toolbar: ["bold", "italic", "link"], placeholder: "写下你的评论…" });
createEditor("#page", { locale: "zh", header: false, versions: false });
</script></body></html>`,
			});
		}
		return route.fulfill({
			contentType: name.endsWith(".css") ? "text/css" : "text/javascript",
			body: readFileSync(new URL(name, dist)),
		});
	});
	await page.goto("http://folio.test/");
	const box = page.locator("#c .folio");
	await expect(box).toHaveAttribute("data-layout", "compact");
	expect(await box.getAttribute("data-handles")).toBeNull();
	await expect(page.locator("#c .fo-rich[data-empty]")).toHaveAttribute("data-placeholder", "写下你的评论…");

	// Empty: about the minimum height (6rem of text area plus the toolbar), not the 18rem page minimum.
	const empty = (await box.boundingBox())!.height;
	expect(empty).toBeGreaterThan(120);
	expect(empty).toBeLessThan(200);

	// Grows with content, then scrolls inside once --fo-max-height is reached.
	await page.evaluate(() => (window as any).c.setMarkdown("一\n\n二\n\n三\n\n四\n\n五\n\n六\n\n七\n\n八"));
	const full = (await box.boundingBox())!.height;
	expect(full).toBeGreaterThan(empty);
	const scroller = page.locator("#c .fo-scroller");
	const sizes = await scroller.evaluate((e) => ({ client: e.clientHeight, scroll: e.scrollHeight }));
	expect(sizes.client).toBeLessThanOrEqual(161);
	expect(sizes.scroll).toBeGreaterThan(sizes.client);

	// Clicking the empty area below the text focuses the editor.
	await page.evaluate(() => (window as any).c.setMarkdown(""));
	const area = (await page.locator("#c .fo-block-list").boundingBox())!;
	await page.mouse.click(area.x + area.width / 2, area.y + area.height - 8);
	await page.keyboard.type("hi");
	expect(await page.evaluate(() => (window as any).c.getMarkdown())).toBe("hi\n");

	// The default toolbar overflows a 640px page editor: its first button must stay reachable.
	const toolbar = page.locator("#page .fo-format-toolbar");
	const first = toolbar.locator(".fo-format-toolbar-inner > *").first();
	const [bar, btn] = [(await toolbar.boundingBox())!, (await first.boundingBox())!];
	expect(btn.x).toBeGreaterThanOrEqual(bar.x);
	expect(await toolbar.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true);
	expect(errors).toEqual([]);
});

// Server rendering outputs only a placeholder; for a compact box it should
// already have about the mounted height, so the page does not jump.
test("the server-rendered placeholder of a compact box keeps its mounted height", async ({ page }) => {
	test.skip(!existsSync(new URL("react.js", dist)), "run `pnpm --dir packages/folio build` first");
	const { createElement } = await import("react");
	const { renderToString } = await import("react-dom/server");
	const { FolioEditor } = await import(new URL("react.js", dist).href);
	const options = { locale: "zh", layout: "compact", header: false, statusbar: false, blockHandles: false,
		slashMenu: false, versions: false, toolbar: ["bold", "italic", "link"] };
	const placeholder = renderToString(createElement(FolioEditor, options));
	expect(placeholder).toContain("folio-loading");
	expect(placeholder).toContain('data-layout="compact"');
	expect(placeholder).not.toContain("fo-rich");
	const noToolbar = renderToString(createElement(FolioEditor, { ...options, toolbar: false }));

	await page.setViewportSize({ width: 640, height: 900 });
	await page.route("http://folio.test/**", (route) => {
		const name = new URL(route.request().url()).pathname.slice(1);
		if (name === "") {
			return route.fulfill({
				contentType: "text/html",
				body: `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><style>body{margin:16px}</style></head><body>
<div id="ssr">${placeholder}</div><div id="ssr-plain">${noToolbar}</div><div id="live"></div><div id="live-plain"></div>
<script type="module">
import { createEditor } from "/folio.standalone.js";
const options = ${JSON.stringify(options)};
createEditor("#live", options);
createEditor("#live-plain", { ...options, toolbar: false });
</script></body></html>`,
			});
		}
		return route.fulfill({
			contentType: name.endsWith(".css") ? "text/css" : "text/javascript",
			body: readFileSync(new URL(name, dist)),
		});
	});
	await page.goto("http://folio.test/");
	await expect(page.locator("#live .fo-rich").first()).toBeVisible();
	await expect(page.locator("#live-plain .fo-rich").first()).toBeVisible();
	const height = async (selector: string) => (await page.locator(`${selector} > .folio`).boundingBox())!.height;
	expect(Math.abs((await height("#ssr")) - (await height("#live")))).toBeLessThan(8);
	expect(Math.abs((await height("#ssr-plain")) - (await height("#live-plain")))).toBeLessThan(8);
	// After a moment the placeholder says the editor is loading.
	await expect(page.locator("#ssr .fo-editor-loading")).toHaveAttribute("aria-busy", "true");
});

test("toolbarDivider: false removes the line under the toolbar, or under the header without a toolbar", async ({ page }) => {
	test.skip(!existsSync(new URL("folio.standalone.js", dist)), "run `pnpm --dir packages/folio build` first");
	await page.route("http://folio.test/**", (route) => {
		const name = new URL(route.request().url()).pathname.slice(1);
		if (name === "") {
			return route.fulfill({
				contentType: "text/html",
				body: `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/style.css"></head><body>
<div id="a"></div><div id="b"></div><div id="c" style="height:300px"></div>
<script type="module">
import { createEditor } from "/folio.standalone.js";
const base = { layout: "compact", header: false, statusbar: false, versions: false, toolbar: ["bold", "italic"] };
window.a = createEditor("#a", base);
createEditor("#b", { ...base, toolbarDivider: false });
createEditor("#c", { header: ["title"], toolbar: false, versions: false, toolbarDivider: false });
</script></body></html>`,
			});
		}
		return route.fulfill({
			contentType: name.endsWith(".css") ? "text/css" : "text/javascript",
			body: readFileSync(new URL(name, dist)),
		});
	});
	await page.goto("http://folio.test/");
	const line = (selector: string) =>
		page.locator(selector).evaluate((el) => getComputedStyle(el).borderBottomColor);
	await expect(page.locator("#b .fo-format-toolbar")).toBeVisible();
	expect(await line("#a .fo-format-toolbar")).not.toBe("rgba(0, 0, 0, 0)");
	expect(await line("#b .fo-format-toolbar")).toBe("rgba(0, 0, 0, 0)");
	expect(await line("#c .fo-topbar")).toBe("rgba(0, 0, 0, 0)");
	// It can change at run time.
	await page.evaluate(() => (window as unknown as { a: { update(o: object): void } }).a.update({ toolbarDivider: false }));
	await expect.poll(() => line("#a .fo-format-toolbar")).toBe("rgba(0, 0, 0, 0)");
});

test("compact layout hides the outline by default, even when wide", async ({ page }) => {
	test.skip(!existsSync(new URL("folio.standalone.js", dist)), "run `pnpm --dir packages/folio build` first");
	await page.setViewportSize({ width: 1600, height: 1200 });
	await page.route("http://folio.test/**", (route) => {
		const name = new URL(route.request().url()).pathname.slice(1);
		if (name === "") {
			return route.fulfill({
				contentType: "text/html",
				body: `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><style>#page{height:500px}</style></head><body>
<div id="c"></div><div id="on"></div><div id="page"></div>
<script type="module">
import { createEditor } from "/folio.standalone.js";
const compact = { locale: "zh", layout: "compact", header: false, versions: false, defaultValue: "# 标题\\n\\n正文" };
createEditor("#c", compact);
createEditor("#on", { ...compact, settings: { outline: true } });
createEditor("#page", { locale: "zh", header: false, versions: false, defaultValue: "# 标题\\n\\n正文" });
</script></body></html>`,
			});
		}
		return route.fulfill({
			contentType: name.endsWith(".css") ? "text/css" : "text/javascript",
			body: readFileSync(new URL(name, dist)),
		});
	});
	await page.goto("http://folio.test/");
	await expect(page.locator("#page .fo-outline")).toBeVisible();
	await expect(page.locator("#on .fo-outline")).toBeVisible();
	await expect(page.locator("#c .fo-blk-heading")).toBeVisible();
	await expect(page.locator("#c .fo-outline")).toHaveCount(0);
});
