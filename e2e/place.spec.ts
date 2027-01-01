import { readFileSync } from "node:fs";
import { devices, expect, type Page, test } from "@playwright/test";

/*
 * Going on where one stopped reading (packages/place): on this device the
 * document opens there, and of another device it only says so.
 */

const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];
const dists: Record<string, URL> = {
	place: new URL("../packages/place/dist/", import.meta.url),
	glass: new URL("../packages/float-glass/dist/", import.meta.url),
	"": new URL("../packages/folio/dist/", import.meta.url),
};
const glass = process.env.E2E_SKIN === "float-glass";

// biome-ignore lint/suspicious/noExplicitAny: the page's globals
type Globals = any;
const run = <T, A>(page: Page, what: (w: Globals, arg: A) => T, arg?: A) =>
	page.evaluate(
		([source, arg]) =>
			new Function("w", "arg", `return (${source})(w, arg)`)(window, arg),
		[what.toString(), arg] as const,
	) as Promise<Awaited<T>>;

interface Options {
	count?: number;
	/** JavaScript: options of the editor. */
	more?: string;
	css?: string;
}

/** A long document: every tenth block is a heading, b25 is a picture. */
async function open(
	page: Page,
	{ count = 120, more = "", css = "" }: Options = {},
) {
	await page.unrouteAll({ behavior: "ignoreErrors" });
	await page.route("http://folio.test/**", async (route) => {
		const { pathname } = new URL(route.request().url());
		if (pathname === "/late.svg") {
			await new Promise((done) => setTimeout(done, 700));
			return route.fulfill({
				contentType: "image/svg+xml",
				body: '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="500"><rect width="600" height="500" fill="teal"/></svg>',
			});
		}
		const [, dir, file] = pathname.match(/^\/(?:(place|glass)\/)?(.*)$/) ?? [];
		if (file)
			return route.fulfill({
				contentType: file.endsWith(".css") ? "text/css" : "text/javascript",
				body: readFileSync(new URL(file, dists[dir ?? ""])),
			});
		return route.fulfill({
			contentType: "text/html",
			body: `<!doctype html><html lang="zh"${glass ? ' data-skin="float-glass"' : ""}><head><meta charset="utf-8"><link rel="icon" href="data:,"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/place/style.css"><link rel="stylesheet" href="/glass/style.css"><style>body{margin:0}${css}</style></head><body><div id="a" style="height:100vh"></div><script type="module">
import { createEditor } from "/folio.standalone.js";
${glass ? 'import { floatGlass } from "/glass/index.js";' : ""}
import { placePlugin } from "/place/index.js";
const text = (words) => [{ text: words }];
const blocks = Array.from({ length: ${count} }, (_, i) =>
	i === 25 ? { id: "b25", type: "image", props: { src: "http://folio.test/late.svg", alt: "" } }
	: i % 10 === 0 ? { id: "b" + i, type: "heading", props: { level: i ? 2 : 1 }, content: text(i ? "第 " + i / 10 + " 章" : "书名") }
	: { id: "b" + i, type: "paragraph", props: {}, content: text("第 " + i + " 段。" + "山里的路很窄，对面来车时要靠边等。".repeat(6)) });
window.tops = [];
window.changes = 0;
const watch = () => { const s = document.querySelector("[data-scroller]"); if (s) window.tops.push(s.scrollTop); requestAnimationFrame(watch); };
requestAnimationFrame(watch);
window.a = createEditor("#a", { locale: "zh", header: ["settings"], ${glass ? "skin: floatGlass," : ""} plugins: [placePlugin()], defaultBlocks: blocks, storageKey: "book", autosave: false, onChange: () => window.changes++, ${more} });
</script></body></html>`,
		});
	});
	await page.goto("http://folio.test/");
	await page.locator("[data-scroller]").first().waitFor();
}

const placeNow = (page: Page) =>
	run(page, (w) => w.a.getPlace() as { block: string; part: number } | null);
const indexNow = async (page: Page) =>
	Number((await placeNow(page))?.block.slice(1) ?? 0);

