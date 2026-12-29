import { readFileSync } from "node:fs";
import { devices, expect, type Page, test } from "@playwright/test";

/* The panel with all marks of a document: to go there, and to take them off. */

const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];
const dists: Record<string, URL> = {
	"": new URL("../packages/folio/dist/", import.meta.url),
	agent: new URL("../packages/agent/dist/", import.meta.url),
};
const LINES = Array.from({ length: 40 }, (_, i) => `第 ${i} 段。还有一句。`);

/** Marks: 1 and 2 of one's own, 3 of the assistant, 4 whose words are gone. */
async function open(page: Page, options = "{}", agent = "{}") {
	await page.route("http://folio.test/**", (route) => {
		const [, dir, file] =
			new URL(route.request().url()).pathname.match(
				/^\/(?:(agent)\/)?(.*)$/,
			) ?? [];
		if (!file)
			return route.fulfill({
				contentType: "text/html",
				body: `<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/agent/style.css"></head><body style="margin:0"><div id="a" style="height:100vh"></div><script type="module">
import { createEditor } from "/folio.standalone.js";
import { createAgent } from "/agent/index.js";
window.calls = [];
let kept = [];
const store = {
	load: async () => kept,
	put: async (_, marks) => { calls.push(["put", marks.length]); },
	remove: async (_, ids) => { calls.push(["remove", ids.length]); },
};
const text = ${JSON.stringify(LINES.join("\n\n"))};
const from = createEditor(document.createElement("div"), { defaultValue: text, versions: false });
const blocks = from.getBlocks();
const mark = (no, at, more) => ({ id: "m" + no, no, by: "me", at: no, parts: [{ kind: "text", block: blocks[at].id, from: 0, to: 5 + String(at).length, quote: "第 " + at + " 段。", around: ["", ""] }], ...more });
kept = [mark(1, 30, { note: "短一点" }), mark(2, 2), mark(3, 5, { by: "ai", note: "这句绕" }), mark(4, 8, { note: "找不到了" })];
kept[3].parts[0] = { ...kept[3].parts[0], quote: "早就删掉的话", lost: true };
window.agent = createAgent({ store, doc: "a", ...(${agent}) });
window.a = createEditor("#a", { locale: "zh", versions: false, settings: { outline: false, width: "narrow" }, defaultBlocks: blocks, plugins: [window.agent], ...(${options}) });
</script></body></html>`,
			});
		return route.fulfill({
			contentType: file.endsWith(".css") ? "text/css" : "text/javascript",
			body: readFileSync(new URL(file, dists[dir ?? ""])),
		});
	});
	await page.goto("http://folio.test/");
	await page.locator(".fo-blocks .fo-blk").first().waitFor();
	await expect.poll(() => numbers(page)).toEqual([1, 2, 3, 4]);
}
// biome-ignore lint/suspicious/noExplicitAny: the page's globals
const run = <T>(page: Page, fn: (w: any) => T) =>
	page.evaluate(`(${fn.toString()})(window)`) as Promise<T>;
const numbers = (page: Page) =>
	run(page, (w) =>
		w.agent.getMarks(w.a).map(({ no }: { no: number }) => no),
	) as Promise<number[]>;
const panel = (page: Page) => page.locator(".fo-side");
const rows = (page: Page) => panel(page).getByRole("listitem");
const shown = async (page: Page) =>
	(await rows(page).locator(".ya-no").allTextContents()).map(Number);
const press = (page: Page, name: string | RegExp) =>
	panel(page).getByRole("button", { name }).click();
const card = (page: Page) => page.locator(".fo-annotation-card .ya-head");

test("all marks in the order of the text, by whose they are", async ({
	page,
}) => {
	await open(page);
	await page.keyboard.press("ControlOrMeta+Alt+m");
	await run(page, (w) => w.a.getSide() ?? w.agent.toggleMarks(w.a));
	expect(await shown(page)).toEqual([2, 3, 4, 1]);
	await expect(rows(page).nth(1)).toContainText("这句绕");
	await expect(rows(page).nth(1)).toContainText("助手标的");
	await expect(rows(page).nth(2)).toContainText("早就删掉的话");

	await press(page, "我的 3");
	expect(await shown(page)).toEqual([2, 4, 1]);
	await press(page, "找不到 1");
	expect(await shown(page)).toEqual([4]);
	await press(page, "全部 4");

	// Far below: the text goes there, and the panel stays.
	await panel(page).getByRole("button", { name: /短一点/ }).click();
	await expect(page.locator(".fo-blocks").getByText("第 30 段。")).toBeInViewport();
	await expect(card(page)).toBeVisible();
	await expect(rows(page)).toHaveCount(4);
	await run(page, (w) => w.agent.toggleMarks(w.a));
	await expect(panel(page)).toHaveCount(0);
});

