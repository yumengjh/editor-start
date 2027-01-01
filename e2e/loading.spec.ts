import { existsSync, readFileSync } from "node:fs";
import { devices, expect, type Page, test } from "@playwright/test";

/*
 * What is seen while the editor, and the conversation of the assistant, are
 * fetched. What it looks like was judged by eye; here: when it is there, that
 * the editor takes over, and that nothing of it stays.
 */

const layer = (page: Page) => page.locator("[data-yumg-loading]");
/** The last of the three that it is drawn with. */
const caret = (page: Page) => layer(page).locator("> div").nth(1).locator("> div").last();
const star = (page: Page) => page.locator(".ya-loading");
const blocks = (page: Page) => page.locator(".fo-blocks > .fo-blk");
const SCRIPTS = /\/assets\/.*\.js/;
const CHAT = /\/assets\/side-.*\.js/;

/** Holds back what is asked for until it is let go. */
async function hold(page: Page, what: RegExp) {
	let release = () => {};
	const held = new Promise<void>((done) => {
		release = done;
	});
	await page.route(what, async (route) => {
		await held;
		// The page may be gone by then.
		await route.continue().catch(() => {});
	});
	return release;
}

function errorsOf(page: Page) {
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	page.on("console", (message) => {
		// Safari's engine says that of the site's report-only policy every time.
		if (message.type() === "error" && !/Content Security/.test(message.text()))
			errors.push(message.text());
	});
	return errors;
}

/** The editor is there, and nothing is left over it. */
async function expectDone(page: Page) {
	await expect(blocks(page).first()).toBeVisible();
	await expect(layer(page)).toHaveCount(0, { timeout: 8_000 });
}

for (const [name, look] of [
	["a wide page", { viewport: { width: 1200, height: 760 } }],
	["a phone", devices["Pixel 7"]],
	["reduced motion", { reducedMotion: "reduce" }],
] as const)
	test(`${name}: two lines are written before the editor's code is there, and make way`, async ({
		browser,
	}) => {
		const page = await browser.newPage(look);
		const errors = errorsOf(page);
		const release = await hold(page, SCRIPTS);
		await page.goto("/", { waitUntil: "commit" });
		await expect(layer(page)).toBeVisible();
		const [over, place] = await Promise.all(
			[layer(page), page.locator(".app-editor")].map((each) =>
				each.boundingBox(),
			),
		);
		expect(over).toEqual(place);
		// It takes long: it is said in words too.
		await expect(layer(page)).toContainText("正在加载编辑器");
		await expect(layer(page).locator("> div").last()).toHaveCSS("opacity", "1", {
			timeout: 8_000,
		});
		release();
		await expect(blocks(page).first()).toBeVisible();
		// What goes on over the editor is not in the way.
		await blocks(page).first().click();
		await expectDone(page);
		expect(errors).toEqual([]);
		await page.close();
	});

test("a quick editor is there without anything before it", async ({ page }) => {
	await page.addInitScript(() => {
		new MutationObserver(() => {
			if (document.querySelector("[data-yumg-loading]"))
				document.documentElement.dataset.seen = "";
		}).observe(document, { childList: true, subtree: true });
	});
	await page.goto("/");
	await blocks(page).first().waitFor();
	const took = await page.evaluate(() => performance.now());
	await page.waitForTimeout(500);
	test.skip(took > 250, "not quick here");
	expect(await page.evaluate(() => document.documentElement.dataset.seen)).toBe(
		undefined,
	);
});

test("the caret writes while nothing but the page is there", async ({
	page,
}) => {
	const release = await hold(page, SCRIPTS);
	await page.goto("/", { waitUntil: "commit" });
	await expect(layer(page)).toBeVisible();
	// Safari draws no frame at all where it finds the page empty.
	await page.evaluate(() => {
		let frames = 0;
		const count = () => {
			document.documentElement.dataset.frames = String(++frames);
			requestAnimationFrame(count);
		};
		count();
	});
	const places = new Set<number>();
	for (let i = 0; i < 6; i++) {
		const { x } = (await caret(page).boundingBox())!;
		places.add(Math.round(x));
		await page.waitForTimeout(150);
	}
	expect(places.size).toBeGreaterThan(3);
	const frames = await page.evaluate(
		() => document.documentElement.dataset.frames,
	);
	expect(Number(frames)).toBeGreaterThan(10);
	release();
	await expectDone(page);
});

