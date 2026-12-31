import { readFileSync } from "node:fs";
import { devices, expect, type Page, test } from "@playwright/test";
import {
	createFetchHandler,
	createServerCore,
} from "../packages/server/src/index";
import { createMemoryStorage } from "../packages/server/src/storage/memory";

/*
 * A plugin takes over the page (`editor.openCover()`), tried with one made up
 * for the purpose; and the pen of packages/board that draws over the text.
 */

const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];
const dist = (name: string) =>
	new URL(`../packages/${name}/dist/`, import.meta.url);
const dists: Record<string, URL> = {
	"": dist("folio"),
	board: dist("board"),
	glass: dist("float-glass"),
};
const LINES = Array.from({ length: 40 }, (_, i) => `第 ${i + 1} 段的文字。`);

async function open(
	page: Page,
	{
		value = LINES.join("\n\n"),
		options = "{ plugins: [pageInk()] }",
		head = "",
		height = "100vh",
		sync = undefined as ((request: Request) => Promise<Response>) | undefined,
	} = {},
) {
	page.on("pageerror", (error) => {
		throw error;
	});
	const glass = process.env.E2E_SKIN === "float-glass";
	await page.route("http://folio.test/**", async (route) => {
		const asked = route.request();
		if (sync && new URL(asked.url()).pathname.startsWith("/sync/")) {
			const answer = await sync(
				new Request(asked.url(), {
					method: asked.method(),
					headers: await asked.allHeaders(),
					body: asked.postData(),
				}),
			);
			return route.fulfill({
				status: answer.status,
				headers: Object.fromEntries(answer.headers),
				body: await answer.text(),
			});
		}
		const [, dir, file] =
			new URL(route.request().url()).pathname.match(
				/^\/(?:(board|glass)\/)?(.*)$/,
			) ?? [];
		if (!file)
			return route.fulfill({
				contentType: "text/html",
				body: `<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/board/style.css">${glass ? '<link rel="stylesheet" href="/glass/style.css">' : ""}</head><body style="margin:0"><div id="a" style="height:${height}"></div><script type="module">
import { createEditor } from "/folio.standalone.js";
import { pageInk } from "/board/page.js";
${glass ? 'import { floatGlass } from "/glass/index.js";' : "const floatGlass = undefined;"}
${head}
window.log = [];
window.pageInk = pageInk;
window.a = createEditor("#a", { locale: "zh", versions: false, skin: floatGlass, defaultValue: ${JSON.stringify(value)}, ...(${options}) });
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
const run = <T>(page: Page, fn: (w: any) => T) =>
	page.evaluate(`(${fn.toString()})(window)`) as Promise<T>;

interface Stroke {
	id: string;
	x: number;
	y: number;
	tool?: string;
	color?: string;
}
const ink = (page: Page) =>
	run(page, (w) =>
		w.a.getBlocks().flatMap(
			// biome-ignore lint/suspicious/noExplicitAny: blocks of any plugin
			(b: any, index: number) =>
				b.type === "ink" ? [{ index, strokes: b.props.elements }] : [],
		),
	) as Promise<{ index: number; strokes: Stroke[] }[]>;
const strokes = async (page: Page) =>
	(await ink(page)).flatMap((block) => block.strokes);

const tray = (page: Page) => page.locator(".yb-tray");
const pen = (page: Page, tool: string) =>
	page.locator(`.yb-pen[data-tool="${tool}"]`);
const textBox = async (page: Page) => {
	const box = await page.locator(".fo-blocks").boundingBox();
	if (!box) throw new Error("no text");
	return box;
};
async function start(page: Page) {
	await page.getByRole("button", { name: "在文字上画" }).first().click();
	await expect(tray(page)).toBeVisible();
	await expect(page.locator(".fo-cover-bar")).toHaveCSS("transform", "none");
}
const finish = async (page: Page) => {
	await page.locator(".yb-finish").click();
	await expect(page.locator(".fo-cover")).toHaveCount(0);
	await expect(page.locator(".fo-cover-bar")).toHaveCount(0);
};
async function draw(
	page: Page,
	x: number,
	y: number,
	w: number,
	h = 0,
	steps = 10,
) {
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x + w, y + h, { steps });
	await page.mouse.up();
}

/* ------------------------------- the cover ------------------------------ */

const DEMO = `const demo = {
	name: "demo",
	buttons: [{ key: "cover", title: "盖住", icon: "<svg viewBox='0 0 24 24'><circle cx='12' cy='12' r='6'/></svg>", in: { toolbar: true, keyboard: { contexts: ["rest", "text"] } },
		active: (e) => e.getCover() === "demo", onClick: (e) => window.cover(e) }],
};
window.cover = (e = window.a) => { window.opened = e.openCover({
	name: "demo", title: "演示",
	render: (el, c) => { window.log.push("render"); el.dataset.demo = ""; el.addEventListener("pointerdown", () => window.log.push("press")); return () => window.log.push("clean"); },
	bar: (el) => { const b = document.createElement("button"); b.textContent = "工具"; b.id = "tool"; el.append(b); return () => window.log.push("bar clean"); },
	key: (e) => { window.log.push(e.key); return e.key === "x"; },
	back: () => { const was = window.menu; window.menu = false; return Boolean(was); },
	onClose: () => window.log.push("close"),
}); return window.opened; };`;
const WITH_DEMO = `{ plugins: [demo], cover: { onOpen: (close) => { window.log.push("host open"); window.goBack = close; }, onClose: () => window.log.push("host close") } }`;

test.describe("a plugin has the page", () => {
	test("covers all of the text, which stays where it is", async ({ page }) => {
		await open(page, { head: DEMO, options: WITH_DEMO });
		const rows = () =>
			page
				.locator(".fo-blocks .fo-blk")
				.evaluateAll((all) =>
					all.map((el) => {
						const { left, top, width } = el.getBoundingClientRect();
						return [left, top, width].map(Math.round);
					}),
				);
		await page.locator(".fo-blocks [data-rich]").nth(2).click();
		const before = await rows();
		await page.getByRole("button", { name: "盖住" }).first().click();
		const cover = page.getByRole("region", { name: "演示" });
		await expect(cover).toBeFocused();
		await expect(page.locator("#tool")).toBeVisible();
		expect(await rows()).toEqual(before);
		const [surface, text] = await Promise.all([
			cover.boundingBox(),
			textBox(page),
		]);
		expect(surface?.height).toBeGreaterThan(text.height);
		expect(surface?.width).toBeGreaterThan(text.width);
		// The text gets no press and no key.
		await page.mouse.click(text.x + 60, text.y + 100);
		await page.keyboard.type("qx");
		expect(await run(page, (w) => w.log)).toEqual([
			"host open",
			"render",
			"press",
			"q",
			"x",
		]);
		expect(await run(page, (w) => w.a.getMarkdown())).not.toMatch(/[qx]/);
		// Also where it is out of sight, for the toolbar is at the bottom.
		await expect(
			page
				.locator("button[aria-pressed]")
				.and(page.locator('[title*="盖住"], [aria-label*="盖住"]'))
				.first(),
		).toHaveAttribute("aria-pressed", "true");

		await page.keyboard.press("Escape");
		await expect(cover).toHaveCount(0);
		await expect(page.locator(".fo-cover-bar")).toHaveCount(0);
		expect(await run(page, (w) => w.log.slice(5).sort())).toEqual([
			"bar clean",
			"clean",
			"close",
			"host close",
		]);
		expect(await rows()).toEqual(before);
		await page.locator(".fo-blocks [data-rich]").nth(2).click();
		await page.keyboard.type("回来");
		expect(await run(page, (w) => w.a.getMarkdown())).toContain("回来");
	});

	test("closes with the mode, the plugin and the host's back button", async ({
		page,
	}) => {
		await open(page, { head: DEMO, options: WITH_DEMO });
		const name = () => run(page, (w) => w.a.getCover());
		await run(page, (w) => void w.cover());
		expect(await name()).toBe("demo");
		// What is open in it goes first.
		await run(page, (w) => void (w.menu = true));
		expect(await run(page, (w) => w.goBack())).toBe(false);
		expect(await name()).toBe("demo");
		expect(await run(page, (w) => w.goBack())).toBe(true);
		expect(await name()).toBeNull();

		await run(page, (w) => void w.cover());
		await run(page, (w) => w.a.setMode("preview"));
		await expect.poll(name).toBeNull();
		// Asked for in another mode, it comes with the one it needs.
		await run(page, (w) => void w.cover());
		await expect.poll(name).toBe("demo");
		expect(await run(page, (w) => w.a.getMode())).toBe("wysiwyg");
		await expect(page.locator(".fo-cover[data-demo]")).toBeVisible();
	});

	test("is not to be had where nothing can be written", async ({ page }) => {
		await open(page, {
			head: DEMO,
			options: "{ plugins: [demo], readOnly: true }",
		});
		expect(await run(page, (w) => w.cover())).toBeNull();
		expect(await run(page, (w) => w.a.getCover())).toBeNull();
		await expect(page.locator(".fo-cover")).toHaveCount(0);
	});
});

/* -------------------------------- the pen ------------------------------- */

test.describe("drawing over the text with a mouse", () => {
	test("puts a stroke where it was drawn, and nothing moves", async ({
		page,
	}) => {
		await open(page);
		const text = await textBox(page);
		await start(page);
		await draw(page, text.x + 40, text.y + 150, 200, 20);
		const [block, ...others] = await ink(page);
		expect(others).toEqual([]);
		expect(block.strokes).toHaveLength(1);
		expect(block.strokes[0].x).toBeGreaterThan(36);
		expect(block.strokes[0].x).toBeLessThan(44);
		// Drawn there as well, not only kept.
		const path = await page.locator("[data-ink] path").last().boundingBox();
		expect(path?.x).toBeGreaterThan(text.x + 35);
		expect(path?.x).toBeLessThan(text.x + 44);
		expect(path?.y).toBeGreaterThan(text.y + 145);
		expect(path?.y).toBeLessThan(text.y + 153);
		expect(path?.width).toBeGreaterThan(195);
		expect((await textBox(page)).height).toBeCloseTo(text.height, 0);

		// The next one joins it; far below it is on its own.
		await draw(page, text.x + 60, text.y + 180, 100);
		await draw(page, text.x + 60, text.y + 420, 100);
		expect((await ink(page)).map((b) => b.strokes.length)).toEqual([2, 1]);

		await finish(page);
		// A press goes through the ink, to the words below it.
		await page.mouse.click(text.x + 50, text.y + 152);
		await page.keyboard.type("透过");
		expect(await run(page, (w) => w.a.getMarkdown())).toContain("透过");
		expect(await strokes(page)).toHaveLength(3);
	});

	test("the ink moves with the text it is on", async ({ page }) => {
		await open(page);
		const text = await textBox(page);
		await start(page);
		await draw(page, text.x + 40, text.y + 300, 120);
		await finish(page);
		const path = page.locator("[data-ink]").first();
		const before = await path.boundingBox();
		// After the last word of the line.
		await page.mouse.click(text.x + text.width - 40, text.y + 14);
		await page.keyboard.press("Enter");
		await page.keyboard.type("多一段");
		await expect
			.poll(async () => (await path.boundingBox())?.y)
			.toBeGreaterThan((before?.y ?? 0) + 20);
	});

	test("undoes what was drawn here, and nothing before it", async ({
		page,
	}) => {
		await open(page);
		await page.locator(".fo-blocks [data-rich]").first().click();
		await page.keyboard.type("先写的");
		const text = await textBox(page);
		await start(page);
		const bar = page.locator(".yb-page-steps");
		const undo = bar.getByRole("button").first();
		const redo = bar.getByRole("button").last();
		await expect(undo).toBeDisabled();
		await draw(page, text.x + 40, text.y + 150, 100);
		await draw(page, text.x + 40, text.y + 170, 100);
		await undo.click();
		expect(await strokes(page)).toHaveLength(1);
		await redo.click();
		expect(await strokes(page)).toHaveLength(2);
		await page.keyboard.press("ControlOrMeta+z");
		await page.keyboard.press("ControlOrMeta+z");
		expect(await ink(page)).toEqual([]);
		await expect(undo).toBeDisabled();
		await page.keyboard.press("ControlOrMeta+z");
		expect(await run(page, (w) => w.a.getMarkdown())).toContain("先写的");
		await page.keyboard.press("ControlOrMeta+Shift+z");
		expect(await strokes(page)).toHaveLength(1);
	});

	test("rubs out whole strokes, in one step", async ({ page }) => {
		await open(page);
		const text = await textBox(page);
		await start(page);
		await draw(page, text.x + 40, text.y + 150, 100);
		await draw(page, text.x + 40, text.y + 180, 100);
		await draw(page, text.x + 300, text.y + 150, 100);
		await pen(page, "eraser").click();
		await draw(page, text.x + 90, text.y + 130, 0, 70);
		expect(await strokes(page)).toHaveLength(1);
		await page.keyboard.press("ControlOrMeta+z");
		expect(await strokes(page)).toHaveLength(3);
		// Back as they were, not faded.
		await expect(page.locator('[data-ink][style*="opacity: 0"]')).toHaveCount(
			0,
		);
	});

	test("the lasso moves, colors, copies and deletes", async ({ page }) => {
		await open(page);
		const text = await textBox(page);
		await start(page);
		await draw(page, text.x + 60, text.y + 150, 100);
		await draw(page, text.x + 60, text.y + 400, 100);
		await pen(page, "lasso").click();
		const [x, y] = [text.x + 40, text.y + 130];
		await page.mouse.move(x, y);
		await page.mouse.down();
		for (const [dx, dy] of [
			[150, 0],
			[150, 50],
			[0, 50],
			[0, 5],
		])
			await page.mouse.move(x + dx, y + dy, { steps: 4 });
		await page.mouse.up();
		const frame = page.locator(".yb-page-frame");
		await expect(frame).toBeVisible();

		// Down to the other one: it is kept there from then on.
		await draw(page, text.x + 100, text.y + 150, 30, 235);
		const all = await ink(page);
		expect(all.flatMap((block) => block.strokes)).toHaveLength(2);
		expect(all).toHaveLength(1);
		await expect(frame).toBeVisible();
		await expect
			.poll(async () => Math.round((await frame.boundingBox())?.y ?? 0))
			.toBeGreaterThan(text.y + 360);

		const actions = page.getByRole("toolbar", { name: "选中的内容" });
		await actions.getByRole("button", { name: "颜色" }).click();
		await page.locator(".yb-popover .yb-swatch").nth(2).click();
		expect(
			(await strokes(page)).filter(({ color }) => color?.startsWith("#")),
		).toHaveLength(1);
		// Escape closes the panel, then the selection, then the pens.
		await page.keyboard.press("Escape");
		await expect(page.locator(".yb-popover:not([data-leaving])")).toHaveCount(0);
		await expect(frame).toBeVisible();
		await actions.getByRole("button", { name: "复制一份" }).click();
		expect(await strokes(page)).toHaveLength(3);
		await page.keyboard.press("Delete");
		expect(await strokes(page)).toHaveLength(2);
		await expect(frame).toBeHidden();
		await page.keyboard.press("Escape");
		await expect(page.locator(".fo-cover")).toHaveCount(0);
	});

	test("the shortcut opens and closes it, and the wheel scrolls", async ({
		page,
	}) => {
		await open(page);
		await page.locator(".fo-blocks [data-rich]").first().click();
		await page.keyboard.press("ControlOrMeta+Shift+d");
		await expect(tray(page)).toBeVisible();
		const text = await textBox(page);
		await page.mouse.move(text.x + 100, text.y + 200);
		await page.mouse.wheel(0, 300);
		// Far below what was the first screen there is still something to draw on.
		await expect
			.poll(async () => (await textBox(page)).y)
			.toBeLessThan(text.y - 250);
		await page.keyboard.press("ControlOrMeta+Shift+d");
		await expect(page.locator(".fo-cover")).toHaveCount(0);
	});

	test("looks the same in the preview and in what is exported", async ({
		page,
	}) => {
		await open(page);
		const text = await textBox(page);
		await start(page);
		await draw(page, text.x + 40, text.y + 150, 200, 20);
		await pen(page, "marker").click();
		await draw(page, text.x + 40, text.y + 210, 200);
		await finish(page);
		const paths = (scope: string) =>
			page
				.locator(`${scope} [data-id] path`)
				.evaluateAll((all) =>
					all.map((el) => [
						el.getAttribute("d"),
						el.getAttribute("transform"),
						Math.round(el.getBoundingClientRect().width),
					]),
				);
		const drawn = await paths(".fo-blocks");
		expect(drawn).toHaveLength(2);
		await run(page, (w) => w.a.setMode("preview"));
		await page.locator(".fo-preview [data-block=ink]").first().waitFor({
			state: "attached",
		});
		expect(await paths(".fo-preview")).toEqual(drawn);
		// And through the source: nothing is lost on the way.
		const before = await strokes(page);
		await run(page, (w) => w.a.setMarkdown(w.a.getMarkdown()));
		expect(await strokes(page)).toEqual(before);
	});

	test("a larger page is drawn on as finely, and is as it was afterwards", async ({
		page,
	}) => {
		await open(page);
		const text = await textBox(page);
		const lines = () =>
			page
				.locator(".fo-blocks .fo-blk:not([data-floats])")
				.evaluateAll((all) =>
					all.map((el) => (el as HTMLElement).offsetHeight),
				);
		const before = await lines();
		await start(page);
		const at = { x: text.x + 100, y: text.y + 200 };
		await page.mouse.move(at.x, at.y);
		await page.keyboard.down("Control");
		for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -25);
		await page.keyboard.up("Control");
		const zoom = async () => (await textBox(page)).width / text.width;
		await expect.poll(zoom).toBeGreaterThan(2);
		const now = await textBox(page);
		const z = now.width / text.width;
		// What was under the pointer still is, and no line broke anew.
		expect((at.x - now.x) / z).toBeCloseTo(100, -0.3);
		expect((at.y - now.y) / z).toBeCloseTo(200, -0.3);
		expect(await lines()).toEqual(before);
		expect(await page.locator(".yb-zoom-value").textContent()).toBe(
			`${Math.round(z * 100)}%`,
		);

		await draw(page, at.x, at.y, 100 * z);
		const [stroke] = await strokes(page);
		expect(Math.abs(stroke.x - 100)).toBeLessThan(4);
		const drawn = page.locator("[data-ink] path").last();
		const large = await drawn.boundingBox();
		expect(Math.abs((large?.x ?? 0) - at.x)).toBeLessThan(8);
		expect((large?.width ?? 0) / z).toBeCloseTo(103, -1);

		// Larger, there is more of the page to the side as well.
		await page.mouse.wheel(120, 0);
		await expect
			.poll(async () => (await textBox(page)).x)
			.toBeLessThan(now.x - 60);

		await finish(page);
		expect(await zoom()).toBeCloseTo(1, 2);
		expect(await lines()).toEqual(before);
		const small = await drawn.boundingBox();
		const back = await textBox(page);
		expect(Math.abs((small?.x ?? 0) - back.x - 100)).toBeLessThan(4);
		expect(
			await page.locator(".fo-page").evaluate((el) => el.getAttribute("style")),
		).toBeFalsy();
	});

	test("the keys and the buttons make it larger and take it back", async ({
		page,
	}) => {
		await open(page);
		const text = await textBox(page);
		const zoom = async () => (await textBox(page)).width / text.width;
		await start(page);
		const value = page.locator(".yb-zoom-value");
		await expect(value).toHaveText("100%");
		await page.getByRole("button", { name: "放大" }).click();
		await expect(value).toHaveText("125%");
		await page.keyboard.press("ControlOrMeta+=");
		await expect(value).toHaveText("156%");
		await expect.poll(zoom).toBeCloseTo(1.5625, 2);
		await page.keyboard.press("ControlOrMeta+0");
		await expect(value).toHaveText("100%");
		await page.getByRole("button", { name: "缩小" }).click();
		await expect(value).toHaveText("100%");
		for (let i = 0; i < 9; i++) await page.keyboard.press("ControlOrMeta+=");
		await expect(value).toHaveText("400%");
		// Escape leaves at once.
		await page.keyboard.press("Escape");
		await expect(page.locator(".fo-cover")).toHaveCount(0);
		expect(await zoom()).toBeCloseTo(1, 2);
	});

	test("a long document is all there when it is larger", async ({ page }) => {
		await open(page, {
			value: Array.from({ length: 1500 }, (_, i) => `第 ${i} 段。`).join("\n\n"),
		});
		await start(page);
		const text = await textBox(page);
		await page.mouse.move(text.x + 100, 300);
		await page.mouse.wheel(0, 20000);
		await page.waitForTimeout(300);
		/** Which paragraph is at that height of the screen. */
		const at = (y: number) =>
			page.evaluate((y) => {
				const el = [...document.querySelectorAll(".fo-blocks .fo-blk")].find(
					(each) => {
						const { top, bottom } = each.getBoundingClientRect();
						// Between two of them is a gap of 2px, here drawn larger.
						return top - 8 <= y && bottom + 8 >= y;
					},
				);
				return el?.textContent?.match(/第 (\d+) 段/)?.[1];
			}, y);
		const before = Number(await at(300));
		expect(before).toBeGreaterThan(300);
		await page.keyboard.down("Control");
		for (let i = 0; i < 5; i++) await page.mouse.wheel(0, -25);
		await page.keyboard.up("Control");
		await page.waitForTimeout(300);
		expect(Math.abs(Number(await at(300)) - before)).toBeLessThanOrEqual(1);
		// Scrolled on, nothing is missing.
		for (let i = 0; i < 6; i++) {
			await page.mouse.wheel(0, 900);
			await page.waitForTimeout(80);
		}
		await page.waitForTimeout(200);
		for (const y of [200, 400, 550]) expect(await at(y)).toBeTruthy();
		const here = Number(await at(400));
		expect(here).toBeGreaterThan(before + 30);
		await draw(page, 500, 400, 120);
		const [block] = await ink(page);
		expect(Math.abs(block.index - here)).toBeLessThanOrEqual(1);
		await finish(page);
		// Back at the same part of the text.
		expect(Math.abs(Number(await at(360)) - here)).toBeLessThan(6);
	});

	test("draws at the right place far down in a long document", async ({
		page,
	}) => {
		await open(page, {
			value: Array.from({ length: 1500 }, (_, i) => `第 ${i} 段。`).join("\n\n"),
		});
		await start(page);
		const cover = page.locator(".fo-cover");
		await cover.hover({ position: { x: 300, y: 200 } });
		await page.mouse.wheel(0, 20000);
		await page.waitForTimeout(400);
		const text = await textBox(page);
		await draw(page, text.x + 40, 300, 160);
		const [block] = await ink(page);
		expect(block.index).toBeGreaterThan(100);
		const path = page.locator("[data-ink]").first();
		const box = await path.boundingBox();
		expect(Math.abs((box?.y ?? 0) + (box?.height ?? 0) / 2 - 300)).toBeLessThan(
			4,
		);
	});
});

test.describe("drawing over the text with a finger", () => {
	test.use(phone);

	/** What a hand does; Playwright's own touch is a tap with one finger. */
	const fingers = async (page: Page) => {
		const cdp = await page.context().newCDPSession(page);
		return (type: string, ...points: [number, number][]) =>
			cdp.send("Input.dispatchTouchEvent", {
				type: type as "touchStart",
				touchPoints: points.map(([x, y], id) => ({ x, y, id })),
			});
	};

	test("one finger draws and two scroll", async ({ page }) => {
		await open(page);
		await start(page);
		const touch = await fingers(page);
		await touch("touchStart", [80, 200]);
		for (let i = 1; i <= 8; i++) await touch("touchMove", [80 + i * 15, 200]);
		await touch("touchEnd");
		expect(await strokes(page)).toHaveLength(1);

		// The second finger takes back what the first began.
		const before = (await textBox(page)).y;
		await touch("touchStart", [100, 400]);
		await touch("touchMove", [104, 396]);
		await touch("touchStart", [104, 396], [200, 400]);
		for (let i = 1; i <= 10; i++)
			await touch("touchMove", [104, 396 - i * 15], [200, 400 - i * 15]);
		await page.waitForTimeout(100);
		await touch("touchEnd");
		expect(await strokes(page)).toHaveLength(1);
		const after = (await textBox(page)).y;
		expect(before - after).toBeGreaterThan(120);
		expect(before - after).toBeLessThan(170);
		// Nothing of it is left on the screen.
		expect(
			await page.locator(".yb-page-live").evaluate((canvas) => {
				const { width, height } = canvas as HTMLCanvasElement;
				const data = (canvas as HTMLCanvasElement)
					.getContext("2d")
					?.getImageData(0, 0, width, height).data;
				return data?.some((value) => value > 0);
			}),
		).toBe(false);
	});

	test("two fingers spread make the page larger, and move it", async ({
		page,
	}) => {
		await open(page);
		await start(page);
		const text = await textBox(page);
		const zoom = async () => (await textBox(page)).width / text.width;
		const value = page.locator(".yb-zoom-value");
		await expect(value).toBeHidden();
		const touch = await fingers(page);
		const pinch = async (from: number, to: number) => {
			const place = (d: number): [number, number][] => [
				[195 - d, 300],
				[195 + d, 300],
			];
			await touch("touchStart", place(from)[0]);
			await touch("touchStart", ...place(from));
			for (let i = 1; i <= 10; i++)
				await touch("touchMove", ...place(from + ((to - from) * i) / 10));
			await page.waitForTimeout(100);
			await touch("touchEnd");
		};
		await pinch(40, 100);
		expect(await zoom()).toBeGreaterThan(2);
		await expect(value).toBeVisible();
		// Nothing was drawn by it; one finger still draws, where it is.
		expect(await strokes(page)).toEqual([]);
		await touch("touchStart", [100, 250]);
		for (let i = 1; i <= 6; i++) await touch("touchMove", [100 + i * 20, 250]);
		await touch("touchEnd");
		const box = await page.locator("[data-ink] path").last().boundingBox();
		expect(Math.abs((box?.x ?? 0) - 100)).toBeLessThan(10);
		// To the side as well.
		const { x } = await textBox(page);
		await touch("touchStart", [200, 300]);
		await touch("touchStart", [200, 300], [260, 300]);
		for (let i = 1; i <= 8; i++)
			await touch("touchMove", [200 - i * 10, 300], [260 - i * 10, 300]);
		await page.waitForTimeout(100);
		await touch("touchEnd");
		expect((await textBox(page)).x).toBeLessThan(x - 60);
		await value.tap();
		await expect(value).toBeHidden();
		expect(await zoom()).toBeCloseTo(1, 2);
		// Never smaller than it is.
		await pinch(100, 40);
		expect(await zoom()).toBeCloseTo(1, 2);
	});

	test("a finger chooses, moves and deletes, and the bar takes its room", async ({
		page,
	}) => {
		await open(page);
		await start(page);
		// Its bars are in the place of the editor's, and within the screen.
		await expect(page.locator(".fo-rest")).toBeHidden();
		const [box, steps] = await Promise.all([
			tray(page).boundingBox(),
			page.locator(".yb-page-steps").boundingBox(),
		]);
		expect(box?.x).toBeGreaterThanOrEqual(0);
		expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390);
		expect((steps?.y ?? 0) + (steps?.height ?? 0)).toBeLessThan(
			(box?.y ?? 0) - 22,
		);
		const touch = await fingers(page);
		const stroke = async (from: [number, number], by: [number, number]) => {
			await touch("touchStart", from);
			for (let i = 1; i <= 6; i++)
				await touch("touchMove", [
					from[0] + (by[0] * i) / 6,
					from[1] + (by[1] * i) / 6,
				]);
			await touch("touchEnd");
		};
		await stroke([80, 200], [120, 0]);
		await pen(page, "lasso").tap();
		await page.touchscreen.tap(120, 200);
		const frame = page.locator(".yb-page-frame");
		await expect(frame).toBeVisible();
		await stroke([120, 200], [0, 150]);
		await expect
			.poll(async () => (await frame.boundingBox())?.y)
			.toBeGreaterThan(320);
		await page
			.getByRole("toolbar", { name: "选中的内容" })
			.getByRole("button", { name: "删除" })
			.tap();
		expect(await ink(page)).toEqual([]);
		await page.locator(".yb-finish").tap();
		await expect(page.locator(".fo-cover")).toHaveCount(0);
		await expect(page.locator(".fo-rest")).toBeVisible();
	});

	test("shrinks with the text, and never makes the page wider", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 900, height: 800 });
		await open(page);
		const wide = await textBox(page);
		await start(page);
		// To the right end of the text and beyond.
		await draw(page, wide.x + wide.width - 200, wide.y + 100, 230);
		await finish(page);
		await page.setViewportSize({ width: 390, height: 664 });
		// It follows the words, which takes a moment after the text is laid out.
		await expect(async () => {
			const text = await textBox(page);
			const box = await page.locator("[data-ink]").first().boundingBox();
			expect((box?.x ?? 0) - text.x).toBeCloseTo(
				(text.width * (wide.width - 202)) / wide.width,
				-1,
			);
		}).toPass({ timeout: 3000 });
		expect(
			await page
				.locator("[data-scroller]")
				.first()
				.evaluate((el) => el.scrollWidth - el.clientWidth),
		).toBe(0);
	});
});

/* ---------------------- notes, shapes, text, pictures --------------------- */

interface Item extends Stroke {
	type?: string;
	w: number;
	h: number;
	text?: string;
	src?: string;
	fill?: string;
	a?: { x: number; y: number; to?: string };
	b?: { x: number; y: number; to?: string };
}
const items = async (page: Page) => (await strokes(page)) as Item[];
const panel = (page: Page) => page.locator(".yb-add-panel");
/** Opens the panel beside the pens, and presses something in it. */
async function add(page: Page, name: string | RegExp, touch = false) {
	const plus = page.locator(".yb-add");
	await (touch ? plus.tap() : plus.click());
	const item = panel(page).getByRole("button", { name }).first();
	await expect(item).toBeVisible();
	await (touch ? item.tap() : item.click());
}
const frameOf = async (page: Page) => {
	const frame = page.locator(".yb-page-frame");
	// It goes to what is selected now with the next frame.
	await page.evaluate(
		() =>
			new Promise((done) =>
				requestAnimationFrame(() => requestAnimationFrame(done)),
			),
	);
	await expect(frame).toBeVisible();
	const box = await frame.boundingBox();
	if (!box) throw new Error("nothing is selected");
	return { ...box, cx: box.x + box.width / 2, cy: box.y + box.height / 2 };
};
/** A picture of that size, as if it was dropped on the page. */
const dropPicture = (page: Page, w: number, h: number) =>
	page.evaluate(
		async ([w, h]) => {
			const canvas = document.createElement("canvas");
			canvas.width = w;
			canvas.height = h;
			canvas.getContext("2d")?.fillRect(0, 0, w / 2, h);
			const blob = await new Promise<Blob | null>((done) =>
				canvas.toBlob(done),
			);
			const data = new DataTransfer();
			data.items.add(
				new File([blob as Blob], "猫.png", { type: "image/png" }),
			);
			document.querySelector(".fo-cover")?.dispatchEvent(
				new DragEvent("drop", {
					dataTransfer: data,
					bubbles: true,
					cancelable: true,
					clientX: 500,
					clientY: 300,
				}),
			);
		},
		[w, h],
	);

test.describe("what a board has, over the text", () => {
	test("a note is added, written on, moved and made larger", async ({
		page,
	}) => {
		await open(page);
		const text = await textBox(page);
		await start(page);
		await add(page, /便笺/);
		await expect(panel(page)).toHaveCount(0);
		const first = await frameOf(page);
		// Letters go into it as soon as there are some.
		await page.keyboard.press("m");
		await page.keyboard.type("ilk 牛奶");
		await expect(page.locator(".yb-field")).toHaveValue("milk 牛奶");
		await page.keyboard.press("Escape");
		await expect(page.locator(".yb-field")).toHaveCount(0);
		let [note, ...others] = await items(page);
		expect(others).toEqual([]);
		expect(note).toMatchObject({ type: "sticky", text: "milk 牛奶" });
		await expect(
			page.locator(".fo-blocks [data-ink]", { hasText: "milk 牛奶" }),
		).toBeVisible();

		await draw(page, first.cx, first.cy, -80, 60);
		const second = await frameOf(page);
		expect(second.x - first.x).toBeCloseTo(-80, -0.5);
		expect(second.y - first.y).toBeCloseTo(60, -0.5);
		// By its corner; the other corner stays.
		await draw(
			page,
			second.x + second.width + 4,
			second.y + second.height + 4,
			50,
			50,
		);
		const third = await frameOf(page);
		expect(third.width).toBeGreaterThan(second.width + 35);
		expect(third.x).toBeCloseTo(second.x, 0);
		[note] = await items(page);
		expect(note.w).toBeCloseTo(third.width, 0);
		// In the document it is where the frame is.
		const drawn = await page
			.locator(".fo-blocks [data-ink] path")
			.last()
			.boundingBox();
		expect(drawn?.x).toBeGreaterThan(third.x - 8);
		expect(drawn?.y).toBeGreaterThan(third.y - 8);
		expect((await textBox(page)).height).toBeCloseTo(text.height, 0);

		// Moving, growing, writing and adding: a step each.
		for (let i = 0; i < 4; i++) await page.keyboard.press("ControlOrMeta+z");
		expect(await ink(page)).toEqual([]);
		for (let i = 0; i < 4; i++)
			await page.keyboard.press("ControlOrMeta+Shift+z");
		expect(await items(page)).toEqual([note]);
	});

	test("a text is written where there is none, and an empty one leaves nothing", async ({
		page,
	}) => {
		await open(page);
		await start(page);
		await add(page, "文本");
		await expect(page.locator(".yb-field")).toBeFocused();
		await page.keyboard.press("Escape");
		expect(await ink(page)).toEqual([]);
		await add(page, "文本");
		await page.keyboard.type("旁注");
		// Leaving keeps what was written.
		await page.locator(".yb-finish").click();
		await expect(page.locator(".fo-cover")).toHaveCount(0);
		expect(await items(page)).toMatchObject([{ type: "text", text: "旁注" }]);
		// It can be found, like any other words of the document.
		expect(await run(page, (w) => w.a.getHTML())).toContain("旁注");
	});

	test("a line holds on to a shape, and follows it", async ({ page }) => {
		await open(page);
		await start(page);
		await add(page, "矩形");
		const shape = await frameOf(page);
		await draw(page, shape.cx, shape.cy, -200, 0);
		await add(page, "曲线箭头");
		const line = await frameOf(page);
		// Its left end, to the right side of the shape.
		await draw(
			page,
			line.x,
			line.y + line.height,
			shape.x - 200 + shape.width - line.x,
			shape.cy - line.y - line.height,
		);
		const [rect, arrow] = await items(page);
		expect(arrow.a?.to).toBe(rect.id);
		await page.mouse.click(5, 300);
		await page.mouse.click(shape.x - 200 + 1, shape.cy);
		await frameOf(page);
		await page.keyboard.press("Shift+ArrowDown");
		const [, after] = await items(page);
		expect(after.a?.to).toBe(rect.id);
		expect((after.a?.y ?? 0) - (arrow.a?.y ?? 0)).toBeCloseTo(10, 0);
		expect(after.b).toEqual(arrow.b);
		// In one block, or the line would not know.
		expect(await ink(page)).toHaveLength(1);
	});

	test("the pen writes on a note, and stays over it", async ({ page }) => {
		await open(page);
		await start(page);
		await add(page, /便笺/);
		const note = await frameOf(page);
		await pen(page, "pen").click();
		await draw(page, note.x + 30, note.cy, 80);
		expect((await items(page)).map(({ type }) => type)).toEqual([
			"sticky",
			undefined,
		]);
		// Chosen under the stroke, the note comes forward only when asked to.
		await pen(page, "lasso").click();
		await page.mouse.click(note.cx, note.y + 20);
		await page.keyboard.press("ControlOrMeta+]");
		expect((await items(page)).map(({ type }) => type)).toEqual([
			undefined,
			"sticky",
		]);
	});

	test("looks the same in the preview, and goes through the source", async ({
		page,
	}) => {
		await open(page);
		await start(page);
		await add(page, /便笺/);
		await page.keyboard.press("Enter");
		await page.keyboard.type("一二三");
		await page.keyboard.press("Escape");
		await add(page, "椭圆");
		await add(page, "曲线箭头");
		await finish(page);
		const shapes = (scope: string) =>
			page.locator(`${scope} [data-id] :is(path, text)`).evaluateAll((all) =>
				all.map((el) => {
					const { width, height } = el.getBoundingClientRect();
					return [
						el.getAttribute("d") ?? el.textContent,
						getComputedStyle(el).fontFamily,
						Math.round(width),
						Math.round(height),
					];
				}),
			);
		const drawn = await shapes(".fo-blocks");
		expect(drawn.length).toBeGreaterThan(3);
		const before = await items(page);
		await run(page, (w) => w.a.setMode("preview"));
		await page
			.locator(".fo-preview [data-block=ink]")
			.first()
			.waitFor({ state: "attached" });
		const shown = await shapes(".fo-preview");
		// Both are at a fraction of a pixel, and not at the same one.
		const sizes = (all: typeof drawn) =>
			all.flatMap(([, , w, h]) => [Number(w), Number(h)]);
		// The free end of an arrow is at its words, which lie a little lower there.
		const numbers = (all: typeof drawn) =>
			all.flatMap(([d]) => String(d).match(/-?[\d.]+/g)?.map(Number) ?? []);
		expect(shown.map(([, font]) => font)).toEqual(drawn.map(([, font]) => font));
		expect(numbers(shown)).toHaveLength(numbers(drawn).length);
		for (const [i, value] of numbers(shown).entries())
			expect(Math.abs(value - numbers(drawn)[i])).toBeLessThan(4);
		for (const [i, size] of sizes(shown).entries())
			expect(Math.abs(size - sizes(drawn)[i])).toBeLessThan(4);
		await run(page, (w) => w.a.setMarkdown(w.a.getMarkdown()));
		expect(await items(page)).toEqual(before);
	});

	test("copies, cuts and pastes, and the text below takes no part", async ({
		page,
	}) => {
		await open(page);
		const words = await run(page, (w) => w.a.getMarkdown());
		await start(page);
		/** What the keys do, where a test may not read the clipboard. */
		const clip = (type: string, text = "") =>
			page.evaluate(
				([type, text]) => {
					const w = window as never as { clip?: DataTransfer };
					if (type !== "paste" || text) w.clip = new DataTransfer();
					if (text) w.clip?.setData("text/plain", text);
					document.activeElement?.dispatchEvent(
						new ClipboardEvent(type, {
							clipboardData: w.clip,
							bubbles: true,
							cancelable: true,
						}),
					);
				},
				[type, text],
			);
		await add(page, /便笺/);
		await clip("copy");
		await clip("paste");
		expect(await items(page)).toHaveLength(2);
		await clip("cut");
		expect(await items(page)).toHaveLength(1);
		await clip("paste");
		expect(await items(page)).toHaveLength(2);
		await clip("paste", "贴进来的字");
		expect((await items(page)).at(-1)).toMatchObject({
			type: "text",
			text: "贴进来的字",
		});
		await page.keyboard.press("ControlOrMeta+z");
		await clip("paste");
		expect(
			await run(page, (w) =>
				w.a
					.getBlocks()
					.filter((b: { type: string }) => b.type !== "ink")
					.map((b: { content: { text: string }[] }) => b.content[0].text)
					.join("\n\n"),
			),
		).toBe(words.trim());
	});

	test("what is offered can be chosen", async ({ page }) => {
		await open(page, {
			options: '{ plugins: [pageInk({ tools: ["sticky"] })] }',
		});
		await start(page);
		await page.locator(".yb-add").click();
		await expect(panel(page).locator(".yb-note").first()).toBeVisible();
		await expect(panel(page).locator(".yb-shape, .yb-add-row")).toHaveCount(0);
		await run(page, (w) => w.a.update({ plugins: [w.pageInk({ tools: [] })] }));
		await start(page);
		await expect(page.locator(".yb-add")).toHaveCount(0);
	});
});

test.describe("pictures over the text are kept as those in it", () => {
	const HOST = (upload: string) =>
		`{ plugins: [pageInk({ onError: (e) => window.log.push("error " + e.message) })], uploadImage: async (file) => { window.log.push(file.name); ${upload} } }`;

	test("in the document where the host says nothing else", async ({ page }) => {
		await open(page);
		await start(page);
		await dropPicture(page, 400, 200);
		await expect.poll(async () => (await items(page)).length).toBe(1);
		const [picture] = await items(page);
		expect(picture).toMatchObject({ type: "image", alt: "猫" });
		expect(picture.src).toMatch(/^data:image\/\w+;base64,/);
		expect(picture.w / picture.h).toBeCloseTo(2, 1);
		// Where it was dropped.
		const frame = await frameOf(page);
		expect(Math.abs(frame.cx - 500)).toBeLessThan(2);
		expect(Math.abs(frame.cy - 300)).toBeLessThan(2);
		// The editor did not put one of its own between the lines as well.
		expect(
			await run(page, (w) =>
				w.a.getBlocks().some((b: { type: string }) => b.type === "image"),
			),
		).toBe(false);
	});

	test("where the host puts them, and shown until they are there", async ({
		page,
	}) => {
		await open(page, {
			options: HOST(
				'await new Promise((go) => { window.go = go; }); return "https://e.com/cat.png";',
			),
		});
		await page.route("https://e.com/**", (route) =>
			route.fulfill({ contentType: "image/svg+xml", body: "<svg/>" }),
		);
		await start(page);
		await dropPicture(page, 400, 200);
		await expect.poll(async () => (await items(page)).length).toBe(1);
		const [waits] = await items(page);
		// Small enough for a document, and not taken for the picture by others.
		expect(waits.src?.length).toBeLessThan(2000);
		expect(waits.w / waits.h).toBeCloseTo(2, 1);
		expect(await run(page, (w) => w.a.isUploading())).toBe(true);
		const pictures = () =>
			run(page, (w) =>
				w.a
					.getBlocks()
					.flatMap((b: { type: string }) => w.a.getPictures(b)),
			);
		expect(await pictures()).toEqual([]);
		// One need not wait for it.
		await finish(page);
		await run(page, (w) => w.go());
		await expect
			.poll(async () => (await items(page))[0].src)
			.toBe("https://e.com/cat.png");
		expect(await pictures()).toEqual(["https://e.com/cat.png"]);
		expect(await run(page, (w) => w.a.isUploading())).toBe(false);
		// Neither a step of its own nor something that undo brings back.
		await run(page, (w) => w.a.undo());
		expect(await ink(page)).toEqual([]);
		await run(page, (w) => w.a.redo());
		expect((await items(page))[0].src).toBe("https://e.com/cat.png");
	});

	test("in the document after all when they cannot be sent", async ({
		page,
	}) => {
		await open(page, { options: HOST('throw new Error("offline");') });
		await start(page);
		await dropPicture(page, 60, 60);
		await expect(page.locator(".yb-page-toast")).toHaveText(
			"图片没有传上去，先放在文档里了",
		);
		await expect(page.locator(".yb-page-toast")).toHaveCSS("opacity", "1");
		expect((await items(page))[0].src).toMatch(/^data:image/);
		expect(await run(page, (w) => w.log)).toContain("error offline");
	});
});

test.describe("what a board has, with a finger", () => {
	test.use(phone);

	test("is chosen, written on, moved and deleted", async ({ page }) => {
		await open(page);
		await start(page);
		await add(page, /便笺/, true);
		const note = await frameOf(page);
		// All of the panel is on the screen, and so is what it adds.
		expect(note.x).toBeGreaterThanOrEqual(0);
		expect(note.x + note.width).toBeLessThanOrEqual(390);
		// Selected already: a tap writes on it.
		await page.touchscreen.tap(note.cx, note.cy);
		const field = page.locator(".yb-field");
		await expect(field).toBeFocused();
		// Below 16px Safari would make the page larger.
		expect(
			await field.evaluate((el) =>
				Number.parseFloat(getComputedStyle(el).fontSize),
			),
		).toBeGreaterThanOrEqual(16);
		await expect(page.locator(".yb-page-row")).toHaveCSS("opacity", "0");
		await page.keyboard.type("牛奶");
		// Beside it: done, and nothing is drawn by it.
		await page.touchscreen.tap(20, note.y + note.height + 90);
		await expect(field).toHaveCount(0);
		await expect(page.locator(".yb-page-row")).toHaveCSS("opacity", "1");
		expect(await items(page)).toMatchObject([
			{ type: "sticky", text: "牛奶" },
		]);

		await page.touchscreen.tap(note.cx, note.cy);
		const cdp = await page.context().newCDPSession(page);
		const touch = (type: string, x?: number, y?: number) =>
			cdp.send("Input.dispatchTouchEvent", {
				type: type as "touchStart",
				touchPoints:
					x === undefined || y === undefined ? [] : [{ x, y, id: 0 }],
			});
		await frameOf(page);
		await touch("touchStart", note.cx, note.cy);
		for (let i = 1; i <= 6; i++)
			await touch("touchMove", note.cx - i * 10, note.cy + i * 10);
		await touch("touchEnd");
		const moved = await frameOf(page);
		expect(moved.x - note.x).toBeCloseTo(-60, -0.7);
		await page
			.getByRole("toolbar", { name: "选中的内容" })
			.getByRole("button", { name: "删除" })
			.tap();
		expect(await ink(page)).toEqual([]);
	});
});

test("a marker can be seen in the dark", async ({ page }) => {
	const theme = '{ theme: "dark", plugins: [pageInk()] }';
	await open(page, { options: theme });
	const text = await textBox(page);
	await start(page);
	await pen(page, "marker").click();
	await draw(page, text.x + 40, text.y + 150, 200);
	const sheet = page.locator(".fo-blocks svg:has([data-ink])");
	await expect(sheet).toHaveCSS("mix-blend-mode", "normal");
	await run(page, (w) => w.a.update({ theme: "light" }));
	await expect(sheet).toHaveCSS("mix-blend-mode", "multiply");
});

test("the bar stays in view where the page around the editor scrolls", async ({
	page,
}) => {
	await open(page, { height: "auto" });
	await page.evaluate(() => window.scrollTo(0, 300));
	await run(page, (w) => {
		for (const el of w.document.querySelectorAll("button"))
			if (el.ariaLabel?.startsWith("在文字上画")) return el.click();
	});
	await expect(page.locator(".fo-cover-bar")).toHaveCSS("transform", "none");
	const bottom = async () => {
		const box = await tray(page).boundingBox();
		return (box?.y ?? 0) + (box?.height ?? 0);
	};
	const { height } = page.viewportSize() ?? { height: 0 };
	expect(await bottom()).toBeCloseTo(height - 14, 0);
	const text = await textBox(page);
	await page.mouse.move(text.x + 100, 300);
	await page.mouse.wheel(0, 200);
	await expect
		.poll(async () => (await textBox(page)).y)
		.toBeLessThan(text.y - 150);
	expect(await bottom()).toBeCloseTo(height - 14, 0);
	await draw(page, text.x + 40, 300, 100);
	expect(await strokes(page)).toHaveLength(1);
	// Larger, it is still the page around that scrolls.
	await page.keyboard.press("ControlOrMeta+=");
	await expect(page.locator(".yb-zoom-value")).toHaveText("125%");
	const large = await textBox(page);
	await page.mouse.wheel(0, 200);
	await expect
		.poll(async () => (await textBox(page)).y)
		.toBeLessThan(large.y - 150);
	expect(await bottom()).toBeCloseTo(height - 14, 0);
});

test.describe("nothing else depends on it, nor it on anything else", () => {
	const INK = `\`\`\`block:ink\n${JSON.stringify({
		props: {
			width: 736,
			strokes: [
				{ id: "s", size: 24, x: 40, y: 8, w: 40, h: 20, points: "AA8BgKgKAgKhKA" },
			],
		},
	})}\n\`\`\``;

	test("without the plugin a document with ink opens, and keeps it", async ({
		page,
	}) => {
		await open(page, { value: `一段字。\n\n${INK}\n\n后面。`, options: "{}" });
		await expect(page.locator("[data-ink]")).toHaveCount(0);
		await page.locator(".fo-blocks [data-rich]").first().click();
		await page.keyboard.type("还能写");
		const value = await run(page, (w) => w.a.getMarkdown() as string);
		expect(value).toContain("还能写");
		// All of it, if on more lines: it is not known how the plugin writes it.
		const kept = value.match(/```block:ink\n([\s\S]*?)\n```/)?.[1] ?? "{}";
		expect(JSON.parse(kept)).toEqual(JSON.parse(INK.split("\n")[1]));
		await run(page, (w) => w.a.setMode("preview"));
		await expect(page.locator(".fo-preview")).toContainText("后面。");
	});

	test("taken out while one draws, it leaves the ink and the editor as they are", async ({
		page,
	}) => {
		await open(page, {
			options: "{ plugins: [window.pen = pageInk()] }",
		});
		const text = await textBox(page);
		await start(page);
		await draw(page, text.x + 40, text.y + 150, 100);
		await page.keyboard.press("ControlOrMeta+=");
		await run(page, (w) => w.a.update({ plugins: [] }));
		await expect(page.locator(".fo-cover")).toHaveCount(0);
		await expect(page.locator(".fo-cover-bar")).toHaveCount(0);
		await expect(
			page.getByRole("button", { name: "在文字上画" }),
		).toHaveCount(0);
		expect((await textBox(page)).width).toBeCloseTo(text.width, 0);
		await page.locator(".fo-blocks [data-rich]").first().click();
		await page.keyboard.type("还能写");
		expect(await run(page, (w) => w.a.getMarkdown())).toContain("还能写");
		expect(await strokes(page)).toHaveLength(1);
		// And in again.
		await run(page, (w) => w.a.update({ plugins: [w.pen] }));
		await start(page);
		await draw(page, text.x + 40, text.y + 180, 100);
		expect(await strokes(page)).toHaveLength(2);
	});

	test("its button is there where the one it goes by is not", async ({
		page,
	}) => {
		await open(page, {
			options:
				'{ plugins: [pageInk({ toolbar: { after: "nowhere" }, keyboard: { after: "nowhere" } })], toolbar: ["bold"] }',
		});
		await start(page);
	});
});

test("without the right to write there is ink, and no pen", async ({
	page,
}) => {
	await open(page);
	const text = await textBox(page);
	await start(page);
	await draw(page, text.x + 40, text.y + 150, 100);
	await finish(page);
	await run(page, (w) => w.a.setOptions?.({ readOnly: true }));
	const value = await run(page, (w) => w.a.getMarkdown());
	await page.unrouteAll();
	await open(page, {
		value,
		options: "{ readOnly: true, plugins: [pageInk()] }",
	});
	await expect(page.locator("[data-ink]")).toHaveCount(1);
	await page.keyboard.press("ControlOrMeta+Shift+d");
	await page.waitForTimeout(300);
	await expect(page.locator(".fo-cover")).toHaveCount(0);
});

test.describe("what changed in a drawing", () => {
	/** An item is there from its place; what is drawn is the same for all. */
	const setInk = (page: Page, items: string) =>
		page.evaluate(`{
			const all = window.a.getBlocks();
			const old = all.find((b) => b.type === "ink");
			const line = (id, x, y, more) => ({ id, type: "shape", shape: "rect", x, y, w: 60, h: 12, fill: "none", stroke: "auto", strokeWidth: 2, text: "", fontSize: 16, color: "auto", textColor: "auto", align: "center", ...more });
			const next = { ...(old ?? { id: "ink", type: "ink" }), props: { width: 736, elements: ${items} } };
			window.a.store.commit(old ? all.map((b) => (b === old ? next : b)) : [...all.slice(0, 1), next, ...all.slice(1)]);
		}`);
	const OPTIONS =
		'{ plugins: [pageInk()], storageKey: "ink-changes", versions: true }';
	const LINES = Array.from({ length: 24 }, (_, i) => `第 ${i + 1} 行字。`).join(
		"\n\n",
	);
	const BEFORE =
		'[line("kept", 100, 10), line("gone", 200, 10), line("moved", 300, 10)]';
	const AFTER =
		'[line("kept", 100, 10), line("moved", 300, 90), line("new", 420, 10), line("new2", 440, 26)]';
	const states = (page: Page, within: string) =>
		page
			.locator(`${within} [data-float-box]`)
			.evaluateAll((all) =>
				all.map((el) => (el as HTMLElement).dataset.floatState),
			);

	test("the history frames each part of it, in one column and in two", async ({
		page,
	}) => {
		await open(page, { value: LINES, options: OPTIONS });
		await run(page, (w) => w.a.saveVersion("空"));
		await setInk(page, BEFORE);
		await run(page, (w) => w.a.saveVersion("三个"));
		await setInk(page, AFTER);
		await run(page, (w) => w.a.openHistory());
		const history = page.locator(".fo-versions");
		await history.locator(".fo-versions-item", { hasText: "三个" }).click();
		const row = history.locator(".fo-versions-row.is-modified");
		await expect(row).toHaveCount(1);
		// Two columns: what was on the left, what is now on the right.
		await history.getByText("双栏", { exact: true }).click();
		await expect(row.locator(".fo-versions-cell")).toHaveCount(2);
		expect(await states(page, ".fo-versions-cell.is-base")).toEqual([
			"modified",
			"removed",
		]);
		expect(await states(page, ".fo-versions-cell.is-target")).toEqual([
			"modified",
			"added",
		]);
		// No line across the text, and no numbers in it.
		expect((await row.boundingBox())?.height).toBe(0);
		await expect(row).toHaveCSS("outline-style", "none");
		for (const cell of await row.locator(".fo-versions-cell").all()) {
			expect((await cell.boundingBox())?.height).toBe(0);
			await expect(cell).toHaveCSS("background-image", "none");
			await expect(cell).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
			await expect(cell).toHaveCSS("box-shadow", "none");
		}
		await expect(row.locator(".fo-versions-badge")).toHaveCount(0);
		// One column: all of it at once.
		await history.getByText("单栏", { exact: true }).click();
		await expect(row.locator(".fo-versions-cell")).toHaveCount(0);
		expect(await states(page, ".fo-versions-row.is-modified")).toEqual([
			"was",
			"removed",
			"modified",
			"added",
		]);
		await expect(row.locator(".yb-page-was [data-ink]")).toHaveCount(2);
		// The words that it is over are there, folded or with only the changes.
		await expect(history.getByText("第 7 行字。")).toBeVisible();
		await history.getByText("仅看改动").click();
		await expect(history.locator(".fo-versions-fold")).toHaveCount(0);
		await expect(history.getByText("第 7 行字。")).toBeVisible();
		await expect(history.getByText("第 24 行字。")).toHaveCount(0);
		await expect(row.locator("[data-float-box]")).toHaveCount(4);
		// All of it is new.
		await history.locator(".fo-versions-item", { hasText: "空" }).click();
		await expect(
			history.locator(".fo-versions-row.is-added [data-float-box]"),
		).toHaveCount(1);
	});

	test("at either end of a long text a drawing is drawn", async ({ page }) => {
		const long = Array.from({ length: 3000 }, (_, i) => `第 ${i} 行。`);
		await open(page, { value: long.join("\n\n"), options: OPTIONS });
		await expect(page.locator("li[data-virtual-index]").first()).toBeVisible();
		await page.evaluate(`{
			const ink = (id) => ({ id, type: "ink", props: { width: 736, elements: [{ id, type: "sticky", x: 300, y: 0, w: 60, h: 60, text: id, fontSize: 16, color: "yellow", textColor: "auto", align: "center" }] } });
			window.a.store.commit([ink("top"), ...window.a.getBlocks(), ink("end")]);
		}`);
		await expect(page.locator('[data-ink="top"]')).toBeVisible();
		await run(page, (w) => w.a.store.scrollToBlock(w.a.getBlocks()[3000].id));
		await expect(page.locator('[data-ink="end"]')).toBeVisible();
	});

	test("a review shows it in the text, and takes it", async ({ page }) => {
		await open(page, { value: LINES, options: OPTIONS });
		await setInk(page, BEFORE);
		await page.evaluate(`(async () => {
			const before = window.a.getBlocks().find((b) => b.type === "ink");
			const elements = [before.props.elements[0], { ...before.props.elements[1], id: "new", x: 500 }];
			await window.a.review.show([{ id: "s", by: "助手", changes: [{ id: "x", group: "x", before, after: { ...before, props: { ...before.props, elements } } }] }]);
		})()`);
		const row = page.locator(".fo-review-row[data-floats]");
		await expect(row).toHaveCount(1);
		expect(await states(page, ".fo-review-row")).toEqual([
			"removed",
			"removed",
			"added",
		]);
		await page.evaluate("window.a.review.accept()");
		await expect(row).toHaveCount(0);
		expect(
			(await strokes(page)).map(({ id }) => id),
		).toEqual(["kept", "new"]);
	});
});

const tools = (page: Page) => page.locator(".fo-format-toolbar");

test.describe("what is drawn around words", () => {
	const OPTIONS = "{ plugins: [pageInk()] }";
	const select = (page: Page, words: string) =>
		page.evaluate((words) => {
			const all = document.createTreeWalker(
				document.querySelector(".fo-blocks") as Element,
				NodeFilter.SHOW_TEXT,
			);
			while (all.nextNode()) {
				const { currentNode: node } = all;
				const at = node.textContent?.indexOf(words) ?? -1;
				if (at < 0) continue;
				node.parentElement
					?.closest<HTMLElement>("[contenteditable]")
					?.focus();
				getSelection()?.setBaseAndExtent(node, at, node, at + words.length);
				return;
			}
		}, words);
	const written = (page: Page) =>
		run(page, (w) => w.a.getMarkdown().trim()) as Promise<string>;

	test("goes with the words, and no line moves for it", async ({ page }) => {
		await open(page, { value: "周五之前要交。\n\n第二段。", options: OPTIONS });
		const second = page.locator(".fo-blk", { hasText: "第二段" });
		const before = await second.boundingBox();
		await select(page, "周五之前");
		await tools(page).getByRole("button", { name: "手绘 ▾" }).click();
		await page.getByRole("button", { name: "红圈", exact: true }).click();
		const ring = page.locator(".fo-blocks [data-fo-joined]");
		await expect(ring).toHaveCSS("background-image", /^url\("data:image\/svg/);
		expect((await second.boundingBox())?.y).toBe(before?.y);
		expect(await written(page)).toBe(
			'<span style="--hand: circle red">周五之前</span>要交。\n\n第二段。',
		);
		// Bold in the middle: still one ring. Words before it take it along.
		await select(page, "五之");
		await page.keyboard.press("ControlOrMeta+b");
		await expect(ring).toHaveCount(1);
		await expect(ring).toHaveText("周五之前");
		const was = await ring.boundingBox();
		await page.keyboard.press("Home");
		await page.keyboard.type("在");
		// At its edge one goes on in it, as with a color.
		await expect(ring).toContainText("周五之前");
		expect((await ring.boundingBox())?.y).toBe(was?.y);
		await page.keyboard.press("Backspace");
		await run(page, (w) => w.a.setMode("preview"));
		await expect(
			page.locator('.fo-preview span[style*="--hand"]'),
		).toHaveText("周五之前");
		await run(page, (w) => w.a.setMode("wysiwyg"));
		await select(page, "周");
		await page.keyboard.press("ControlOrMeta+a");
		await tools(page).getByRole("button", { name: "手绘 ▾" }).click();
		await page.getByRole("button", { name: "去掉手绘" }).click();
		await expect(ring).toHaveCount(0);
	});

	test("one press gives them what was chosen last, a blue wavy line at first", async ({
		page,
	}) => {
		await open(page, { value: "周五之前要交，带上合同。", options: OPTIONS });
		const give = tools(page).getByRole("button", { name: /^手绘 (?!▾)/ });
		const arrow = tools(page).getByRole("button", { name: "手绘 ▾" });
		const field = (name: string) =>
			page.locator(".fo-palette-menu").getByRole("button", { name, exact: true });
		await expect(give).toHaveAccessibleName(/蓝波浪线/);
		await select(page, "周五");
		await give.click();
		expect(await written(page)).toBe(
			'<span style="--hand: wavy blue">周五</span>之前要交，带上合同。',
		);
		// The menu says what the words have, and each field looks like it.
		await arrow.click();
		await expect(page.locator(".fo-palette-row")).toHaveCount(4);
		await expect(page.locator(".fo-palette-row button")).toHaveCount(24);
		await expect(field("蓝波浪线")).toHaveClass("on");
		await expect(field("紫荧光").locator("span")).toHaveCSS(
			"background-image",
			/^url\("data:image\/svg/,
		);
		await field("紫荧光").click();
		await expect(give).toHaveAccessibleName(/紫荧光/);
		await select(page, "合同");
		await give.click();
		expect(await written(page)).toBe(
			'<span style="--hand: highlight purple">周五</span>之前要交，带上<span style="--hand: highlight purple">合同</span>。',
		);
		await arrow.click();
		await field("去掉手绘").click();
		expect(await written(page)).not.toContain("合同</span>");
		// Taking it off is not what the next press does.
		await expect(give).toHaveAccessibleName(/紫荧光/);
	});

	test("is over the selected words too, in place of the link", async ({
		page,
	}) => {
		await open(page, { value: "周五之前要交，带上合同。", options: OPTIONS });
		const over = page.locator(".fo-inline-toolbar");
		await select(page, "合同");
		await expect(over).toBeVisible();
		await expect(over.locator('[title^="链接"]')).toHaveCount(0);
		await over.getByRole("button", { name: "手绘 ▾" }).click();
		const menu = page.locator(".fo-palette-menu");
		await expect(menu).toBeVisible();
		await menu.getByRole("button", { name: "红圈", exact: true }).click();
		await expect(menu).toHaveCount(0);
		expect(await written(page)).toBe(
			'周五之前要交，带上<span style="--hand: circle red">合同</span>。',
		);
		// The words stay selected, and both toolbars know what was chosen.
		await expect(over).toBeVisible();
		for (const bar of [over, tools(page)])
			await expect(
				bar.getByRole("button", { name: /^手绘 (?!▾)/ }),
			).toHaveAccessibleName(/红圈/);
		// A link still has its key, and its field.
		await page.keyboard.press("ControlOrMeta+k");
		await expect(page.getByPlaceholder("粘贴或输入链接")).toBeFocused();
	});

	test("has no menu where nobody wants one, and is still drawn", async ({
		page,
	}) => {
		await open(page, {
			value: '一个<span style="--hand: wavy blue">词</span>。',
			options: "{ plugins: [pageInk({ marks: false })] }",
		});
		await expect(page.locator(".fo-blocks [data-fo-joined]")).toHaveText("词");
		await expect(page.getByRole("button", { name: "手绘" })).toHaveCount(0);
	});
});

/* ------------------------------ other widths ----------------------------- */

const STORY =
	"周五之前要交季度报告，下周三上午十点在三楼会议室和小李开会，记得带上合同原件和打印好的方案，还有上次会议的记录。";
const WORDS = ["这是开头的一段。", STORY, "买牛奶", STORY, "结尾。"].join("\n\n");

/** Where these words are, line by line. */
const placeOf = (page: Page, root: string, text: string) =>
	page.evaluate(
		([root, text]) => {
			const within = document.querySelector(root);
			if (!within) throw new Error(`no ${root}`);
			const walker = document.createTreeWalker(within, NodeFilter.SHOW_TEXT);
			while (walker.nextNode()) {
				const at = walker.currentNode.textContent?.indexOf(text) ?? -1;
				if (at < 0) continue;
				const range = document.createRange();
				range.setStart(walker.currentNode, at);
				range.setEnd(walker.currentNode, at + text.length);
				return [...range.getClientRects()].map(({ x, y, width, height }) => ({
					x,
					y,
					w: width,
					h: height,
				}));
			}
			throw new Error(`no ${text}`);
		},
		[root, text],
	);
/** Where the strokes are, as they are seen. */
const drawnAt = (page: Page, root: string) =>
	page.evaluate(
		(root) =>
			[...document.querySelectorAll(`${root} svg g[data-id]`)].map((el) => {
				const { x, y, width, height } = el.getBoundingClientRect();
				return { x, y, w: width, h: height };
			}),
		root,
	);
type Seen = { x: number; y: number; w: number; h: number };
/** It is around them, and not much larger. */
const isAround = (stroke: Seen, words: Seen) => {
	expect(stroke.x).toBeLessThan(words.x + 2);
	expect(stroke.x + stroke.w).toBeGreaterThan(words.x + words.w - 2);
	expect(stroke.w).toBeLessThan(words.w + 30);
	expect(stroke.y).toBeLessThan(words.y + 4);
	expect(stroke.y + stroke.h).toBeGreaterThan(words.y + words.h - 4);
	expect(stroke.h).toBeLessThan(words.h + 24);
};
async function circle(page: Page, { x, y, w, h }: Seen) {
	const at = (i: number) => {
		const angle = (i / 24) * 2 * Math.PI;
		return [
			x + w / 2 - (w / 2 + 6) * Math.cos(angle),
			y + h / 2 - (h / 2 + 4) * Math.sin(angle),
		] as const;
	};
	await page.mouse.move(...at(0));
	await page.mouse.down();
	for (let i = 1; i <= 24; i++) await page.mouse.move(...at(i));
	await page.mouse.up();
}

test("what is drawn stays at its words where the text is narrower", async ({
	page,
}, info) => {
	await page.setViewportSize({ width: 1100, height: 800 });
	await open(page, { value: WORDS });
	const text = ".fo-blocks";
	const [room] = await placeOf(page, text, "打印好");
	const [milk] = await placeOf(page, text, "买牛奶");
	const long = "小李开会，记得带上合同原件";
	const [line] = await placeOf(page, text, long);
	await start(page);
	await circle(page, room);
	await draw(page, line.x, line.y + line.h + 1, line.w);
	// A tick in two strokes, right of the words.
	await draw(page, milk.x + milk.w + 20, milk.y + 8, 8, 8);
	await draw(page, milk.x + milk.w + 28, milk.y + 16, 14, -14);
	await finish(page);
	const before = await drawnAt(page, text);
	expect(before).toHaveLength(4);
	isAround(before[0], room);
	const doc = await run(page, (w) => JSON.stringify(w.a.getBlocks()));

	for (const width of [390, 560]) {
		await page.setViewportSize({ width, height: 800 });
		// The page itself may still be on its way to that width.
		const check = async (root: string) => {
			const [now] = await placeOf(page, root, "打印好");
			const [milkNow] = await placeOf(page, root, "买牛奶");
			const rows = (await placeOf(page, root, long)).filter(({ w }) => w > 4);
			expect(await drawnAt(page, root)).toHaveLength(3 + rows.length);
			const all = await drawnAt(page, root);
			isAround(all[0], now);
			// Along every line that its words are on now.
			rows.forEach((row, i) => {
				const under = all[1 + i];
				expect(Math.abs(under.x - row.x)).toBeLessThan(6);
				expect(Math.abs(under.w - row.w)).toBeLessThan(10);
				expect(Math.abs(under.y - row.y - row.h)).toBeLessThan(6);
			});
			for (const tick of all.slice(-2)) {
				expect(tick.x).toBeGreaterThan(milkNow.x + milkNow.w);
				expect(tick.y + tick.h).toBeGreaterThan(milkNow.y - 4);
				expect(tick.y).toBeLessThan(milkNow.y + milkNow.h + 4);
			}
		};
		await expect(() => check(text)).toPass({ timeout: 5000 });
		await page.screenshot({ path: info.outputPath(`narrow-${width}.png`) });
		await run(page, (w) => w.a.setMode("preview"));
		await page.locator(".fo-preview").waitFor();
		await expect(() => check(".fo-preview")).toPass({ timeout: 5000 });
		await page.screenshot({ path: info.outputPath(`preview-${width}.png`) });
		await run(page, (w) => w.a.setMode("wysiwyg"));
		await page.locator(text).waitFor();
	}
	// To look at it changes nothing.
	expect(await run(page, (w) => JSON.stringify(w.a.getBlocks()))).toBe(doc);
	await page.setViewportSize({ width: 1100, height: 800 });
	await expect
		.poll(async () =>
			(await drawnAt(page, text)).map(({ x, y }) => [
				Math.round(x),
				Math.round(y),
			]),
		)
		.toEqual(before.map(({ x, y }) => [Math.round(x), Math.round(y)]));
});

test("what is drawn on a narrow page is at its words on a wide one, and moves with what is written", async ({
	page,
}) => {
	await page.setViewportSize({ width: 390, height: 800 });
	await open(page, { value: WORDS });
	const text = ".fo-blocks";
	const [room] = await placeOf(page, text, "打印好");
	await start(page);
	await circle(page, room);
	await finish(page);
	await page.setViewportSize({ width: 1100, height: 800 });
	const check = async () => {
		const [now] = await placeOf(page, text, "打印好");
		await expect
			.poll(async () => {
				const [it] = await drawnAt(page, text);
				return Math.abs(it.x + it.w / 2 - now.x - now.w / 2);
			})
			.toBeLessThan(5);
		const [it] = await drawnAt(page, text);
		isAround(it, now);
		return now;
	};
	const was = await check();
	// Words before them in the paragraph: it goes along.
	const [first] = await placeOf(page, text, "周五之前");
	await page.mouse.click(first.x + 1, first.y + first.h / 2);
	await page.keyboard.type("Note: ");
	const now = await check();
	expect(now.x).toBeGreaterThan(was.x + 20);
	// Drawn on again there, all of it is still one circle that can be undone.
	await start(page);
	const [milk] = await placeOf(page, text, "买牛奶");
	await circle(page, milk);
	await page.keyboard.press("ControlOrMeta+z");
	await finish(page);
	expect(await strokes(page)).toHaveLength(1);
	await check();
});

test("what is drawn on one device is on the other, at the same words", async ({
	page,
	browser,
}) => {
	const core = createServerCore({
		storage: createMemoryStorage(),
		authorize: () => true,
	});
	const handle = createFetchHandler(core, { prefix: "/sync" });
	const small = await browser.newPage({
		viewport: { width: 390, height: 800 },
	});
	const serve = async (each: Page) => {
		await open(each, {
			head: 'import { createHttpSync } from "/sync.js";',
			value: each === page ? WORDS : "",
			options:
				'{ plugins: [pageInk()], storageKey: "both", sync: createHttpSync({ url: "/sync", docId: "a", pushDelay: 50, pullInterval: 300 }) }',
			sync: handle,
		});
	};
	await page.setViewportSize({ width: 1100, height: 800 });
	await serve(page);
	await start(page);
	const [words] = await placeOf(page, ".fo-blocks", "打印好");
	await circle(page, words);
	await finish(page);
	await run(page, (w) => w.a.sync.flush());

	await serve(small);
	const isThere = async (each: Page, text: string, i: number) => {
		const [words] = await placeOf(each, ".fo-blocks", text);
		const seen = await drawnAt(each, ".fo-blocks");
		isAround(seen[i], words);
	};
	await expect(() => isThere(small, "打印好", 0)).toPass();
	// Seeing it changes nothing of it.
	expect(await ink(small)).toEqual(await ink(page));

	// And back: drawn on the small one, while the other is open.
	await start(small);
	const [milk] = await placeOf(small, ".fo-blocks", "买牛奶");
	await circle(small, milk);
	await finish(small);
	await expect.poll(async () => (await strokes(page)).length).toBe(2);
	expect(await ink(page)).toEqual(await ink(small));
	await expect(() => isThere(page, "打印好", 0)).toPass();
	await expect(() => isThere(page, "买牛奶", 1)).toPass();
	await small.close();
});

test("a picture is one thing: a tap on a part of it takes all of it", async ({
	page,
}) => {
	// Two squares with something in them, as the assistant draws.
	const part = (id: string, x: number, fill: string) => ({
		id,
		size: 8,
		group: "g",
		color: "none",
		fill,
		x,
		y: 10,
		w: 40,
		h: 40,
		points: "AA8BgUAAAgUAhUAAAhUA",
	});
	const props = {
		width: 736,
		about: "a flower",
		elements: [part("one", 300, "#ff9db8"), part("two", 340, "#ffd34e")],
	};
	await open(page, {
		value: `买牛奶\n\n\`\`\`block:ink\n${JSON.stringify({ props })}\n\`\`\`\n\n${LINES.slice(0, 12).join("\n\n")}`,
	});
	await start(page);
	await pen(page, "lasso").click();
	const at = async (i: number) => {
		const box = await page
			.locator(".fo-blocks svg g[data-id]")
			.nth(i)
			.boundingBox();
		if (!box) throw new Error("not there");
		return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
	};
	const from = await at(0);
	// Inside, where there is no line.
	await page.mouse.click(from.x, from.y);
	await expect(page.locator(".yb-page-frame")).toBeVisible();
	await draw(page, from.x, from.y, 30, 260);
	await finish(page);
	const [block, ...others] = (await run(page, (w) =>
		// biome-ignore lint/suspicious/noExplicitAny: blocks of any plugin
		w.a.getBlocks().filter((b: any) => b.type === "ink"),
	)) as { props: typeof props }[];
	expect(others).toEqual([]);
	expect(block.props.about).toBe("a flower");
	expect(block.props.elements.map(({ fill }) => fill)).toEqual([
		"#ff9db8",
		"#ffd34e",
	]);
	const [one, two] = [await at(0), await at(1)];
	expect(one.y - from.y).toBeGreaterThan(200);
	expect(two.x - one.x).toBeCloseTo(40, 0);
});
