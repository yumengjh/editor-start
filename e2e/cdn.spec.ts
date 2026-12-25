import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";

const dist = new URL("../packages/folio/dist/", import.meta.url);
const origin = "https://folio-cdn.test";
const fullIife = "folio.full.iife.js";
const fullUmd = "folio.full.umd.js";
const modularIife = "folio.iife.js";
const renderIife = "folio.render.iife.js";

/** Serve plain HTML and the exact published files without a Vite transform. */
async function openCdnPage(
	page: Page,
	scripts: string[],
	styles: string[],
	body: string,
) {
	const urlFor = (file: string) => `${origin}/dist/${file}`;
	const assets = [...scripts, ...styles];
	const requests: string[] = [];
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	page.on("request", (request) => {
		const url = request.url();
		if (request.resourceType() === "script" || /\.[cm]?js$/.test(new URL(url).pathname)) {
			requests.push(url);
		}
	});
	await page.route("**/*", (route) => {
		const url = route.request().url();
		if (url === `${origin}/`) {
			return route.fulfill({
				contentType: "text/html; charset=utf-8",
				body: `<!doctype html><html lang="zh"><head><meta charset="utf-8">
				${styles.map((file) => `<link rel="stylesheet" href="${urlFor(file)}">`).join("")}
				</head><body>
				${scripts.map((file) => `<script src="${urlFor(file)}"></script>`).join("")}
				${body}</body></html>`,
			});
		}
		const file = assets.find((asset) => url === urlFor(asset));
		if (file) return route.fulfill({ path: fileURLToPath(new URL(file, dist)) });
		return route.abort();
	});
	await page.goto(origin);
	return () => {
		expect(errors).toEqual([]);
		expect(requests.sort()).toEqual(scripts.map(urlFor).sort());
	};
}

for (const file of [fullIife, fullUmd]) {
	test(`${file} edits and opens CodeMirror and version history without fetching chunks`, async ({ page }) => {
		const verifyRequests = await openCdnPage(page, [file], ["style.css"], `
			<div id="editor" style="height: 600px"></div>
			<script>
				Folio.createEditor("#editor", {
					defaultValue: "CDN draft", locale: "zh", virtualSource: true, versions: { auto: false },
				});
			</script>
		`);
		const block = page.locator(".fo-blk-paragraph [data-rich]");
		await expect(block).toHaveText("CDN draft");
		await block.click();
		await page.keyboard.press("End");
		await page.keyboard.insertText(" updated");
		await expect(block).toContainText("updated");

		await page.getByRole("tab", { name: "源码" }).click();
		const source = page.locator(".fo-md-source .cm-content");
		await expect(source).toBeVisible();
		await expect(source).toContainText("updated");

		await page.getByRole("button", { name: "版本历史", exact: true }).click();
		await expect(page.locator(".fo-versions")).toBeVisible();
		verifyRequests();
	});
}

test("the renderer IIFE highlights and sections documents without fetching chunks", async ({ page }) => {
	const short = "# CDN article\n\n```js\nconst answer = 42;\n```";
	const verifyRequests = await openCdnPage(page, [renderIife], ["render.css"], `
		<button id="show-long">Show long document</button>
		<div id="view" style="height: 360px"></div>
		<script>
			const view = Folio.renderDocument(document.getElementById("view"), { markdown: ${JSON.stringify(short)} });
			document.getElementById("show-long").addEventListener("click", () => {
				const markdown = Array.from({ length: 1000 }, (_, i) => "Paragraph " + (i + 1)).join("\\n\\n");
				view.update({ markdown });
			});
		</script>
	`);
	const article = page.locator("#view .fo-preview");
	await expect(article.getByRole("heading", { name: "CDN article" })).toBeVisible();
	await expect(article.locator("pre code .fo-tk-keyword")).toHaveText("const");

	await page.getByRole("button", { name: "Show long document" }).click();
	await expect(article.locator(".fo-preview-section").first()).toBeVisible();
	await expect(article.locator(".fo-preview-spacer").first()).toBeAttached();
	await expect(article.getByText("Paragraph 1", { exact: true })).toBeVisible();
	await expect(article.getByText("Paragraph 1000", { exact: true })).toHaveCount(0);
	verifyRequests();
});

test("the renderer IIFE opens images large with its own stylesheet, fetching nothing", async ({ page }) => {
	const svg = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='300' height='200'/%3E";
	const blocks = ["one", "two"].map((alt) => ({ id: alt, type: "image", props: { src: svg, alt } }));
	const verifyRequests = await openCdnPage(page, [renderIife], ["render.css"], `
		<div id="view" style="height: 360px"></div>
		<script>Folio.renderDocument(document.getElementById("view"), { blocks: ${JSON.stringify(blocks)} });</script>
	`);
	await page.getByRole("button", { name: "查看大图: two" }).click();
	const viewer = page.locator(".fo-lightbox");
	await expect(viewer.locator(".fo-lightbox-count")).toHaveText("2 / 2");
	await viewer.getByRole("button", { name: "上一张" }).click();
	await expect(viewer.locator(".fo-lightbox-caption")).toHaveText("one");
	await viewer.getByRole("button", { name: "关闭" }).click();
	await expect(viewer).toHaveCount(0);
	verifyRequests();
});

for (const scripts of [[modularIife, fullIife, renderIife], [renderIife, fullIife, modularIife]]) {
	test(`the three IIFEs share window.Folio with ${scripts[0]} first`, async ({ page }) => {
		const verifyRequests = await openCdnPage(page, scripts, [], "");
		const api = await page.evaluate(() => {
			const folio = (window as Window & { Folio?: Record<string, unknown> }).Folio;
			return [
				typeof folio?.createModularEditor,
				typeof folio?.createEditor,
				typeof folio?.renderDocument,
			];
		});
		expect(api).toEqual(["function", "function", "function"]);
		verifyRequests();
	});
}
