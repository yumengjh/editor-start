import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { recordsOf } from "./fixtures/storage";

/*
 * What the editor and its plugins keep (packages/folio/src/storage), in a real
 * browser: IndexedDB, two tabs, a page that closes at once, a host's own driver.
 */

const dists: Record<string, URL> = {
	agent: new URL("../packages/agent/dist/", import.meta.url),
	"": new URL("../packages/folio/dist/", import.meta.url),
};

async function serve(page: Page, options = `{ storageKey: "note" }`, before = "") {
	await page.route("http://folio.test/**", (route) => {
		const [, dir, file] =
			new URL(route.request().url()).pathname.match(/^\/(?:(agent)\/)?(.*)$/) ?? [];
		if (!file)
			return route.fulfill({
				contentType: "text/html",
				body: `<!doctype html><html lang="zh"><head><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/agent/style.css"></head><body style="margin:0"><div id="a" style="height:100vh"></div><script type="module">
import { createEditor } from "/folio.standalone.js";
import * as kit from "/storage.js";
import { createAgent } from "/agent/index.js";
window.kit = kit;
window.agent = createAgent();
${before}
window.a = createEditor("#a", { locale: "zh", defaultValue: "One sentence.\\n\\nAnother one.", plugins: [window.agent], ...(${options}) });
</script></body></html>`,
			});
		return route.fulfill({
			contentType: file.endsWith(".css") ? "text/css" : "text/javascript",
			body: readFileSync(new URL(file, dists[dir ?? ""])),
		});
	});
}
async function open(page: Page) {
	await page.goto("http://folio.test/");
	await page.locator(".fo-blocks .fo-blk").first().waitFor();
}
// biome-ignore lint/suspicious/noExplicitAny: the page's globals
const run = <T>(page: Page, fn: (w: any, arg?: any) => T, arg?: unknown) =>
	page.evaluate(`(${fn.toString()})(window, ${JSON.stringify(arg)})`) as Promise<Awaited<T>>;
const add = (page: Page, note: string) =>
	run(
		page,
		(w, note) => {
			const [{ id }] = w.a.getBlocks();
			w.agent.addMark(w.a, [{ kind: "block", block: id }], note);
		},
		note,
	);
const notes = (page: Page) =>
	run(page, (w) => w.agent.getMarks(w.a).map((mark: { note?: string }) => mark.note));

test("keeps marks by itself where the document is kept, also when the page closes at once", async ({
	page,
}) => {
	await serve(page);
	await open(page);
	await add(page, "first");
	await page.reload();
	await expect.poll(() => notes(page)).toEqual(["first"]);
	const [record] = (await recordsOf(page)).filter(({ name }) => name === "agent/marks");
	expect(record.doc).toBe("note");
});

test("keeps nothing of a document that it does not know", async ({ page }) => {
	await serve(page, "{}");
	await open(page);
	await add(page, "first");
	await page.waitForTimeout(1000);
	expect((await recordsOf(page)).filter(({ name }) => name === "agent/marks")).toEqual([]);
});

test("two tabs hear of each other", async ({ context }) => {
	const [one, two] = [await context.newPage(), await context.newPage()];
	for (const page of [one, two]) {
		await serve(page);
		await open(page);
	}
	await one.bringToFront();
	await add(one, "from one");
	await expect.poll(() => notes(two)).toEqual(["from one"]);
});

test("a host keeps all of it with a driver of its own", async ({ page }) => {
	await serve(
		page,
		`{ storageKey: "note", storage: window.storage }`,
		`window.storage = kit.createEditorStorage(kit.memoryDriver());`,
	);
	await open(page);
	await add(page, "mine");
	await expect
		.poll(() =>
			run(page, async (w) =>
				(await w.storage.records()).map(({ name }: { name: string }) => name),
			),
		)
		.toContain("agent/marks");
	await run(page, (w) => w.a.saveVersion("v"));
	const databases = await page.evaluate(async () =>
		(await indexedDB.databases()).map(({ name }) => name),
	);
	expect(databases).toEqual([]);
});

test("data goes into a file, into another browser, and back out of that", async ({ browser }) => {
	const make = async () => {
		const page = await (await browser.newContext()).newPage();
		await serve(page);
		await page.goto("http://folio.test/");
		await page.locator(".fo-blocks .fo-blk").first().waitFor();
		return page;
	};
	const here = `async (w, arg) => {
		const { createTransfer, documentsOf, settingsOf, readArchive } = await import("/transfer.js");
		const transfer = createTransfer({ storage: w.a.storage, plugins: [w.agent], documents: documentsOf(w.a), own: [settingsOf(w.a)], t: w.a.t });
		return (${"BODY"})(transfer, readArchive, w, arg);
	}`;
	const inside = <T>(page: Page, body: string, arg?: unknown) =>
		page.evaluate(
			`(${here.replace("BODY", () => body)})(window, ${JSON.stringify(arg)})`,
		) as Promise<T>;

	const one = await make();
	await run(one, (w) => w.a.saveVersion("before"));
	await run(one, (w) => w.a.setMarkdown("Text of one."));
	await run(one, (w) => w.a.setSettings({ font: "serif" }));
	await add(one, "from one");
	await expect
		.poll(async () => (await recordsOf(one)).some(({ name }) => name === "agent/marks"))
		.toBe(true);
	const { titles, file } = await inside<{ titles: string[]; file: string }>(
		one,
		`async (transfer) => ({
			titles: (await transfer.list()).parts.map(({ title }) => title),
			file: await (await transfer.pack()).text(),
		})`,
	);
	expect(titles).toEqual(expect.arrayContaining(["文档正文", "版本历史", "编辑器设置", "标记"]));

	const two = await make();
	await inside(
		two,
		`async (transfer, readArchive, w, file) => {
			const archive = await readArchive(file);
			const { parts } = await transfer.inspect(archive);
			const chosen = Object.fromEntries(parts.map(({ id, modes }) => [id, modes[modes.length - 1]]));
			w.undo = (await transfer.unpack(archive, { parts: chosen })).undo;
		}`,
		file,
	);
	expect(await run(two, (w) => w.a.getMarkdown())).toContain("Text of one.");
	expect(await run(two, (w) => w.a.getSettings().font)).toBe("serif");
	// At once, without opening the page again.
	await expect.poll(() => notes(two)).toEqual(["from one"]);
	expect(
		await run(two, async (w) =>
			(await w.a.listVersions()).map(({ name }: { name?: string }) => name),
		),
	).toContain("before");
	await run(two, (w) => w.undo());
	expect(await run(two, (w) => w.a.getMarkdown())).toContain("One sentence.");
	await expect.poll(() => notes(two)).toEqual([]);
	for (const page of [one, two]) await page.context().close();
});