/** As a finger or a wheel does it. */
async function readTo(page: Page, block: string) {
	await run(
		page,
		(w, id) => {
			w.a.scrollToBlock(id, "start");
			w.document.querySelector("[data-scroller]").scrollTop += 30;
		},
		block,
	);
	await page.waitForTimeout(100);
	return placeNow(page);
}
const kept = (page: Page) =>
	page.evaluate(() =>
		JSON.parse(localStorage.getItem("yueplace:read") ?? "{}"),
	);
/** What another device says, `later` ms from now. */
const other = (page: Page, block: string, later = 0) =>
	run(
		page,
		(w, [block, later]) => {
			const index = Number(block.slice(1));
			return w.a.storage.merge([
				{
					name: "place/read",
					doc: "book",
					key: "other",
					at: Date.now() + later,
					value: { block, part: 0.2, before: [], index, of: 120 },
				},
			]);
		},
		[block, later] as const,
	);
const hint = (page: Page) => page.locator(".ypl-hint:not([data-leaving])");

test("opens where it was left, and nothing of the beginning is seen", async ({
	page,
}) => {
	await open(page);
	const before = await readTo(page, "b60");
	expect(before?.block).toMatch(/^b(59|60|61)$/);
	// Left at once: without the second that it waits for otherwise.
	await open(page);
	const after = await placeNow(page);
	expect(after?.block).toBe(before?.block);
	expect(after?.part).toBeCloseTo(before?.part ?? 0, 1);
	const tops = await run(page, (w) => w.tops as number[]);
	expect(Math.min(...tops)).toBeGreaterThan(1000);
	// Neither a caret nor a change of the document.
	expect(
		await page.evaluate(() => document.activeElement === document.body),
	).toBe(true);
	expect(await run(page, (w) => w.changes)).toBe(0);
});

/** Where a block is on the screen, and how far the page is scrolled. */
const line = (page: Page) =>
	page.evaluate(
		() => document.querySelector("[data-scroller]")?.scrollTop ?? 0,
	);

test("the very line: between two blocks, and after a little in a tall one", async ({
	page,
}) => {
	const tall = `defaultBlocks: blocks.map((b, i) => i === 42 ? { ...b, content: text("很长的一段。".repeat(900)) } : b)`;
	await open(page, { more: tall });
	const top = (id: string) =>
		page.evaluate((id) => {
			const s = document.querySelector("[data-scroller]") as HTMLElement;
			const block = document.querySelector(`[data-block-id="${id}"]`);
			const free = Number.parseFloat(getComputedStyle(s).scrollPaddingTop) || 0;
			return (
				(block?.getBoundingClientRect().top ?? 0) -
				s.getBoundingClientRect().top +
				s.scrollTop -
				free
			);
		}, id);
	// Just above a heading, where the space before it is; and 8 px into a tall text.
	const heading = await top("b40");
	const text = await top("b42");
	for (const at of [heading - 4, heading - 14, text + 500, text + 508]) {
		await page.evaluate(
			(at) => document.querySelector("[data-scroller]")?.scrollTo(0, at),
			at,
		);
		await page.waitForTimeout(80);
		const was = await line(page);
		await open(page, { more: tall });
		expect(Math.abs((await line(page)) - was), `${at}`).toBeLessThanOrEqual(1.5);
	}
});

test("what was on the screen counts, also after writing and in another width", async ({
	page,
}) => {
	await open(page);
	await readTo(page, "b60");
	await page.waitForTimeout(1200);
	await page.setViewportSize({ width: 700, height: 720 });
	await page.waitForTimeout(200);
	const narrow = await placeNow(page);
	await open(page);
	expect(await placeNow(page)).toMatchObject({ block: narrow?.block });
	// The block at the top goes: nothing is scrolled by it.
	await run(page, (w) =>
		w.a.store.commit(
			w.a.getBlocks().filter(
				({ id }: { id: string }) => id !== w.a.getPlace().block,
			),
		),
	);
	await page.waitForTimeout(100);
	const written = await placeNow(page);
	await expect
		.poll(async () => (await kept(page)).book.block)
		.toBe(written?.block);
});

