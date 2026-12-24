import { existsSync, readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";

/*
 * `versions: { store, docId, onOpen, onClose }`: a host that keeps the versions
 * of many documents itself, in the package build and without the demo site.
 * Over https: hashing blocks needs a secure page.
 */

const dist = new URL("../packages/folio/dist/", import.meta.url);
test.skip(
	!existsSync(new URL("folio.standalone.js", dist)),
	"run `pnpm --dir packages/folio build` first",
);

interface Instance {
	saveVersion(name?: string): Promise<{ id: string }>;
	listVersions(): Promise<{ name?: string }[]>;
	openHistory(): void;
	destroy(): void;
}
declare global {
	interface Window {
		editor: Instance;
		start(docId: string, text: string): void;
		log: string[];
		leave: (() => void) | null;
	}
}

async function open(page: Page) {
	await page.route("https://folio.test/**", (route) => {
		const name = new URL(route.request().url()).pathname.slice(1);
		if (name)
			return route.fulfill({
				contentType: name.endsWith(".css") ? "text/css" : "text/javascript",
				body: readFileSync(new URL(name, dist)),
			});
		return route.fulfill({
			contentType: "text/html",
			body: `<!doctype html><html><head><link rel="stylesheet" href="/style.css"><style>body { margin: 0 } #a { height: 700px }</style></head><body><div id="a"></div>
<script type="module">
import { createEditor } from "/folio.standalone.js";
import { MemoryKV } from "/versions.js";
const store = new MemoryKV();
window.log = [];
window.leave = null;
window.start = (docId, text) => {
	window.editor?.destroy();
	window.editor = createEditor("#a", {
		defaultValue: text,
		locale: "en",
		versions: {
			store,
			docId,
			onOpen(close) { window.log.push("open"); window.leave = close; },
			onClose() { window.log.push("close"); window.leave = null; },
		},
	});
};
window.start("one", "first note");
</script></body></html>`,
		});
	});
	await page.goto("https://folio.test/");
	await expect(page.locator("#a .fo-blk").first()).toHaveText("first note");
}

const names = (page: Page) =>
	page.evaluate(async () =>
		(await window.editor.listVersions()).map((version) => version.name),
	);

test("one store of the host's keeps the versions of several documents", async ({
	page,
}) => {
	await open(page);
	await page.evaluate(() => window.editor.saveVersion("of one"));
	expect(await names(page)).toEqual(["of one"]);

	await page.evaluate(() => window.start("two", "second note"));
	await expect(page.locator("#a .fo-blk").first()).toHaveText("second note");
	expect(await names(page)).toEqual([]);
	await page.evaluate(() => window.editor.saveVersion("of two"));

	// Back in the first one: its versions are still there, and only those.
	await page.evaluate(() => window.start("one", "first note"));
	await expect(page.locator("#a .fo-blk").first()).toHaveText("first note");
	expect(await names(page)).toEqual(["of one"]);
	// Nothing of it went into a database of the browser's.
	expect(
		await page.evaluate(async () =>
			(await indexedDB.databases()).map((each) => each.name),
		),
	).toEqual([]);
});

test("the host hears of the history opening, and can close it", async ({
	page,
}) => {
	await open(page);
	await page.evaluate(() => window.editor.saveVersion("kept"));
	await page.evaluate(() => window.editor.openHistory());
	await expect(page.locator(".fo-versions")).toBeVisible();
	expect(await page.evaluate(() => window.log)).toEqual(["open"]);

	// As the back button of a phone would.
	await page.evaluate(() => window.leave?.());
	await expect(page.locator(".fo-versions")).toHaveCount(0);
	expect(await page.evaluate(() => window.log)).toEqual(["open", "close"]);

	// Closed from inside, the host hears of it all the same.
	await page.evaluate(() => window.editor.openHistory());
	await expect(page.locator(".fo-versions")).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(page.locator(".fo-versions")).toHaveCount(0);
	expect(await page.evaluate(() => window.log)).toEqual([
		"open",
		"close",
		"open",
		"close",
	]);
});