test("one or many are taken off with one press, and brought back", async ({
	page,
}) => {
	await open(page);
	await run(page, (w) => w.agent.toggleMarks(w.a));
	await rows(page).first().hover();
	await press(page, "去掉标记 2");
	expect(await numbers(page)).toEqual([1, 3, 4]);
	await expect(panel(page).getByRole("status")).toHaveText("去掉了标记 2");
	await press(page, "撤回");
	expect(await numbers(page)).toEqual([1, 2, 3, 4]);
	expect(await shown(page)).toEqual([2, 3, 4, 1]);

	// Only those one looks at.
	await press(page, "助手的 1");
	await expect(panel(page).getByRole("button", { name: /^去掉这/ })).toBeHidden();
	await press(page, "我的 3");
	await run(page, (w) => {
		w.calls.length = 0;
	});
	await press(page, "去掉这 3 处");
	expect(await numbers(page)).toEqual([3]);
	// Stored as one, not one by one.
	expect(await run(page, (w) => w.calls)).toEqual([["remove", 3]]);
	// They follow the text while they are away.
	await run(page, (w) => {
		const [first] = w.a.getBlocks();
		w.a.edit?.([{ type: "delete", id: first.id }]);
	});
	await press(page, "撤回");
	expect(await numbers(page)).toEqual([1, 2, 3, 4]);

	await press(page, "全部 4");
	await press(page, "全部去掉，4 处");
	expect(await numbers(page)).toEqual([]);
	await expect(panel(page)).toContainText("去掉了 4 处标记");
	await expect(panel(page)).toContainText("没有标记了。");
	await expect(page.locator(".fo-annotations > button")).toHaveCount(0);
	// Closed with it open: that was it.
	await run(page, (w) => w.agent.toggleMarks(w.a));
	await run(page, (w) => w.agent.toggleMarks(w.a));
	await expect(panel(page)).toContainText("还没有标记");
	await expect(panel(page).getByRole("button", { name: "撤回" })).toHaveCount(0);
});

test("in a document that is only read there is nothing to take off", async ({
	page,
}) => {
	await open(page, "{ readOnly: true }", "{ chat: false }");
	await run(page, (w) => w.agent.toggleMarks(w.a));
	await expect(rows(page)).toHaveCount(4);
	await expect(panel(page).getByRole("button", { name: /去掉/ })).toHaveCount(0);
});

test.describe("on a phone", () => {
	test.use(phone);
	test("from the bar at the bottom to the list, and from there to the place", async ({
		page,
	}) => {
		await open(page, "{ toolbar: false }");
		const rest = page.getByRole("toolbar", { name: "常用工具" });
		await rest.getByRole("button", { name: "标记" }).tap();
		await page
			.locator(".ya-bar")
			.getByRole("button", { name: "全部标记" })
			.tap();
		await expect(rows(page)).toHaveCount(4);
		await expect(rest).toHaveCount(0);
		await expect(page.locator(".ya-bar:not([data-leaves])")).toHaveCount(0);
		for (const button of await panel(page)
			.locator(".ya-page button:visible")
			.all()) {
			// As far as a finger reaches it, which is more than one sees.
			const height = await button.evaluate((el) => {
				const reach = ["::before", "::after"].map((part) => {
					const { content, top } = getComputedStyle(el, part);
					return content === "none" ? 0 : -Number.parseFloat(top) || 0;
				});
				return el.getBoundingClientRect().height + 2 * Math.max(0, ...reach);
			});
			expect(height).toBeGreaterThanOrEqual(32);
		}
		await panel(page).getByRole("button", { name: /短一点/ }).tap();
		await expect(panel(page)).toHaveCount(0);
		await expect(page.locator(".fo-blocks").getByText("第 30 段。")).toBeInViewport();
		await expect(card(page)).toBeVisible();
		// The keyboard does not come up for it.
		await expect(page.locator(".fo-annotation-card textarea")).not.toBeFocused();
	});
});