test("a picture that comes late does not push it away", async ({ page }) => {
	// Chromium would hold the text itself; Safari does not.
	const css = "* { overflow-anchor: none !important }";
	await open(page, { css });
	await page.waitForTimeout(1000);
	const before = await readTo(page, "b40");
	await open(page, { css });
	expect((await placeNow(page))?.block).toBe(before?.block);
	await page.waitForFunction(
		() => (document.querySelector("img")?.naturalHeight ?? 0) > 0,
	);
	await page.waitForTimeout(300);
	const after = await placeNow(page);
	expect(after?.block).toBe(before?.block);
	expect(after?.part).toBeCloseTo(before?.part ?? 0, 1);
});

test("who scrolls is not pulled back by a late picture", async ({ page }) => {
	await open(page);
	await readTo(page, "b40");
	await open(page);
	await page.mouse.move(400, 300);
	await page.mouse.wheel(0, 2500);
	await page.waitForTimeout(150);
	const at = await indexNow(page);
	expect(at).toBeGreaterThan(44);
	await page.waitForTimeout(1200);
	expect(Math.abs((await indexNow(page)) - at)).toBeLessThan(3);
});

test("left right after scrolling, as the page is taken down", async ({
	page,
}) => {
	await open(page);
	await page.evaluate(() => {
		const s = document.querySelector("[data-scroller]") as HTMLElement;
		s.scrollTop = 3210;
	});
	await page.waitForTimeout(60);
	const place = await placeNow(page);
	// Like an app that has begun to take the page apart.
	await run(page, (w) => {
		w.document.querySelector(".fo-blocks").style.paddingTop = "40px";
		w.a.destroy();
	});
	const { block, part } = (await kept(page)).book;
	expect(block).toBe(place?.block);
	expect(part).toBeCloseTo(place?.part ?? 0, 3);
});

test("nor after a few pixels, as with a scrollbar that only scrolls", async ({
	page,
}) => {
	await open(page);
	await readTo(page, "b40");
	await open(page);
	const from = await line(page);
	await page.evaluate(() =>
		document.querySelector("[data-scroller]")?.scrollBy(0, 12),
	);
	await page.waitForTimeout(300);
	expect((await line(page)) - from).toBeCloseTo(12, 0);
});

test("back at the beginning there is nothing to remember", async ({ page }) => {
	await open(page);
	await readTo(page, "b60");
	await expect.poll(async () => (await kept(page)).book?.block).toMatch(/^b/);
	await page.evaluate(() =>
		document.querySelector("[data-scroller]")?.scrollTo(0, 0),
	);
	await expect.poll(async () => (await kept(page)).book).toBeUndefined();
	await open(page);
	expect(await placeNow(page)).toBeNull();
});

test("a document of little more than a screen is not remembered", async ({
	page,
}) => {
	await open(page, { count: 9, css: "#a { height: 560px !important }" });
	const [share, top] = await page.evaluate(() => {
		const s = document.querySelector("[data-scroller]") as HTMLElement;
		// As high as makes it a little more than a screen, whatever the look.
		const host = document.querySelector("#a") as HTMLElement;
		host.style.setProperty("height", `${s.scrollHeight / 1.15}px`, "important");
		s.scrollTop = 40;
		return [s.scrollHeight / s.clientHeight, s.scrollTop];
	});
	expect(share).toBeLessThan(1.5);
	expect(top).toBeGreaterThan(0);
	await page.waitForTimeout(1300);
	expect((await kept(page)).book).toBeUndefined();
});

test("the host goes where it wants to, and nothing else is offered then", async ({
	page,
}) => {
	await open(page);
	await readTo(page, "b90");
	await other(page, "b50", 60_000);
	await open(page, {
		more: 'onReady: (api) => api.scrollToBlock("b15", "start")',
	});
	await page.waitForTimeout(900);
	expect(await indexNow(page)).toBeLessThan(17);
	await expect(hint(page)).toHaveCount(0);
});

