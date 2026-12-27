import { readFileSync } from "node:fs";
import { devices, expect, type Page, test } from "@playwright/test";

/*
 * Marks in the text (packages/agent), as a host would use them: with the
 * keyboard, by pointing, and what becomes of them when the text changes.
 */

const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];
const dists: Record<string, URL> = {
	agent: new URL("../packages/agent/dist/", import.meta.url),
	"": new URL("../packages/folio/dist/", import.meta.url),
};

const TEXT = `# Plan

The first sentence. The second one is longer. The third.

Another paragraph here.

| a | b |
| - | - |
| one | two |
| three | four |

Last words.
`;

async function open(page: Page, options = "{}", agent = "{ store }") {
	await page.route("http://folio.test/**", (route) => {
		const [, dir, file] =
			new URL(route.request().url()).pathname.match(/^\/(?:(agent)\/)?(.*)$/) ?? [];
		if (!file)
			return route.fulfill({
				contentType: "text/html",
				body: `<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/agent/style.css"></head><body style="margin:0"><div id="a" style="height:100vh"></div><script type="module">
import { createEditor } from "/folio.standalone.js";
import { createAgent } from "/agent/index.js";
const kept = new Map(JSON.parse(sessionStorage.kept ?? "[]"));
const write = () => { sessionStorage.kept = JSON.stringify([...kept]); };
const store = {
	load: async () => [...kept.values()],
	put: async (_, marks) => { for (const mark of marks) kept.set(mark.id, mark); write(); },
	remove: async (_, ids) => { for (const id of ids) kept.delete(id); write(); },
};
window.kept = kept;
window.agent = createAgent(${agent});
const saved = sessionStorage.doc && JSON.parse(sessionStorage.doc);
window.a = createEditor("#a", { locale: "zh", versions: false, settings: { outline: false, width: "narrow" }, ...(saved ? { defaultBlocks: saved } : { defaultValue: ${JSON.stringify(TEXT)} }), plugins: [window.agent], onChange: (c, e) => { sessionStorage.doc = JSON.stringify(e.getBlocks()); }, ...(${options}) });
sessionStorage.doc = JSON.stringify(window.a.getBlocks());
</script></body></html>`,
			});
		return route.fulfill({
			contentType: file.endsWith(".css") ? "text/css" : "text/javascript",
			body: readFileSync(new URL(file, dists[dir ?? ""])),
		});
	});
	await page.goto("http://folio.test/");
	await page.locator(".fo-blocks .fo-blk").first().waitFor();
}

// biome-ignore lint/suspicious/noExplicitAny: the page's globals
const run = <T>(page: Page, fn: (w: any, arg?: any) => T, arg?: unknown) =>
	page.evaluate(`(${fn.toString()})(window, ${JSON.stringify(arg)})`) as Promise<T>;
const rich = (page: Page, index: number) =>
	page.locator(".fo-blocks > .fo-blk > .fo-blk-body > .fo-tb > [data-rich]").nth(index);
const badge = (page: Page, label: string) =>
	page.locator(".fo-annotations > button", { hasText: label });
const field = (page: Page) => page.locator(".fo-annotation-card textarea");
const level = (page: Page) => page.locator(".ya-level");
/** `[no, quotes, note]` of each. */
const marks = (page: Page) =>
	run(page, (w) =>
		w.agent
			.getMarks(w.a)
			// biome-ignore lint/suspicious/noExplicitAny: as they are
			.map((m: any) => [m.no, m.parts.map((p: any) => (p.lost ? "lost" : p.quote)).join(" | "), m.note ?? ""]),
	);
const markdown = (page: Page) => run(page, (w) => w.a.getMarkdown() as string);
const undoStack = (page: Page) => run(page, (w) => w.a.store.state.canUndo as boolean);

const engine = (page: Page) => page.context().browser()?.browserType().name();
/** Of the line. Home only scrolls in Safari on a Mac. */
const toStart = (page: Page) =>
	page.keyboard.press(engine(page) === "webkit" ? "Meta+ArrowLeft" : "Home");