test("the caret goes to the end of the title, and makes way for a press", async ({
	page,
}) => {
	const release = await hold(page, SCRIPTS);
	await page.goto("/", { waitUntil: "commit" });
	await expect(layer(page)).toBeVisible();
	release();
	const title = blocks(page).first().locator("[data-rich]");
	await title.waitFor();
	const end = () =>
		title.evaluate((element) => {
			const range = document.createRange();
			range.selectNodeContents(element);
			const { right, top, bottom } = range.getBoundingClientRect();
			return { right, middle: (top + bottom) / 2 };
		});
	const expectThere = () =>
		expect(async () => {
			const [box, to] = [(await caret(page).boundingBox())!, await end()];
			expect(Math.abs(box.x - to.right)).toBeLessThan(1);
			expect(Math.abs(box.y + box.height / 2 - to.middle)).toBeLessThan(1);
		}).toPass({ timeout: 2_000 });
	await expectThere();
	// Something makes the text move: it stays behind it.
	await page.evaluate(() => {
		document.querySelector<HTMLElement>(".fo-blocks")!.style.translate =
			"37px 21px";
	});
	await expectThere();
	const began = Date.now();
	await blocks(page).nth(1).click();
	await expect(layer(page)).toHaveCount(0);
	expect(Date.now() - began).toBeLessThan(1_500);
});

test("a font that comes late is waited for: the text does not jump", async ({
	page,
}) => {
	const scripts = await hold(page, SCRIPTS);
	const fonts = await hold(page, /\.woff2/);
	const asked = page.waitForRequest(/\.woff2/);
	await page.goto("/", { waitUntil: "commit" });
	await expect(layer(page)).toBeVisible();
	scripts();
	// There are emoji in the text of the demo.
	await asked;
	const paper = layer(page).locator("> div").first();
	await page.waitForTimeout(600);
	await expect(paper).toHaveCSS("opacity", "1");
	fonts();
	await expect(paper).toHaveCSS("opacity", "0", { timeout: 1_500 });
	await expectDone(page);
});

test("a font that does not come is not waited for longer than 1 s", async ({
	page,
}) => {
	const scripts = await hold(page, SCRIPTS);
	await page.route(/\.woff2/, () => {});
	await page.goto("/", { waitUntil: "commit" });
	await expect(layer(page)).toBeVisible();
	scripts();
	await expect(blocks(page).first()).toBeVisible();
	await expect(layer(page).locator("> div").first()).toHaveCSS("opacity", "0", {
		timeout: 3_000,
	});
});

/** The draft is read slowly: then the editor itself waits. */
const slowDraft = (page: Page) =>
	page.addInitScript(() => {
		const open = IDBFactory.prototype.open;
		IDBFactory.prototype.open = function (...args) {
			const request = open.apply(this, args);
			const made: Record<string, unknown> = {};
			// What the editor listens with is only told later.
			for (const name of ["onsuccess"])
				Object.defineProperty(request, name, {
					get: () => made[name],
					set(listener: (event: Event) => void) {
						made[name] = listener;
						request.addEventListener("success", (event) =>
							setTimeout(() => listener.call(request, event), 1500),
						);
					},
				});
			return request;
		};
	});