test("a document that comes later opens there too", async ({ page }) => {
	await open(page);
	const before = await readTo(page, "b60");
	await open(page, {
		more: 'defaultBlocks: [], onReady: (api) => setTimeout(() => api.setBlocks(blocks, { history: false }), 200)',
	});
	await expect
		.poll(async () => (await placeNow(page))?.block)
		.toBe(before?.block);
});

for (const mode of ["preview", "source", "split"] as const)
	test(`the same place in the ${mode}`, async ({ page }) => {
		await open(page);
		const before = await readTo(page, "b60");
		await open(page, { more: `mode: "${mode}"` });
		await expect
			.poll(async () =>
				Math.abs(
					(await indexNow(page)) - Number(before?.block.slice(1)),
				),
			)
			.toBeLessThan(2);
	});

test("in a very long document, of which only a part is drawn", async ({
	page,
}) => {
	const long = { count: 4000, more: 'virtualize: "on"' };
	await open(page, long);
	await page.locator(".fo-blocks-virtual").waitFor();
	await readTo(page, "b3000");
	const top = () =>
		page
			.locator('[data-block-id="b3001"]')
			.evaluate((block) => block.getBoundingClientRect().top);
	const before = await top();
	await open(page, long);
	// Its heights are estimates at first: it must end at the same line.
	await page.waitForTimeout(1000);
	expect(Math.abs((await top()) - before)).toBeLessThan(4);
});

test("loaded again and again, a long document stays at the same line", async ({
	page,
}) => {
	// Its rows have very different heights, and none is known at first.
	const long = { count: 700, css: ".fo-blk-heading{padding-bottom:120px}" };
	await open(page, long);
	await page.locator(".fo-blocks-virtual").waitFor();
	await readTo(page, "b431");
	await page.waitForTimeout(1200);
	const top = () =>
		page
			.locator('[data-block-id="b432"]')
			.evaluate((block) => block.getBoundingClientRect().top);
	const [before, was] = [await top(), await kept(page)];
	for (let i = 0; i < 3; i++) {
		await open(page, long);
		await page.waitForTimeout(700);
		expect(Math.abs((await top()) - before), `time ${i}`).toBeLessThan(2);
		// What moves by itself is not somebody who reads.
		expect(await kept(page)).toEqual(was);
	}
	// Once it is there, it was nowhere else.
	const tops = (await run(page, (w) => w.tops as number[])).filter(
		(top) => top > 0,
	);
	expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(2000);
	// And it is let go for who scrolls.
	await page.mouse.move(300, 300);
	await page.mouse.wheel(0, 900);
	await page.waitForTimeout(1300);
	expect(await indexNow(page)).toBeGreaterThan(432);
	expect(await kept(page)).not.toEqual(was);
});

test("a document that gets long while it is read stays where it is", async ({
	page,
}) => {
	await open(page, { count: 290 });
	await expect(page.locator(".fo-blocks-virtual")).toHaveCount(0);
	await readTo(page, "b200");
	await page.waitForTimeout(300);
	const top = () =>
		page
			.locator('[data-block-id="b201"]')
			.evaluate((block) => block.getBoundingClientRect().top);
	const before = await top();
	await run(page, (w) => {
		const more = Array.from({ length: 30 }, (_, i) => ({
			id: `n${i}`,
			type: "paragraph",
			props: {},
			content: [{ text: `新的 ${i}` }],
		}));
		const blocks = w.a.getBlocks();
		w.a.setBlocks([...blocks.slice(0, 5), ...more, ...blocks.slice(5)]);
	});
	await page.locator(".fo-blocks-virtual").waitFor();
	await page.waitForTimeout(500);
	expect(Math.abs((await top()) - before)).toBeLessThan(3);
});

test("the host goes to a block near by: it is not pulled back", async ({
	page,
}) => {
	await open(page);
	await readTo(page, "b40");
	await open(page, {
		more: 'onReady: (api) => setTimeout(() => api.scrollToBlock("b42", "start"), 50)',
	});
	await page.waitForTimeout(1200);
	expect([41, 42]).toContain(await indexNow(page));
});