/** Selects from one offset to another with the keyboard. */
async function select(page: Page, index: number, from: number, to: number) {
	await rich(page, index).click();
	await toStart(page);
	for (let i = 0; i < from; i++) await page.keyboard.press("ArrowRight");
	for (let i = from; i < to; i++) await page.keyboard.press("Shift+ArrowRight");
}
const press = (page: Page) => page.keyboard.press("ControlOrMeta+Shift+m");

test.describe("on a computer", () => {
	test.use({ viewport: { width: 1300, height: 900 } });

	test("select, mark, write: the caret is in the card already, Enter keeps it", async ({ page }) => {
		await open(page);
		const before = await markdown(page);
		const last = await rich(page, 3).boundingBox();
		await select(page, 1, 4, 9);
		await press(page);
		await expect(field(page)).toBeFocused();
		await expect(level(page)).toHaveText("这几个字");
		await page.keyboard.type("Shorter");
		await page.keyboard.press("Shift+Enter");
		await page.keyboard.type("please");
		await page.keyboard.press("Enter");
		await expect(field(page)).toHaveCount(0);
		expect(await marks(page)).toEqual([[1, "first", "Shorter\nplease"]]);
		// What was said stays beside the text, and opens it again.
		const small = page.locator(".ya-small");
		await expect(small).toContainText("Shorter");
		await small.click();
		await expect(field(page)).toHaveValue("Shorter\nplease");
		await badge(page, "1").click();
		await expect(field(page)).toHaveCount(0);
		// Marks are not in the document, nor in what can be undone.
		expect(await markdown(page)).toBe(before);
		expect(await undoStack(page)).toBe(false);
		expect(await rich(page, 3).boundingBox()).toEqual(last);
	});

	test("the button is on the toolbar and beside a selection", async ({ page }) => {
		await open(page);
		await expect(page.locator('.fo-format-toolbar [title^="标记"]')).toBeVisible();
		await select(page, 1, 0, 3);
		await page.locator('.fo-inline-toolbar [title^="标记"]').click();
		await expect(field(page)).toBeFocused();
		expect(await marks(page)).toEqual([[1, "The", ""]]);
	});

	test("another range keeps the words and the caret", async ({ page }) => {
		await open(page);
		await select(page, 1, 4, 9);
		await press(page);
		await page.keyboard.type("abc");
		await page.keyboard.press("ArrowLeft");
		const names: string[] = [];
		const step = async (label: string) => {
			const button = page.locator(`.ya-range [aria-label="${label}"]`);
			names.length = 0;
			while ((await button.getAttribute("aria-disabled")) !== "true") {
				await button.click();
				names.push(await level(page).innerText());
			}
		};
		await step("范围大一点");
		// The section is everything there is, and is not offered twice.
		expect(names).toEqual(["这一句", "这一段", "全文"]);
		await expect(field(page)).toBeFocused();
		await page.keyboard.type("X");
		await expect(field(page)).toHaveValue("abXc");
		await step("范围小一点");
		await expect(level(page)).toHaveText("这几个字");
		expect((await marks(page))[0][1]).toBe("first");
	});

	test("Escape takes back one with nothing written, and keeps the others", async ({ page }) => {
		await open(page);
		await select(page, 1, 4, 9);
		await press(page);
		await expect(field(page)).toBeFocused();
		await page.keyboard.press("Escape");
		expect(await marks(page)).toEqual([]);
		// The words are selected as they were.
		expect(await run(page, () => String(getSelection()))).toBe("first");
		await press(page);
		await page.keyboard.type("half");
		await rich(page, 3).click();
		await page.keyboard.type("!");
		expect((await marks(page))[0][2]).toBe("half");
		await badge(page, "1").click();
		await page.keyboard.press("Escape");
		expect(await marks(page)).toHaveLength(1);
	});

	test("lines: that of the open card, or all of them when that is wanted", async ({ page }) => {
		await open(page);
		await run(page, (w) => {
			const [, one, two] = w.a.getBlocks();
			w.agent.addMark(w.a, [{ kind: "text", block: one.id, from: 0, to: 3 }], "a");
			w.agent.addMark(w.a, [{ kind: "text", block: two.id, from: 0, to: 7 }], "b");
		});
		const lines = page.locator(".fo-review-ties path.is-annotation");
		const seen = () =>
			lines.evaluateAll((all) => all.map((line) => getComputedStyle(line).strokeOpacity !== "0"));
		await expect.poll(seen).toEqual([false, false]);
		// Only looking: the mouse on a card or a number shows its line.
		await badge(page, "1").hover();
		await expect.poll(seen).toEqual([true, false]);
		await page.locator(".fo-review-beside .fo-annotation-card").nth(1).hover();
		await expect.poll(seen).toEqual([false, true]);
		await page.mouse.move(5, 5);
		await expect.poll(seen).toEqual([false, false]);
		await badge(page, "2").click();
		await expect.poll(seen).toEqual([false, true]);
		await badge(page, "2").click();
		await page.mouse.move(5, 5);
		await expect.poll(seen).toEqual([false, false]);
		await run(page, (w) => w.agent.setLines("all"));
		await expect.poll(seen).toEqual([true, true]);
		await run(page, (w) => w.agent.setLines("current"));
		await expect.poll(seen).toEqual([false, false]);
	});

	test("another place belongs to it as well", async ({ page }) => {
		await open(page);
		await select(page, 1, 4, 9);
		await press(page);
		await page.keyboard.type("the same words");
		await select(page, 3, 0, 4);
		await page.locator(".ya-add").click();
		expect(await marks(page)).toEqual([[1, "first | Last", "the same words"]]);
		await expect(field(page)).toBeFocused();
		await expect(level(page)).toHaveText("这 2 处");
	});

	test("removing it can be taken back", async ({ page }) => {
		await open(page);
		await select(page, 1, 4, 9);
		await press(page);
		await page.keyboard.type("note");
		await page.locator('.ya-tools [aria-label="去掉"]').click();
		expect(await marks(page)).toEqual([]);
		await page.locator(".ya-notice button").click();
		expect(await marks(page)).toEqual([[1, "first", "note"]]);
		await expect(badge(page, "1")).toBeVisible();
	});

	test("it goes along with the text, and says so when its words are gone", async ({ page }) => {
		await open(page);
		await select(page, 1, 20, 45);
		await press(page);
		await page.keyboard.type("note");
		await page.keyboard.press("Enter");
		const words = "The second one is longer.";
		expect((await marks(page))[0][1]).toBe(words);
		await rich(page, 1).click();
		await toStart(page);
		await page.keyboard.type("Well. ");
		expect((await marks(page))[0][1]).toBe(words);
		// Split in front of it, and joined again.
		for (let i = 0; i < 19; i++) await page.keyboard.press("ArrowRight");
		await page.keyboard.press("Enter");
		expect((await marks(page))[0][1]).toContain("second one");
		await page.keyboard.press("Backspace");
		expect((await marks(page))[0][1]).toContain("second one");
		await run(page, (w) => {
			const block = w.a.getBlocks()[1];
			w.a.updateBlocks([block.id], { content: [{ text: "Something else entirely" }] });
		});
		expect((await marks(page))[0][1]).toBe("lost");
		await expect(badge(page, "1")).toHaveAttribute("data-look", "none");
		await badge(page, "1").click();
		await expect(page.locator(".ya-card")).toContainText("原来的字改过了");
		await expect(page.locator(".ya-card")).toContainText("second one");
		await page.keyboard.press("Escape");
		await rich(page, 3).click();
		await page.keyboard.press("ControlOrMeta+z");
		await expect.poll(async () => (await marks(page))[0][1]).toContain("second one");
	});

	test("pointing: a sentence, its paragraph, and off again", async ({ page }) => {
		await open(page);
		const before = await markdown(page);
		await page.locator('.fo-format-toolbar [title^="标记"]').click();
		const bar = page.locator('.ya-bar[role="toolbar"]');
		await expect(bar).toContainText("点一句就标上");
		const at = { position: { x: 30, y: 12 } };
		await rich(page, 1).click(at);
		expect(await marks(page)).toEqual([[1, "The first sentence.", ""]]);
		await rich(page, 1).click(at);
		expect((await marks(page))[0][1]).toBe("The first sentence. The second one is longer. The third.");
		await rich(page, 1).click(at);
		expect(await marks(page)).toEqual([]);
		await rich(page, 1).click(at);
		await rich(page, 2).click(at);
		await page.locator('[data-cell="1:1"]').click();
		await expect(bar).toContainText("标了 3 处");
		await page.keyboard.type("nothing");
		await bar.locator('[aria-label="撤回上一处"]').click();
		await expect(bar).toContainText("标了 2 处");
		await expect(field(page)).toHaveCount(0);
		await page.keyboard.press("Escape");
		await expect(bar).toHaveCount(0);
		expect(await marks(page)).toHaveLength(2);
		expect(await markdown(page)).toBe(before);
	});

	test("they are there again when the document is opened again", async ({ page }) => {
		await open(page);
		await select(page, 1, 4, 9);
		await press(page);
		await page.keyboard.type("later");
		await page.keyboard.press("Enter");
		await rich(page, 1).click();
		await toStart(page);
		await page.keyboard.type("So: ");
		await page.reload();
		await expect(badge(page, "1")).toBeVisible();
		expect(await marks(page)).toEqual([[1, "first", "later"]]);
		// A number is given once.
		await select(page, 3, 0, 4);
		await press(page);
		expect((await marks(page)).map(([no]: [number]) => no)).toEqual([1, 2]);
	});

	test("an input method keeps its Enter", async ({ page, browserName }) => {
		test.skip(browserName !== "chromium", "only its protocol can compose");
		await open(page);
		await select(page, 1, 4, 9);
		await press(page);
		const client = await page.context().newCDPSession(page);
		await client.send("Input.imeSetComposition", { text: "duan", selectionStart: 4, selectionEnd: 4 });
		await field(page).dispatchEvent("keydown", { key: "Enter", keyCode: 229, isComposing: true });
		await expect(field(page)).toBeFocused();
		await run(page, (w) => w.agent.addMark(w.a, [{ kind: "block", block: w.a.getBlocks()[4].id }], "x"));
		await client.send("Input.insertText", { text: "短一点" });
		await expect(field(page)).toHaveValue("短一点");
		await page.keyboard.press("Enter");
		expect((await marks(page))[0][2]).toBe("短一点");
	});

	test("a lost one is put somewhere else, or removed and taken back", async ({ page }) => {
		await open(page);
		await select(page, 1, 4, 9);
		await press(page);
		await page.keyboard.type("note");
		await page.keyboard.press("Enter");
		await run(page, (w) => w.a.updateBlocks([w.a.getBlocks()[1].id], { content: [{ text: "Else." }] }));
		await badge(page, "1").click();
		await page.locator(".ya-remove").click();
		expect(await marks(page)).toEqual([]);
		await page.locator(".ya-notice button").click();
		expect(await marks(page)).toEqual([[1, "lost", "note"]]);
		await badge(page, "1").click();
		await page.locator(".ya-card .ya-main:visible").click();
		await expect(page.locator('.ya-bar[role="toolbar"] button:visible')).toHaveCount(1);
		await rich(page, 2).click({ position: { x: 30, y: 12 } });
		expect(await marks(page)).toEqual([[1, "Another paragraph here.", "note"]]);
		await expect(page.locator(".ya-card")).toBeVisible();
	});

	test("many lines are scrolled, and the text stays where it is", async ({ page }) => {
		await open(page);
		const last = await rich(page, 3).boundingBox();
		await select(page, 1, 4, 9);
		await press(page);
		for (let i = 0; i < 9; i++) {
			await page.keyboard.type(`line ${i}`);
			await page.keyboard.press("Shift+Enter");
		}
		const [seen, all] = await field(page).evaluate((el) => [el.clientHeight, el.scrollHeight]);
		expect(all).toBeGreaterThan(seen);
		expect(seen).toBeLessThan(140);
		expect(await rich(page, 3).boundingBox()).toEqual(last);
	});

	test("in a window that gets narrow, the card goes on at the bottom", async ({ page }) => {
		await open(page);
		await select(page, 1, 4, 9);
		await press(page);
		await page.keyboard.type("half");
		await page.setViewportSize({ width: 700, height: 900 });
		await expect(page.locator('.ya-card[data-where="below"]')).toBeVisible();
		await expect(field(page)).toBeFocused();
		await page.keyboard.type(" and half");
		await expect(field(page)).toHaveValue("half and half");
		const card = await page.locator(".fo-annotation-card").boundingBox();
		for (const bar of await page.locator(".fo-statusbar, .fo-format-toolbar").all()) {
			const box = await bar.boundingBox();
			if (!card || !box || box.y < 450) continue;
			expect(card.y + card.height).toBeLessThanOrEqual(box.y);
		}
	});

	test("read-only: to look at, not to add", async ({ page }) => {
		await open(page);
		await select(page, 1, 4, 9);
		await press(page);
		await page.keyboard.type("note");
		await page.keyboard.press("Enter");
		await run(page, (w) => w.a.update({ readOnly: true }));
		await badge(page, "1").click();
		await expect(page.locator(".ya-card")).toContainText("note");
		await expect(field(page)).toHaveCount(0);
		expect(await run(page, (w) => w.agent.addMark(w.a, [{ kind: "block", block: w.a.getBlocks()[0].id }]))).toBeNull();
	});
});