test("while a draft is read the plugin is asked by the editor", async ({
	page,
}) => {
	const errors = errorsOf(page);
	await slowDraft(page);
	// Without the script in the page nothing began before.
	await page.route("/", async (route) => {
		const response = await route.fetch();
		const text = await response.text();
		const cut = text.replace(
			/<script>(?:(?!<\/script>)[\s\S])*yumg\.loading[\s\S]*?<\/script>/,
			"",
		);
		expect(cut.length).toBeLessThan(text.length);
		await route.fulfill({ response, body: cut });
	});
	await page.goto("/");
	await expect(layer(page)).toBeVisible();
	// Drawn for the eyes; said to everybody else.
	await expect(layer(page)).toHaveAttribute("aria-hidden", "true");
	await expect(page.locator(".folio-loading output")).toHaveText(
		"正在加载编辑器…",
	);
	await expectDone(page);
	// React misses the script that was cut out.
	expect(errors.filter((each) => !/418/.test(each))).toEqual([]);
});

test("the package by itself: any color, begun before the editor, in its element", async ({
	page,
}) => {
	const dist = (name: string, file: string) =>
		new URL(`../packages/${name}/dist/${file}`, import.meta.url);
	test.skip(
		!existsSync(dist("loading", "index.js")) ||
			!existsSync(dist("folio", "folio.standalone.js")),
		"build the packages first",
	);
	const errors = errorsOf(page);
	await page.route("http://folio.test/**", (route) => {
		const name = new URL(route.request().url()).pathname.slice(1);
		if (!name)
			return route.fulfill({
				contentType: "text/html",
				body: `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/style.css"></head>
<body style="margin:0;background:#000"><div id="editor" style="height:400px;margin:40px"></div><script type="module">
import { beginLoading, loadingPlugin } from "/loading.js";
const begun = beginLoading("#editor", { color: "rgb(255, 0, 0)", label: "One moment" });
window.start = async (plugins = [loadingPlugin()]) => {
	const { createEditor } = await import("/folio.standalone.js");
	window.editor = createEditor("#editor", { defaultValue: "# Hello", plugins });
};
window.giveUp = () => begun.destroy();
window.part = () => { window.other = beginLoading("#editor", { top: 60 }); };
</script></body></html>`,
			});
		return route.fulfill({
			contentType: name.endsWith(".css") ? "text/css" : "text/javascript",
			body: readFileSync(
				name === "loading.js" ? dist("loading", "index.js") : dist("folio", name),
			),
		});
	});
	await page.goto("http://folio.test/");
	await expect(caret(page)).toHaveCSS("background-color", "rgb(255, 0, 0)");
	await expect(layer(page)).toContainText("One moment");
	expect(await layer(page).boundingBox()).toEqual(
		await page.locator("#editor").boundingBox(),
	);
	await page.evaluate("start()");
	await expectDone(page);
	await page.evaluate("editor.destroy()");

	// Given up; and an editor that has nothing to do with it.
	await page.reload();
	await expect(layer(page)).toBeVisible();
	await page.evaluate("giveUp()");
	await expect(layer(page)).toHaveCount(0);
	await page.evaluate("start([])");
	await expect(blocks(page).first()).toBeVisible();

	// Some of it left uncovered; and no editor comes, but something else.
	await page.reload();
	await page.evaluate("giveUp(); part()");
	await expect(layer(page)).toBeVisible();
	const [over, place] = [
		await layer(page).boundingBox(),
		await page.locator("#editor").boundingBox(),
	];
	expect(over?.y).toBe((place?.y ?? 0) + 60);
	expect(over?.height).toBe((place?.height ?? 0) - 60);
	await page.evaluate("other.ready(document.getElementById('editor'))");
	await expect(layer(page)).toHaveCount(0, { timeout: 2_000 });
	expect(errors).toEqual([]);
});

/* ------------------------------- the assistant ------------------------------ */

async function openChat(page: Page) {
	await page.goto("/");
	await blocks(page).first().waitFor();
	await page.locator('[data-item="agentChat"]:visible').first().click();
}