test.describe("another device", () => {
	test("has read on: it says so, and goes there when it is pressed", async ({
		page,
	}) => {
		await open(page);
		await readTo(page, "b20");
		await other(page, "b72", 60_000);
		await open(page);
		await expect(hint(page)).toHaveText("另一台设备读到「第 7 章」去那里");
		// By itself it does not move.
		expect(Math.abs((await indexNow(page)) - 20)).toBeLessThan(2);
		await hint(page).click();
		await expect.poll(() => placeNow(page)).toMatchObject({ block: "b72" });
		await expect(page.locator(".ypl-hint")).toHaveCount(0);
		// Read here now, and later than there: it is not said again.
		await page.waitForTimeout(1200);
		await other(page, "b72", -5000);
		await open(page);
		expect((await placeNow(page))?.block).toBe("b72");
		await page.waitForTimeout(800);
		await expect(hint(page)).toHaveCount(0);
	});

	test("is heard of a little after the document was opened", async ({
		page,
	}) => {
		await open(page);
		await page.waitForTimeout(500);
		await other(page, "b45");
		await expect(hint(page)).toBeVisible();
		await expect(hint(page)).toContainText("第 4 章");
		// Who reads on does not need it.
		await page.mouse.move(400, 300);
		await page.mouse.wheel(0, 1600);
		await expect(hint(page)).toHaveCount(0);
	});

	test("is told where this one is, when it is left", async ({ page }) => {
		await open(page);
		const place = await readTo(page, "b60");
		await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
		const records = () =>
			run(page, (w) => w.a.storage.records({ name: "place/read" }));
		await expect.poll(async () => (await records()).length).toBe(1);
		const [record] = await records();
		expect(record).toMatchObject({
			doc: "book",
			value: { block: place?.block, of: 120 },
		});
		// Nothing about the device but a random name.
		expect(record.key).toMatch(/^[0-9a-f]{16}$/);
	});
});

test("the settings: nothing leaves this device, or nothing is kept", async ({
	page,
}) => {
	await open(page);
	await readTo(page, "b60");
	await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
	const shared = () =>
		run(page, async (w) =>
			(await w.a.storage.records({ name: "place/read" })).filter(
				({ value }: { value: unknown }) => value,
			),
		);
	await expect.poll(async () => (await shared()).length).toBe(1);

	await page.getByRole("button", { name: "显示设置" }).first().click();
	const row = page.getByRole("group", { name: "记住读到哪里" });
	await row.scrollIntoViewIfNeeded();
	await expect(row.getByRole("button", { pressed: true })).toHaveText(
		"所有设备",
	);
	await row.getByRole("button", { name: "这台设备" }).click();
	await expect.poll(async () => (await shared()).length).toBe(0);
	expect((await kept(page)).book.block).toMatch(/^b/);
	await row.getByRole("button", { name: "关闭" }).click();
	await expect.poll(async () => (await kept(page)).book).toBeUndefined();

	await page.keyboard.press("Escape");
	await readTo(page, "b80");
	await page.waitForTimeout(1300);
	expect((await kept(page)).book).toBeUndefined();
	await open(page);
	expect(await placeNow(page)).toBeNull();
});

test.describe("on a phone", () => {
	test.use(phone);
	test("the hint is for a finger, and leaves the keyboard alone", async ({
		page,
	}) => {
		await open(page);
		await other(page, "b72", 60_000);
		await open(page);
		await expect(hint(page)).toBeVisible();
		// It grows as it comes.
		await expect
			.poll(async () => (await hint(page).boundingBox())?.height)
			.toBeGreaterThanOrEqual(44);
		const box = await hint(page).boundingBox();
		expect(box?.x).toBeGreaterThanOrEqual(8);
		expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390 - 8);
		await hint(page).tap();
		await expect.poll(() => placeNow(page)).toMatchObject({ block: "b72" });
		expect(
			await page.evaluate(
				() =>
					document.activeElement?.closest("[contenteditable='true']") === null,
			),
		).toBe(true);
	});
});