test.describe("on a phone", () => {
	test.use({ ...phone });

	test("tap by tap, then a card at the bottom", async ({ page }) => {
		await open(page, "{ toolbar: false }");
		await run(page, (w) => w.agent.setPicking(w.a, true));
		await rich(page, 1).tap({ position: { x: 30, y: 12 } });
		await expect(badge(page, "1")).toBeVisible();
		expect(await run(page, () => document.activeElement?.tagName)).toBe("BODY");
		await page.locator('.ya-bar[role="toolbar"] button', { hasText: "完成" }).tap();
		await badge(page, "1").tap();
		const card = page.locator(".fo-annotation-controls .ya-card");
		await expect(card).toBeVisible();
		const box = await card.boundingBox();
		expect((box?.x ?? 0) + (box?.width ?? 999)).toBeLessThanOrEqual(390);
		// Not before one wants to write: the keyboard would come up.
		await expect(field(page)).not.toBeFocused();
		await field(page).tap();
		await page.keyboard.type("短一点");
		expect(
			await field(page).evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize)),
		).toBeGreaterThanOrEqual(16);
		for (const button of await card.locator("button:visible").all()) {
			const size = await button.evaluate((el) => {
				const after = [getComputedStyle(el, "::before"), getComputedStyle(el, "::after")];
				const box = el.getBoundingClientRect();
				const reach = Math.max(0, ...after.map((s) => (s.content === "none" ? 0 : -Number.parseFloat(s.top) || 0)));
				return Math.min(box.height + 2 * reach, box.width + 2 * reach);
			});
			expect(size).toBeGreaterThanOrEqual(40);
		}
		await card.getByRole("button", { name: "记下" }).tap();
		await expect(card).toHaveCount(0);
		expect((await marks(page))[0][2]).toBe("短一点");
	});
});
