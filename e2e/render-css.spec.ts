import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { parseMarkdown, serializeHtml } from "../packages/folio/src/core";

const stylesheet = new URL("../packages/folio/dist/render.css", import.meta.url);
const article = serializeHtml(
	parseMarkdown("# Release notes\n\nOpen [the guide](https://example.com) before `publishing`.\n\n- [x] Review"),
);

test("the readonly stylesheet renders an article and sections on its own", async ({ page }) => {
	test.skip(!existsSync(stylesheet), "build packages/folio first");
	await page.emulateMedia({ colorScheme: "dark" });
	const stylesheets: string[] = [];
	await page.route("http://folio.test/**", (route) => {
		const path = new URL(route.request().url()).pathname;
		if (route.request().resourceType() === "stylesheet") stylesheets.push(path);
		if (path === "/render.css") {
			return route.fulfill({ contentType: "text/css", body: readFileSync(stylesheet) });
		}
		if (path !== "/") return route.abort();
		return route.fulfill({
			contentType: "text/html",
			body: `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/render.css">
<div class="folio-view" data-theme="light"><article class="fo-preview">${article}</article></div>
<div class="folio-view" data-theme="auto"><article class="fo-preview fo-preview-virtual">
<div class="fo-preview-section fo-preview-first">${article}</div>
<div class="fo-preview-spacer" style="height:100px"></div>
<div class="fo-preview-section fo-preview-last"><pre><code><span class="fo-tk-keyword">const</span> answer = 42;</code></pre></div>
</article></div>`,
		});
	});
	await page.goto("http://folio.test/");

	const light = page.locator('.folio-view[data-theme="light"]');
	const dark = page.locator('.folio-view[data-theme="auto"]');
	await expect(light).toHaveCSS("background-color", "rgb(255, 255, 255)");
	await expect(dark).toHaveCSS("background-color", "rgb(21, 21, 23)");
	await expect(dark.getByRole("heading")).toHaveCSS("margin-top", "0px");
	await expect(dark.locator(".fo-preview-section").first()).toHaveCSS("display", "flow-root");
	await expect(dark.locator(".fo-preview-spacer")).toHaveCSS("height", "100px");
	await expect(dark.locator(".fo-tk-keyword")).toHaveCSS("color", "rgb(212, 148, 255)");
	await expect(light.getByRole("link")).toHaveCSS("color", "rgb(0, 102, 204)");
	await expect(light.getByRole("checkbox")).toBeChecked();
	expect(stylesheets).toEqual(["/render.css"]);
});