/** Nothing of the way in which it appeared is left on what is in the panel. */
async function expectSettled(page: Page) {
	await expect(star(page)).toHaveCount(0, { timeout: 6_000 });
	const left = await page
		.locator(".fo-side")
		.evaluate((side) =>
			[...side.querySelectorAll<HTMLElement>("[class^=ya-]")]
				.filter(({ style }) => style.opacity || style.transform)
				.map(({ className }) => className),
		);
	expect(left).toEqual([]);
}

for (const [name, look] of [
	["beside", { viewport: { width: 1200, height: 760 } }],
	["from below", devices["Pixel 7"]],
	["reduced motion", { reducedMotion: "reduce" }],
] as const)
	test(`${name}: a star while the conversation is fetched`, async ({
		browser,
	}) => {
		const page = await browser.newPage(look);
		const errors = errorsOf(page);
		const release = await hold(page, CHAT);
		await openChat(page);
		await expect(star(page).locator("canvas")).toBeVisible();
		await expect(star(page)).toHaveText("正在加载助手…", { timeout: 8_000 });
		release();
		await expect(page.locator(".fo-side .ya-ask-box")).toBeVisible();
		await expectSettled(page);
		await expect(page.locator(".fo-side .ya-send")).toBeVisible();
		if (name === "beside")
			await expect(page.locator(".fo-side textarea").first()).toBeFocused();
		expect(errors).toEqual([]);
		await page.close();
	});

/** Every page there was in the panel, and when the star was there. */
const watchPanel = (page: Page) =>
	page.addInitScript(() => {
		const pages = new Set<string>();
		const seen = { from: 0, to: 0 };
		Object.assign(window, { panel: { pages, seen } });
		new MutationObserver(() => {
			for (const { className } of document.querySelectorAll(".ya-page"))
				pages.add(className);
			const there = document.querySelector(".ya-loading canvas");
			if (there) seen.from ||= performance.now();
			else if (seen.from) seen.to ||= performance.now();
		}).observe(document, { childList: true, subtree: true });
	});
const panelOf = (page: Page) =>
	page.evaluate(() => {
		const { pages, seen } = (
			window as unknown as {
				panel: { pages: Set<string>; seen: { from: number; to: number } };
			}
		).panel;
		return { pages: [...pages], took: seen.to - seen.from };
	});

test("the star waits for the connections too: no key is asked for in between", async ({
	page,
}) => {
	await watchPanel(page);
	const release = await hold(page, /\/assets\/pretend-.*\.js/);
	const chat = page.waitForResponse(CHAT);
	await openChat(page);
	await (await chat).finished();
	await expect(star(page).locator("canvas")).toBeVisible();
	await page.waitForTimeout(1_000);
	await expect(page.locator(".ya-page")).toHaveCount(0);
	release();
	await expect(page.locator(".fo-side .ya-ask-box")).toBeVisible();
	await expectSettled(page);
	expect((await panelOf(page)).pages).toEqual(["ya-page ya-page-talk"]);
});

test("a star that is just there comes in and goes in whole", async ({
	page,
}) => {
	await watchPanel(page);
	const release = await hold(page, CHAT);
	await openChat(page);
	await star(page).locator("canvas").waitFor({ state: "attached" });
	release();
	await expectSettled(page);
	// It comes in for 0.6 s, and the end takes 1.7 s.
	expect((await panelOf(page)).took).toBeGreaterThan(2_200);
});

test("the star goes when the panel is closed", async ({
	page,
}) => {
	await page.route(CHAT, () => {});
	await openChat(page);
	await expect(star(page)).toBeVisible();
	await page.locator(".fo-side-close").click();
	await expect(star(page)).toHaveCount(0);
});

test("the star goes when nothing comes, and it is said why", async ({
	page,
}) => {
	await page.route(CHAT, async (route) => {
		await new Promise((done) => setTimeout(done, 2_000));
		await route.abort();
	});
	await openChat(page);
	await expect(star(page)).toBeVisible();
	// Said once, and not in the top row as well.
	await expect(page.locator(".ya-chat-away")).toHaveCount(1);
	await expect(star(page)).toHaveCount(0);
});
