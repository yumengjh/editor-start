import { readFileSync } from "node:fs";
import { devices, expect, type Page, test } from "@playwright/test";

/*
 * The editor on a phone: a finger as the pointer, and a keyboard that only
 * shows as a smaller visual viewport. Chromium has no phone keyboard to open,
 * so the tests shrink a stand-in viewport and send the input events that
 * phone keyboards send. Real keyboards need checking by hand.
 */

const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];
test.use(phone);

const dist = new URL("../packages/folio/dist/", import.meta.url);
const SVG =
	'<svg xmlns="http://www.w3.org/2000/svg" width="300" height="150"><rect width="300" height="150" fill="#59c"/></svg>';
const KEYBOARD = 300;

async function open(
	page: Page,
	value: string,
	options = "{}",
	// Some of what browsers have is only there on a secure page.
	origin = "http://folio.test",
) {
	await page.addInitScript(() => {
		const vv = new EventTarget() as EventTarget & Record<string, number>;
		Object.assign(vv, { offsetTop: 0, offsetLeft: 0, scale: 1 });
		Object.defineProperty(vv, "width", { get: () => window.innerWidth });
		let covered = 0;
		Object.defineProperty(vv, "height", {
			get: () => window.innerHeight - covered,
		});
		Object.defineProperty(window, "visualViewport", { value: vv });
		Object.assign(window, {
			keyboard: (height: number) => {
				covered = height;
				vv.dispatchEvent(new Event("resize"));
			},
		});
	});
	await page.route(`${origin}/**`, (route) => {
		const name = new URL(route.request().url()).pathname.slice(1);
		if (!name)
			return route.fulfill({
				contentType: "text/html",
				body: `<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body style="margin:0"><div id="a" style="height:100vh"></div><script type="module">
import { createEditor, defineBlock } from "/folio.standalone.js";
window.a = createEditor("#a", { locale: "zh", versions: false, defaultValue: ${JSON.stringify(value)}, ...(${options}) });
</script></body></html>`,
			});
		if (name.endsWith(".svg"))
			return route.fulfill({ contentType: "image/svg+xml", body: SVG });
		return route.fulfill({
			contentType: name.endsWith(".css") ? "text/css" : "text/javascript",
			body: readFileSync(new URL(name, dist)),
		});
	});
	await page.goto(`${origin}/`);
	await page.locator("[data-rich]").first().waitFor();
}

// biome-ignore lint/suspicious/noExplicitAny: the page's globals
const run = <T>(page: Page, fn: (w: any) => T) =>
	page.evaluate(`(${fn.toString()})(window)`) as Promise<T>;
const markdown = (page: Page) =>
	page.evaluate(
		() =>
			(
				window as unknown as { a: { getMarkdown(): string } }
			).a.getMarkdown() as string,
	);
const keyboard = (page: Page, height: number) =>
	page.evaluate(
		(h) =>
			(window as unknown as { keyboard(h: number): void }).keyboard(h),
		height,
	);
const bar = (page: Page) => page.getByRole("toolbar", { name: "键盘工具栏" });
const button = (page: Page, name: string) =>
	bar(page).getByRole("button", { name, exact: true });
const rich = (page: Page, index = 0) =>
	page.locator(".fo-blocks [data-rich]").nth(index);

/** Put the caret in a block; `at` counts characters. */
async function caret(page: Page, index: number, at: number, to = at) {
	await rich(page, index).tap();
	await rich(page, index).evaluate(
		(el, [from, to]) => {
			const node = el.firstChild ?? el;
			window.getSelection()?.setBaseAndExtent(node, from, node, to);
		},
		[at, to],
	);
}

/** An event a phone keyboard sends with no usable key event before it. */
const input = (page: Page, inputType: string, data: string | null = null) =>
	page.evaluate(
		([inputType, data]) =>
			document.activeElement?.dispatchEvent(
				new InputEvent("beforeinput", {
					inputType: inputType as string,
					data,
					bubbles: true,
					cancelable: true,
				}),
			),
		[inputType, data],
	);

test("the toolbar sits on the keyboard and the text stays above it", async ({
	page,
}) => {
	const lines = Array.from({ length: 40 }, (_, i) => `第 ${i} 行`);
	await open(page, lines.join("\n\n"));
	await expect(bar(page)).toHaveCount(0);
	await expect(page.locator(".fo-format-toolbar")).toHaveCount(0);

	await rich(page, 12).tap();
	await expect(bar(page)).toBeVisible();
	await keyboard(page, KEYBOARD);
	const height = page.viewportSize()?.height ?? 0;
	const box = await page.locator(".fo-dock").boundingBox();
	expect((box?.y ?? 0) + (box?.height ?? 0)).toBeCloseTo(height - KEYBOARD, 0);

	const text = await rich(page, 12).boundingBox();
	expect((text?.y ?? 0) + (text?.height ?? 0)).toBeLessThanOrEqual(box?.y ?? 0);
	const scroller = await page.locator(".fo-editor-scroller").boundingBox();
	expect((scroller?.y ?? 0) + (scroller?.height ?? 0)).toBeLessThanOrEqual(
		(box?.y ?? 0) + 1,
	);

	await button(page, "收起键盘").tap();
	await keyboard(page, 0);
	await expect(bar(page)).toHaveCount(0);
	expect(
		await run(page, (w) => w.a.root.style.getPropertyValue("--fo-dock")),
	).toBe("");
});

test("the toolbar is as wide as the screen, or as the editor beside a list", async ({
	page,
}) => {
	await open(page, "一行");
	const dock = page.locator(".fo-dock");
	await rich(page).tap();
	await expect(bar(page)).toBeVisible();
	const { width = 0 } = page.viewportSize() ?? {};
	expect(await dock.boundingBox()).toMatchObject({ x: 0, width });

	// A tablet, with something of its own at the left
	await page.setViewportSize({ width: 1024, height: 768 });
	await page.addStyleTag({ content: "#a { margin-left: 360px }" });
	await keyboard(page, KEYBOARD);
	await expect
		.poll(() => dock.boundingBox())
		.toMatchObject({ x: 360, width: 1024 - 360 });
	const strip = await bar(page).boundingBox();
	expect(strip?.x).toBeGreaterThanOrEqual(360);
	expect((strip?.x ?? 0) + (strip?.width ?? 0)).toBeLessThanOrEqual(1024);

	// Its panels grow out of it, and stay inside as well
	await button(page, "插入").tap();
	const panel = await page.locator(".fo-dock-panel").first().boundingBox();
	expect(panel?.x).toBeGreaterThanOrEqual(360);

	// Margins of a page are not something of their own
	await page.addStyleTag({ content: "#a { margin: 0 40px }" });
	await keyboard(page, 0);
	await expect
		.poll(() => dock.boundingBox())
		.toMatchObject({ x: 0, width: 1024 });
});

/** One finger along the points, as a phone's screen reports it. */
async function drag(page: Page, points: [number, number][]) {
	const cdp = await page.context().newCDPSession(page);
	const send = (type: string, at?: [number, number]) =>
		cdp.send("Input.dispatchTouchEvent", {
			type: type as "touchMove",
			touchPoints: at ? [{ x: at[0], y: at[1] }] : [],
		});
	await send("touchStart", points[0]);
	for (const at of points.slice(1)) await send("touchMove", at);
	return () => send("touchEnd");
}

test("one strip of buttons: pulled down it puts the keyboard away, sideways it slides", async ({
	page,
}) => {
	await open(page, "一");
	await rich(page).tap();
	await keyboard(page, KEYBOARD);
	await expect(bar(page)).toBeVisible();
	const row = page.locator(".fo-dock-items");
	const names = await row
		.getByRole("button")
		.evaluateAll((all) => all.map((b) => b.getAttribute("aria-label")));
	expect(names[0]).toBe("插入");
	expect(names.at(-1)).toBe("收起键盘");
	await expect(row).toHaveAttribute("data-after");
	await expect(row).not.toHaveAttribute("data-before");
	const box = await bar(page).boundingBox();
	const y = (box?.y ?? 0) + 24;
	const line = (from: number, to: number) =>
		Array.from({ length: 9 }, (_, i) => from + ((to - from) * i) / 8);

	// Sideways, also with a finger that strays down.
	const slid = await drag(
		page,
		line(300, 60).map((x, i) => [x, y + i * 5]),
	);
	await slid();
	await expect(row).toHaveAttribute("data-before");
	await expect(rich(page)).toBeFocused();

	// Not far enough: it gives a little and comes back.
	const short = await drag(
		page,
		line(y, y + 22).map((to) => [200, to]),
	);
	const pull = () =>
		bar(page).evaluate((el) => el.style.getPropertyValue("--fo-pull"));
	await expect.poll(pull).not.toBe("");
	await short();
	await expect.poll(pull).toBe("");
	await expect(rich(page)).toBeFocused();
	expect(await markdown(page)).toBe("一\n");

	// Far enough, before the finger lifts; from a button that is off, too.
	await row.evaluate((el) => {
		el.scrollLeft = 0;
	});
	await expect(button(page, "撤销")).toBeDisabled();
	const undo = await button(page, "撤销").boundingBox();
	const lift = await drag(
		page,
		line(y, y + 60).map((to) => [(undo?.x ?? 0) + 20, to]),
	);
	await expect(rich(page)).not.toBeFocused();
	await expect(page.locator(".fo-dock")).toHaveCount(0);
	await lift();
	await expect(rich(page)).not.toBeFocused();
});

test("pulling the toolbar down can be switched off", async ({ page }) => {
	await open(page, "一", "{ keyboardPullDown: false }");
	await rich(page).tap();
	await keyboard(page, KEYBOARD);
	const box = await bar(page).boundingBox();
	const y = (box?.y ?? 0) + 24;
	const lift = await drag(
		page,
		[0, 15, 30, 45, 60].map((by) => [200, y + by]),
	);
	await lift();
	await page.waitForTimeout(400);
	await expect(rich(page)).toBeFocused();
	await expect(bar(page)).toBeVisible();
	await button(page, "收起键盘").tap();
	await expect(rich(page)).not.toBeFocused();
});

/** Counts how often the toolbar was added, and shown. */
const watchDock = (page: Page) =>
	page.evaluate(() => {
		const seen = { added: 0, opened: 0, tops: [] as number[] };
		Object.assign(window, { seen });
		new MutationObserver((records) => {
			for (const { type, target, addedNodes } of records) {
				if (type === "childList") {
					for (const node of addedNodes)
						if (node instanceof Element && node.matches(".fo-dock")) seen.added++;
				} else if (
					target instanceof Element &&
					target.matches(".fo-dock[data-open]")
				) {
					seen.opened++;
					seen.tops.push(target.getBoundingClientRect().bottom);
				}
			}
		}).observe(document.body, {
			childList: true,
			subtree: true,
			attributes: true,
			attributeFilter: ["data-open"],
		});
	});

test("the toolbar waits for the keyboard, and stays through taps beside the text", async ({
	page,
}) => {
	await open(page, "一\n\n二");
	await watchDock(page);
	await rich(page).tap();
	await expect(page.locator(".fo-dock")).toHaveCount(1);
	await expect(page.locator(".fo-dock")).toBeHidden();
	await keyboard(page, KEYBOARD);
	await expect(bar(page)).toBeVisible();
	const height = page.viewportSize()?.height ?? 0;

	// Below the last block, slowly: the field used to lose the focus on the way.
	await page.evaluate(() => {
		Object.assign(window, { lost: 0 });
		document.addEventListener("focusout", (e) => {
			if (!e.relatedTarget) (window as unknown as { lost: number }).lost++;
		});
	});
	const area = await page.locator(".fo-page").boundingBox();
	// The margin beside a line: nothing to do there, and nothing lost.
	const line = await rich(page, 1).boundingBox();
	await page.touchscreen.tap(4, (line?.y ?? 0) + 8);
	await expect(rich(page)).toBeFocused();
	expect(await run(page, (w) => w.lost)).toBe(0);
	// Below the text: on in a new line.
	await page.touchscreen.tap((area?.x ?? 0) + 100, 240);
	await expect(rich(page, 2)).toBeFocused();
	await page.waitForTimeout(400);
	const seen = await run(page, (w) => w.seen);
	expect(seen.added).toBe(1);
	expect(seen.opened).toBe(1);
	// Shown in its place on the keyboard, not at the bottom first.
	expect(seen.tops[0]).toBeCloseTo(height - KEYBOARD, 0);
});

test("the toolbar leaves with a keyboard that the system put away", async ({
	page,
}) => {
	await open(page, "一\n\n二");
	await rich(page).tap();
	await keyboard(page, KEYBOARD);
	await expect(bar(page)).toBeVisible();
	// Closed and open again as the focus moves on: nothing happens.
	await keyboard(page, 0);
	await rich(page, 1).tap();
	await keyboard(page, KEYBOARD);
	await page.waitForTimeout(400);
	await expect(rich(page, 1)).toBeFocused();
	await expect(bar(page)).toBeVisible();

	// Android's back button: the focus stays in the text.
	await keyboard(page, 0);
	await expect(rich(page, 1)).not.toBeFocused();
	await expect(page.locator(".fo-dock")).toHaveCount(0);
	await rich(page, 1).tap();
	await keyboard(page, KEYBOARD);
	await expect(bar(page)).toBeVisible();
});

test("a panel takes the keyboard's place and keeps the caret", async ({
	page,
}) => {
	await open(page, "开头结尾");
	await caret(page, 0, 2);
	await keyboard(page, KEYBOARD);
	const before = await bar(page).boundingBox();

	await button(page, "插入").tap();
	// Still sliding away: the toolbar must not jump.
	expect((await bar(page).boundingBox())?.y).toBeCloseTo(before?.y ?? 0, 0);
	await keyboard(page, 0);
	expect((await bar(page).boundingBox())?.y).toBeCloseTo(before?.y ?? 0, 0);
	await expect(rich(page)).toBeFocused();
	await expect(rich(page)).toHaveAttribute("inputmode", "none");

	await button(page, "回到键盘").tap();
	await expect(rich(page)).not.toHaveAttribute("inputmode");
	await keyboard(page, KEYBOARD);
	await expect(page.locator(".fo-dock-panel")).toHaveCount(0);
	await page.keyboard.type("中");
	expect(await markdown(page)).toBe("开头中结尾\n");

	await button(page, "插入").tap();
	await page.locator(".fo-dock-panel").getByText("待办", { exact: false }).tap();
	await page.keyboard.type("买水");
	expect(await markdown(page)).toBe("开头中结尾\n\n- [ ] 买水\n");
});

/** Every place the toolbar's buttons have from now on, frame by frame. */
const watchBar = (page: Page) =>
	page.evaluate(() => {
		const tops = new Set<number>();
		Object.assign(window, { tops });
		const look = () => {
			const bar = document.querySelector(".fo-dock-bar");
			if (bar) tops.add(Math.round(bar.getBoundingClientRect().top));
			requestAnimationFrame(look);
		};
		look();
	});
const barTops = (page: Page) =>
	run(page, (w) => [...w.tops]) as Promise<number[]>;

test("from a panel back to a sliding keyboard, the toolbar does not move", async ({
	page,
}) => {
	await open(page, "一");
	await rich(page).tap();
	await keyboard(page, KEYBOARD);
	await expect(bar(page)).toBeVisible();
	await watchBar(page);
	// Inside the page: sent one by one, a busy computer would let the keyboard
	// stand still halfway, and the toolbar is right to go there then.
	const slide = (heights: number[]) =>
		page.evaluate(async (steps) => {
			for (const height of steps) {
				(window as unknown as { keyboard(h: number): void }).keyboard(height);
				await new Promise((done) => setTimeout(done, 30));
			}
		}, heights);
	await button(page, "插入").tap();
	await slide([250, 180, 130, 60, 0]);
	await button(page, "回到键盘").tap();
	await slide([60, 130, 180, 250, KEYBOARD]);
	await expect(page.locator(".fo-dock-panel")).toHaveCount(0);
	expect(await barTops(page)).toHaveLength(1);
	// Another keyboard, not as high: the toolbar goes there once it stands.
	await button(page, "插入").tap();
	await slide([130, 0]);
	await button(page, "回到键盘").tap();
	await slide([130, 200, 240]);
	await expect(page.locator(".fo-dock-panel")).toHaveCount(0);
	await expect.poll(() => barTops(page)).toHaveLength(2);
});

test("the floating emoji panel: its tabs stay, and go to their group", async ({
	page,
}) => {
	await open(page, "一二三", '{ keyboardPanels: "popover" }');
	await caret(page, 0, 2);
	await keyboard(page, KEYBOARD);
	await button(page, "表情").tap();
	const popover = page.locator('.fo-dock-popover[data-open][data-panel="emoji"]');
	await expect(popover).toBeVisible();
	const tabs = popover.locator(".fo-emoji-tab");
	const heading = popover.locator("section").last().locator("h3");
	await expect(heading).not.toBeInViewport();
	// It grows out of its button first.
	await popover.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((each) => each.finished)));
	const before = await tabs.last().boundingBox();
	await tabs.last().tap();
	await expect(heading).toBeInViewport();
	expect(await tabs.last().boundingBox()).toEqual(before);
	await popover.locator("section").last().locator("[data-emoji]").first().tap();
	expect(await markdown(page)).toMatch(/^一二.+三\n$/u);
	await expect(popover).toBeVisible();
});

test("popover panels leave the keyboard, the caret and the toolbar alone", async ({
	page,
}) => {
	await open(page, "一二三", '{ keyboardPanels: "popover" }');
	await caret(page, 0, 2);
	await keyboard(page, KEYBOARD);
	await expect(bar(page)).toBeVisible();
	await watchBar(page);
	const popover = page.locator(".fo-dock-popover[data-open]");
	const lost = await page.evaluateHandle(() => {
		const seen: string[] = [];
		document.addEventListener("focusout", () => seen.push("focusout"));
		return seen;
	});

	await button(page, "插入").tap();
	await expect(popover).toBeVisible();
	await expect(button(page, "插入")).toHaveAttribute("aria-expanded", "true");
	await expect(button(page, "收起键盘")).toBeVisible();
	await page.waitForTimeout(400);
	const box = await popover.boundingBox();
	const plus = await button(page, "插入").boundingBox();
	const strip = await bar(page).boundingBox();
	expect(box?.x).toBeGreaterThanOrEqual(8);
	expect(box?.y).toBeGreaterThanOrEqual(0);
	expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThan(strip?.y ?? 0);
	// It grows out of the middle of its button.
	const [x, y] = await popover.evaluate((el) =>
		getComputedStyle(el).transformOrigin.split(" ").map(Number.parseFloat),
	);
	expect((box?.x ?? 0) + x).toBeCloseTo((plus?.x ?? 0) + (plus?.width ?? 0) / 2, 0);
	expect((box?.y ?? 0) + y).toBeCloseTo((strip?.y ?? 0) + (strip?.height ?? 0) / 2, 0);

	// One at a time; the same button, Escape and a tap beside it close it.
	await button(page, "文字样式").tap();
	await expect(page.locator(".fo-dock-popover")).toHaveCount(1);
	await popover.getByRole("button", { name: "粗体" }).tap();
	await expect(popover).toBeVisible();
	await button(page, "文字样式").tap();
	await expect(page.locator(".fo-dock-popover")).toHaveCount(0);
	await button(page, "插入").tap();
	await page.keyboard.press("Escape");
	await expect(page.locator(".fo-dock-popover")).toHaveCount(0);
	await button(page, "插入").tap();
	await expect(popover).toBeVisible();
	// Above it: all the way open it leaves 11px.
	await page.touchscreen.tap(200, 4);
	await expect(page.locator(".fo-dock-popover")).toHaveCount(0);

	await expect(rich(page)).toBeFocused();
	expect(await lost.jsonValue()).toEqual([]);
	expect(await rich(page).getAttribute("inputmode")).toBeNull();
	expect(
		await page.evaluate(() => window.getSelection()?.anchorOffset),
	).toBeGreaterThan(0);
	expect(await barTops(page)).toHaveLength(1);

	await button(page, "插入").tap();
	await popover.getByRole("button", { name: "分割线" }).tap();
	await expect.poll(() => markdown(page)).toContain("---");
	await expect(page.locator(".fo-dock-popover")).toHaveCount(0);
});

test("the line being styled stays in view above its popover", async ({
	page,
}) => {
	const lines = Array.from({ length: 30 }, (_, i) => `第 ${i} 行`);
	await open(page, lines.join("\n\n"), '{ keyboardPanels: "popover" }');
	await rich(page, 0).tap();
	await keyboard(page, KEYBOARD);
	await rich(page, 29).scrollIntoViewIfNeeded();
	await caret(page, 29, 2);
	const at = () => rich(page, 29).boundingBox();
	const before = await at();
	await button(page, "文字样式").tap();
	const popover = page.locator(".fo-dock-popover[data-open]");
	await expect(popover).toBeVisible();
	// Not while it is still small and out of the way.
	await expect
		.poll(() => popover.evaluate((el) => getComputedStyle(el).transform))
		.toBe("none");
	const covered = async () => {
		const line = await at();
		const top = (await popover.boundingBox())?.y ?? 0;
		return Math.max(0, (line?.y ?? 0) + (line?.height ?? 0) - top);
	};
	await expect.poll(covered).toBe(0);
	expect((await at())?.y).toBeGreaterThanOrEqual(0);
	await button(page, "文字样式").tap();
	await expect
		.poll(async () => Math.round((await at())?.y ?? 0))
		.toBe(Math.round(before?.y ?? 0));
});

test("without room above the toolbar, a popover takes the keyboard's place", async ({
	page,
}) => {
	await page.setViewportSize({ width: 740, height: 360 });
	await open(page, "一", '{ keyboardPanels: "popover" }');
	await rich(page).tap();
	await keyboard(page, 200);
	await button(page, "插入").tap();
	await expect(page.locator(".fo-dock-panel")).toBeVisible();
	await expect(page.locator(".fo-dock-popover")).toHaveCount(0);
	await expect(rich(page)).toHaveAttribute("inputmode", "none");
	await button(page, "回到键盘").tap();
	await expect(rich(page)).not.toHaveAttribute("inputmode", "none");
});

test("buttons follow the caret, and style, undo and redo stay in place", async ({
	page,
}) => {
	await open(
		page,
		"正文\n\n- 一\n- 二\n\n| a | b |\n| --- | --- |\n| c | d |\n\n```\nx\n```\n",
	);
	const names = () =>
		bar(page)
			.locator(".fo-dock-items button")
			.evaluateAll((all) =>
				all.slice(1, -1).map((b) => b.getAttribute("aria-label")),
			);
	const fixed = ["文字样式", "撤销", "重做"];
	await caret(page, 0, 1);
	await expect.poll(async () => (await names()).slice(0, 6)).toEqual([
		"标题",
		"待办列表",
		"无序列表",
		...fixed,
	]);
	await caret(page, 0, 0, 2);
	await expect.poll(async () => (await names()).slice(0, 3)).toEqual(["粗体", "背景颜色", "文字样式"]);
	await button(page, "粗体").tap();
	await button(page, "背景颜色").tap();
	expect(await markdown(page)).toContain(
		'<span style="background-color: #ffd00059">**正文**</span>',
	);

	await caret(page, 2, 0);
	await expect.poll(async () => (await names()).slice(0, 6)).toEqual([
		"无序列表",
		"有序列表",
		"待办列表",
		...fixed,
	]);
	await button(page, "增加缩进").tap();
	expect(await markdown(page)).toContain("- 一\n  - 二");
	await button(page, "待办列表").tap();
	await button(page, "勾选").tap();
	expect(await markdown(page)).toContain("- [x] 二");

	await page.locator("[data-cell='1:0'] [data-rich]").tap();
	await expect.poll(async () => (await names()).slice(3, 6)).toEqual(fixed);
	await button(page, "在下方插入行").tap();
	await expect(page.locator("tr")).toHaveCount(3);
	await expect(page.locator("[data-cell='2:0'] [data-rich]")).toBeFocused();
	await button(page, "删除行").tap();
	await expect(page.locator("tr")).toHaveCount(2);

	await page.locator(".fo-code-area-input").tap();
	await expect
		.poll(async () => (await names()).slice(0, 5))
		.toEqual(["减少缩进", "增加缩进", "行高亮", "撤销", "重做"]);
});

test("the toolbar stays with what one works on", async ({ page }) => {
	await open(page, "一二三四\n\n五六\n\n七八");
	// Text that was formatted is still selected after undo.
	await caret(page, 0, 0, 2);
	await button(page, "粗体").tap();
	await button(page, "撤销").tap();
	await expect
		.poll(() => page.evaluate(() => getSelection()?.toString()))
		.toBe("一二");

	// A copy appears below; the caret, and the keyboard with it, stays.
	await caret(page, 0, 2);
	await button(page, "复制块").tap();
	expect(await markdown(page)).toBe("一二三四\n\n一二三四\n\n五六\n\n七八\n");
	await expect(page.locator(".fo-blk.selected")).toHaveCount(0);
	await page.keyboard.type("x");
	expect(await markdown(page)).toMatch(/^一二x三四\n\n一二三四\n/);
	// Undo goes back to where the letter was, not beside it.
	await button(page, "撤销").tap();
	await page.keyboard.type("y");
	expect(await markdown(page)).toMatch(/^一二y三四\n/);

	// Whole blocks stay selected, or there is no toolbar to redo with.
	await button(page, "选择块").tap();
	await button(page, "下移").tap();
	const moved = await markdown(page);
	await button(page, "撤销").tap();
	await expect(page.locator(".fo-blk.selected")).toHaveCount(1);
	await button(page, "重做").tap();
	expect(await markdown(page)).toBe(moved);
	await expect(page.locator(".fo-blk.selected")).toHaveCount(1);
});

test("style and emoji panels act at the caret", async ({ page }) => {
	await open(page, "你好");
	await caret(page, 0, 2);
	await button(page, "文字样式").tap();
	const panel = page.locator(".fo-dock-panel");
	await panel.getByRole("button", { name: "粗体" }).tap();
	await expect(panel.getByRole("button", { name: "粗体" })).toHaveAttribute(
		"aria-pressed",
		"true",
	);
	// The choice survives the way back to the keyboard.
	await button(page, "回到键盘").tap();
	await page.keyboard.type("x");
	expect(await markdown(page)).toBe("你好**x**\n");

	await button(page, "文字样式").tap();
	await panel.getByRole("button", { name: "二级标题" }).tap();
	expect(await markdown(page)).toBe("## 你好**x**\n");
	await expect(rich(page)).toHaveAttribute("inputmode", "none");

	await button(page, "表情").tap();
	await panel.locator("[data-emoji]").first().tap();
	await panel.locator("[data-emoji]").first().tap();
	expect((await markdown(page)).match(/\p{Extended_Pictographic}/gu)).toHaveLength(2);
	await expect(panel).toBeVisible();
});

test("headings are one tap away, step by step and directly", async ({
	page,
}) => {
	await open(page, "计划\n\n正文");
	await caret(page, 0, 2);
	for (const expected of ["# 计划", "## 计划", "### 计划", "计划"]) {
		await button(page, "标题").tap();
		expect(await markdown(page)).toBe(`${expected}\n\n正文\n`);
		await expect(rich(page)).toBeFocused();
	}
	await run(page, (w) => w.a.setMode("source"));
	const source = page.locator(".fo-md-source textarea");
	await source.tap();
	await source.evaluate((el: HTMLTextAreaElement) =>
		el.setSelectionRange(0, 0),
	);
	await button(page, "标题").tap();
	await expect(source).toHaveValue("# 计划\n\n正文\n");
	await button(page, "标题").tap();
	await expect(source).toHaveValue("## 计划\n\n正文\n");
	// Quick changes in the source undo as one step.
	await button(page, "撤销").tap();
	await expect(source).toHaveValue("计划\n\n正文\n");
});

test("everything on the desktop toolbar can be reached", async ({ page }) => {
	await open(page, "前面\n\n正文内容\n\n| a | b |\n| --- | --- |\n| c | d |\n");
	const labels = async (scope: string) =>
		page
			.locator(`${scope} button`)
			.evaluateAll((all) =>
				all.map((b) => b.getAttribute("aria-label") ?? b.textContent ?? ""),
			);
	await caret(page, 1, 0, 2);
	await expect(button(page, "链接")).toBeVisible();
	const found = new Set(await labels(".fo-dock"));
	await caret(page, 1, 1);
	await expect(button(page, "增加缩进")).toBeVisible();
	for (const label of await labels(".fo-dock")) found.add(label);
	await button(page, "插入").tap();
	for (const label of await labels(".fo-dock-panel")) found.add(label);
	await button(page, "文字样式").tap();
	for (const label of await labels(".fo-dock-panel")) found.add(label);
	for (const label of [
		"撤销 重做 格式刷 清除格式 粗体 斜体 下划线 删除线 行内代码 链接".split(" "),
		"正文 一级标题 二级标题 三级标题 引用 提示框 代码块".split(" "),
		"无序列表 有序列表 待办列表 增加缩进 减少缩进".split(" "),
		"左对齐 居中对齐 右对齐 两端对齐 默认颜色 无背景色".split(" "),
		"表格 图片 附件 表情 分割线 上移 下移 删除".split(" "),
	].flat())
		expect(
			[...found].some((name) => name.startsWith(label)),
			`${label} in ${[...found].join(" ")}`,
		).toBe(true);
	expect(found).toContain("#f14bad");

	const panel = page.locator(".fo-dock-panel");
	await caret(page, 1, 0, 2);
	await button(page, "文字样式").tap();
	await panel.getByRole("button", { name: "字号 24" }).tap();
	await panel.getByRole("button", { name: "行高 2", exact: true }).tap();
	await panel.getByRole("button", { name: "两端对齐" }).tap();
	const styled = await markdown(page);
	expect(styled).toContain("font-size: 24px");
	expect(styled).toContain("line-height: 2");
	expect(styled).toContain("justify");

	await page.locator("[data-cell='1:1'] [data-rich]").tap();
	await button(page, "文字样式").tap();
	await panel.getByRole("button", { name: "居中对齐" }).tap();
	await expect(panel.getByRole("button", { name: "居中对齐" })).toHaveAttribute(
		"aria-pressed",
		"true",
	);
	expect(await markdown(page)).toMatch(/\| -+ \| :-+: \|/);
	await button(page, "在左侧插入列").tap();
	await button(page, "在上方插入行").tap();
	await expect(page.locator("tr")).toHaveCount(3);
	await expect(page.locator("tr").first().locator("[data-cell]")).toHaveCount(3);
});

test("the format painter applies on a second tap", async ({ page }) => {
	await open(page, "**粗**\n\n普通文字");
	await rich(page).tap();
	await rich(page).evaluate((el) =>
		window.getSelection()?.selectAllChildren(el),
	);
	const painter = button(page, "格式刷（复制格式后选中文字即可应用）");
	await expect(button(page, "粗体")).toHaveAttribute("aria-pressed", "true");
	await painter.tap();
	await caret(page, 1, 0, 2);
	expect(await markdown(page)).toBe("**粗**\n\n普通文字\n");
	await painter.tap();
	expect(await markdown(page)).toBe("**粗**\n\n**普通**文字\n");
	await expect(painter).toHaveAttribute("aria-pressed", "false");
});

test("text blocks can be moved, duplicated and deleted", async ({ page }) => {
	await open(page, "一\n\n二\n\n三");
	await caret(page, 1, 1);
	await button(page, "上移").tap();
	expect(await markdown(page)).toBe("二\n\n一\n\n三\n");
	await button(page, "删除").tap();
	expect(await markdown(page)).toBe("一\n\n三\n");
	await expect(page.locator("[data-rich]:focus")).toHaveCount(1);
	await expect(bar(page)).toBeVisible();
});

test("a tapped image can be moved and deleted; a scroll over it selects nothing", async ({
	page,
}) => {
	await open(page, "上\n\n![图](/a.svg)\n\n下");
	const image = page.locator(".fo-image-frame img");
	const point = await image.boundingBox();
	const at = { x: (point?.x ?? 0) + 50, y: (point?.y ?? 0) + 50 };
	const touch = (type: string, y: number) =>
		image.dispatchEvent(type, {
			pointerType: "touch",
			pointerId: 7,
			button: 0,
			buttons: 1,
			clientX: at.x,
			clientY: y,
			bubbles: true,
		});
	await touch("pointerdown", at.y);
	await touch("pointermove", at.y - 60);
	await touch("pointercancel", at.y - 60);
	expect(await run(page, (w) => w.a.getSelection())).toBeNull();

	await image.tap();
	await expect(bar(page)).toBeVisible();
	await button(page, "下移").tap();
	expect(await markdown(page)).toBe("上\n\n下\n\n![图](/a.svg)\n");
	await button(page, "删除").tap();
	expect(await markdown(page)).toBe("上\n\n下\n");
});

/** Fingers through the browser's own input, as `touch-action` sees them. */
async function fingers(page: Page) {
	const client = await page.context().newCDPSession(page);
	return (type: "touchStart" | "touchMove" | "touchEnd", ...at: [number, number][]) =>
		client.send("Input.dispatchTouchEvent", {
			type,
			touchPoints: at.map(([x, y], id) => ({ x, y, id })),
		});
}
const boxOf = async (page: Page, selector: string) => {
	const box = await page.locator(selector).first().boundingBox();
	if (!box) throw new Error(`not there: ${selector}`);
	return box;
};

test("a finger resizes an image by its corner, or with a second finger", async ({ page }) => {
	await open(page, `上\n\n![图](/a.svg)\n\n${"下\n\n".repeat(40)}`);
	const image = page.locator(".fo-image-frame img");
	await image.tap();
	await expect(page.locator(".fo-image-corner")).toHaveCount(4);
	// The grips that select more blocks would be on two of the corners.
	await expect(page.locator(".fo-range-grip")).toHaveCount(0);
	const touch = await fingers(page);
	const width = async () => (await boxOf(page, ".fo-image-frame img")).width;
	const room = (await boxOf(page, ".fo-image-block")).width;
	const corner = page.locator('.fo-image-corner[data-corner="se"]');
	const target = await corner.boundingBox();
	expect(target?.width).toBe(44);

	// Not on the dot, but near it; and down as well, as if to scroll.
	let box = await boxOf(page, ".fo-image-frame img");
	const x = box.x + box.width + 12;
	const y = box.y + box.height + 12;
	await touch("touchStart", [x, y]);
	for (let i = 1; i <= 5; i++) await touch("touchMove", [x - i * 12, y - i * 20]);
	await expect(page.locator(".fo-image-percent")).toBeVisible();
	await expect(page.locator(".fo-image-toolbar")).toHaveCSS("opacity", "0");
	await touch("touchEnd");
	await expect(page.locator(".fo-image-percent")).toHaveCount(0);
	// In the middle it grows on both sides.
	await expect.poll(async () => Math.abs((await width()) - (box.width - 120))).toBeLessThan(8);
	expect(await run(page, (w) => w.a.root.querySelector(".fo-blocks").getBoundingClientRect().top)).toBeGreaterThan(-1);
	expect(await markdown(page)).toMatch(/width="\d+%"/);

	box = await boxOf(page, ".fo-image-frame img");
	const cx = box.x + box.width / 2;
	const cy = box.y + box.height / 2;
	await touch("touchStart", [cx - 30, cy]);
	await touch("touchStart", [cx - 30, cy], [cx + 30, cy]);
	for (let i = 1; i <= 5; i++) await touch("touchMove", [cx - 30 - i * 3, cy], [cx + 30 + i * 3, cy]);
	await touch("touchEnd");
	await expect.poll(async () => Math.abs((await width()) - box.width * 1.5)).toBeLessThan(room * 0.03);
	// That was no tap.
	await expect(page.locator(".fo-lightbox")).toHaveCount(0);

	await image.tap();
	await expect(page.locator(".fo-lightbox")).toBeVisible();
});

test("every button over an image is on the screen", async ({ page }) => {
	await open(page, "![图](/a.svg)\n\n下");
	await page.locator(".fo-image-frame img").tap();
	const fits = async () => {
		await expect(page.locator(".fo-image-toolbar")).toBeVisible();
		for (const each of await page.locator(".fo-image-toolbar button").all()) {
			const box = await each.boundingBox();
			expect(box?.x).toBeGreaterThanOrEqual(0);
			expect((box?.x ?? 0) + (box?.width ?? 999)).toBeLessThanOrEqual(390);
		}
	};
	await fits();
	await page.getByRole("button", { name: "大小和位置" }).tap();
	await fits();
});

test("in the viewer fingers zoom, go to the next image, and pull it away", async ({ page }) => {
	await open(page, "![一](/a.svg)\n\n![二](/b.svg)\n\n下");
	await page.locator(".fo-image-frame img").first().tap();
	await page.locator(".fo-image-frame img").first().tap();
	const viewer = page.locator(".fo-lightbox");
	const shown = viewer.locator("[data-current] img");
	await expect(shown).toHaveAttribute("src", "/a.svg");
	const width = async () => Math.round((await shown.boundingBox())?.width ?? 0);
	await expect.poll(width).toBe(300);
	const touch = await fingers(page);
	const [x, y] = [195, 400];

	// Two fingers apart, and what is between them stays.
	await touch("touchStart", [x - 40, y]);
	await touch("touchStart", [x - 40, y], [x + 40, y]);
	for (let i = 1; i <= 4; i++) await touch("touchMove", [x - 40 - i * 10, y], [x + 40 + i * 10, y]);
	await touch("touchEnd");
	await expect.poll(width).toBe(600);
	await page.touchscreen.tap(x, y);
	await page.touchscreen.tap(x, y);
	await expect.poll(width).toBe(300);

	const swipe = async (dx: number, dy: number) => {
		await touch("touchStart", [x, y]);
		for (let i = 1; i <= 6; i++) await touch("touchMove", [x + (dx * i) / 6, y + (dy * i) / 6]);
		await touch("touchEnd");
	};
	await swipe(-170, 6);
	await expect(shown).toHaveAttribute("src", "/b.svg");
	// There is no other one.
	await swipe(-170, 6);
	await expect(shown).toHaveAttribute("src", "/b.svg");
	// A tap leaves the picture alone, another brings the buttons back.
	await page.waitForTimeout(500);
	await page.touchscreen.tap(x, y);
	await expect(viewer).toHaveAttribute("data-bare", "");
	await page.waitForTimeout(400);
	await page.touchscreen.tap(x, y);
	await expect(viewer).not.toHaveAttribute("data-bare", "");

	await swipe(4, 200);
	await expect(viewer).toHaveCount(0);
	await expect(page.locator(".fo-image-frame img").last()).toBeVisible();
});

test("a tap selects blocks without text; the next one renames an attachment", async ({
	page,
}) => {
	const file =
		'<a href="/files/1.pdf" download="报告.pdf" data-size="2048">报告.pdf</a>';
	await open(page, `上\n\n${file}\n\n---\n\n下`);
	const kind = () =>
		selected(page).evaluateAll((all) =>
			all.map((el) => /fo-blk-(\w+)/.exec(el.className)?.[1]),
		);
	const card = page.locator(".fo-attachment");
	const name = page.locator(".fo-attachment-name");
	const tapName = async () => {
		const box = await name.boundingBox();
		await page.touchscreen.tap((box?.x ?? 0) + 40, (box?.y ?? 0) + 8);
	};
	await tapName();
	await expect.poll(kind).toEqual(["attachment"]);
	await expect(name).not.toBeFocused();
	await expect(button(page, "删除")).toBeVisible();

	await tapName();
	await expect(name).toBeFocused();
	// Another tap in it only moves the caret.
	await tapName();
	await expect(name).toBeFocused();
	await name.fill("年报.pdf");
	expect(await markdown(page)).toContain('download="年报.pdf"');

	const line = await page.locator(".fo-divider-block").boundingBox();
	expect(line?.height).toBeGreaterThan(30);
	await page.locator(".fo-divider-block").tap();
	await expect.poll(kind).toEqual(["divider"]);

	await card.tap({ position: { x: 20, y: 20 } });
	await expect.poll(kind).toEqual(["attachment"]);
	await button(page, "删除").tap();
	expect(await markdown(page)).toBe("上\n\n---\n\n下\n");
});

/** A block that a single control fills, as a player or a drawing does. */
const filled = (tap: string) => `(defineBlock({ type: "card", tap: ${tap},
	render(el) {
		el.innerHTML = '<button style="display:block;width:100%;height:80px">打开</button><input aria-label="备注" style="width:100%"><p style="margin:0">空白</p>';
		el.querySelector("button").onclick = () => { window.opened = (window.opened ?? 0) + 1; };
	} }), {})`;
const CARD = "上\n\n```block:card\n{\"props\":{}}\n```\n\n下";
const opened = (page: Page) => run<number>(page, (w) => w.opened ?? 0);

test("a block of the host: the first tap selects it, the next reach its content", async ({
	page,
}) => {
	await open(page, CARD, filled("undefined"));
	const card = page.locator(".fo-blk-card");
	const tap = async (name: string) => {
		const box = await card.getByText(name).boundingBox();
		await page.touchscreen.tap((box?.x ?? 0) + 60, (box?.y ?? 0) + 8);
	};
	await tap("打开");
	await expect(card).toHaveClass(/selected/);
	expect(await opened(page)).toBe(0);
	await expect(button(page, "删除")).toBeVisible();
	await tap("打开");
	expect(await opened(page)).toBe(1);
	await expect(card).toHaveClass(/selected/);

	// Writing in one of its fields is no longer about the whole block.
	const note = card.getByLabel("备注");
	await note.tap();
	await expect(note).toBeFocused();
	await expect(card).not.toHaveClass(/selected/);
	await note.fill("记");
	await note.tap();
	await expect(note).toBeFocused();

	// Left and tapped again, it starts over.
	await rich(page).tap();
	await tap("打开");
	await expect(card).toHaveClass(/selected/);
	expect(await opened(page)).toBe(1);
	await button(page, "删除").tap();
	expect(await markdown(page)).toBe("上\n\n下\n");
});

test("a block of the host with tap: content is used at once, and selected beside its controls", async ({
	page,
}) => {
	await open(page, CARD, filled('"content"'));
	const card = page.locator(".fo-blk-card");
	await card.getByRole("button", { name: "打开" }).tap();
	expect(await opened(page)).toBe(1);
	await expect(card).not.toHaveClass(/selected/);
	await card.getByText("空白").tap();
	await expect(card).toHaveClass(/selected/);
});

test("read-only, a block of the host is used at once", async ({ page }) => {
	await open(
		page,
		CARD,
		filled("undefined").replace(/\{\}\)$/, "{ readOnly: true })"),
	);
	await page.getByRole("button", { name: "打开" }).tap();
	expect(await opened(page)).toBe(1);
});

test("an image or attachment that is still empty can be selected and deleted", async ({
	page,
}) => {
	await open(page, "上");
	for (const kind of ["图片", "附件"]) {
		await rich(page).tap();
		await button(page, "插入").tap();
		await page.locator(".fo-dock-grid").getByText(kind, { exact: true }).tap();
		const empty = page.locator(".fo-image-empty");
		await expect(empty).toBeVisible();
		await empty.locator("svg").first().tap();
		await expect(selected(page)).toHaveCount(1);
		await button(page, "删除").tap();
		await expect(empty).toHaveCount(0);
	}
	expect((await markdown(page)).trim()).toBe("上");
});

/** Drag a finger from a block, as the phone does with a selection handle. */
const dragText = (
	page: Page,
	index: number,
	points: [x: number, y: number][],
	last: "touchend" | "touchcancel" = "touchend",
) =>
	rich(page, index).evaluate(
		(el, { points, last }) => {
			const fire = (type: string, [clientX, clientY]: number[]) => {
				const touch = new Touch({ identifier: 1, target: el, clientX, clientY });
				el.dispatchEvent(
					new TouchEvent(type, {
						touches: type === last ? [] : [touch],
						changedTouches: [touch],
						bubbles: true,
						cancelable: true,
					}),
				);
			};
			fire("touchstart", points[0]);
			for (const point of points.slice(1)) fire("touchmove", point);
			fire(last, points[points.length - 1]);
		},
		{ points, last },
	);
const selected = (page: Page) => page.locator(".fo-blk.selected");
const middle = async (page: Page, index: number) => {
	const box = await rich(page, index).boundingBox();
	if (!box) throw new Error(`no block ${index}`);
	return box.y + box.height / 2;
};

/** Where the caret would be on screen before character `at` of a block. */
const letter = (page: Page, index: number, at: number) =>
	rich(page, index).evaluate((el, at) => {
		const range = document.createRange();
		range.setStart(el.firstChild ?? el, at);
		const box = range.getBoundingClientRect();
		return { x: box.left, y: (box.top + box.bottom) / 2 };
	}, at);
const painted = (page: Page) =>
	page.evaluate(() =>
		[...(CSS.highlights.get("fo-selection") ?? [])].map(String),
	);
async function dragGrip(
	page: Page,
	which: "start" | "end",
	dx: number,
	dy: number,
) {
	const box = await page.locator(`.fo-range-grip.${which}`).boundingBox();
	if (!box) throw new Error("no grip");
	const cdp = await page.context().newCDPSession(page);
	const x = box.x + box.width / 2;
	const y = box.y + box.height / 2;
	const touch = (type: "touchStart" | "touchMove", part: number) =>
		cdp.send("Input.dispatchTouchEvent", {
			type,
			touchPoints: [{ x: x + dx * part, y: y + dy * part }],
		});
	await touch("touchStart", 0);
	await touch("touchMove", 0.5);
	await touch("touchMove", 1);
	await cdp.send("Input.dispatchTouchEvent", {
		type: "touchEnd",
		touchPoints: [],
	});
}

test("a selection handle dragged out of its block selects letter by letter", async ({
	page,
}) => {
	await open(page, "一二三四五六\n\n七八九十\n\n甲乙丙丁戊己");
	await caret(page, 0, 3, 5);
	const held = await letter(page, 0, 5);
	const down = await letter(page, 1, 2);
	const far = await letter(page, 2, 2);
	// The finger holds the handle below the line it drags.
	const from: [number, number] = [held.x, held.y + 18];
	const to = (at: { x: number; y: number }): [number, number] => [
		at.x + 1,
		at.y + 18,
	];

	// A scroll that begins there is taken over by the browser.
	await dragText(page, 0, [from, to(down)], "touchcancel");
	expect(await painted(page)).toEqual([]);
	// Out and back in: still the phone's own selection.
	await dragText(page, 0, [from, to(down), from]);
	expect(await painted(page)).toEqual([]);
	expect(await page.evaluate(() => String(getSelection()))).toBe("四五");

	await dragText(page, 0, [from, to(down)]);
	await expect.poll(() => painted(page)).toEqual(["四五六", "七八"]);
	// The keyboard stays, for typing over it, and so do the text buttons.
	await expect(rich(page, 0)).toBeFocused();

	await dragGrip(page, "end", far.x - down.x, far.y - down.y);
	await expect.poll(() => painted(page)).toEqual(["四五六", "七八九十", "甲乙"]);
	const first = await letter(page, 0, 3);
	const later = await letter(page, 1, 1);
	await dragGrip(page, "start", later.x - first.x, later.y - first.y);
	await expect.poll(() => painted(page)).toEqual(["八九十", "甲乙"]);
	await expect(rich(page, 1)).toBeFocused();

	await button(page, "粗体").tap();
	expect(await markdown(page)).toBe(
		"一二三四五六\n\n七**八九十**\n\n**甲乙**丙丁戊己\n",
	);
	await button(page, "复制").tap();
	await expect.poll(() => painted(page)).toEqual(["八九十", "甲乙"]);
	await button(page, "剪切").tap();
	expect(await markdown(page)).toBe("一二三四五六\n\n七丙丁戊己\n");
	await expect(page.locator(".fo-range-grip")).toHaveCount(0);
});

test("selected text is extended to every block it is in", async ({ page }) => {
	await open(page, "一二三四\n\n五六七八\n\n甲乙丙丁\n\n末尾");
	await caret(page, 0, 2, 3);
	const held = await letter(page, 0, 3);
	const down = await letter(page, 2, 2);
	await dragText(page, 0, [
		[held.x, held.y + 18],
		[down.x + 1, down.y + 18],
	]);
	await expect.poll(() => painted(page)).toEqual(["三四", "五六七八", "甲乙"]);
	// In reach without swiping.
	await expect(button(page, "选择块")).toBeInViewport({ ratio: 1 });
	await button(page, "选择块").tap();
	await expect(selected(page)).toHaveCount(3);
	expect(await painted(page)).toEqual([]);
	await expect(page.locator(".fo-range-grip")).toHaveCount(2);
	await expect(page.locator("[data-rich]:focus")).toHaveCount(0);
	// Still so once the caret of the text selection would have come back.
	await page.waitForTimeout(500);
	await expect(selected(page)).toHaveCount(3);

	await button(page, "转换为").tap();
	await page
		.locator(".fo-dock-panel")
		.getByRole("button", { name: "无序列表" })
		.tap();
	expect(await markdown(page)).toBe("- 一二三四\n- 五六七八\n- 甲乙丙丁\n\n末尾\n");
});

test("a grip dragged back into one block leaves the phone's own selection", async ({
	page,
}) => {
	await open(page, "一二三四五六\n\n七八九十");
	await caret(page, 0, 1, 2);
	const held = await letter(page, 0, 2);
	const down = await letter(page, 1, 3);
	await dragText(page, 0, [
		[held.x, held.y + 18],
		[down.x + 1, down.y + 18],
	]);
	await expect.poll(() => painted(page)).toEqual(["二三四五六", "七八九"]);
	const back = await letter(page, 0, 4);
	await dragGrip(page, "end", back.x - down.x, back.y - down.y);
	await expect(page.locator(".fo-range-grip")).toHaveCount(0);
	expect(await painted(page)).toEqual([]);
	expect(await page.evaluate(() => String(getSelection()))).toBe("二三四");

	await page.keyboard.type("零");
	expect(await markdown(page)).toBe("一零五六\n\n七八九十\n");
});

test("the grips of selected blocks change the range", async ({ page }) => {
	await open(page, "一\n\n二\n\n![图](/a.svg)\n\n三\n\n四");
	await caret(page, 1, 1);
	await button(page, "选择块").tap();
	await expect(selected(page)).toHaveCount(1);
	const drag = async (which: "start" | "end", to: number) => {
		const box = await page.locator(`.fo-range-grip.${which}`).boundingBox();
		if (!box) throw new Error("no grip");
		await dragGrip(page, which, 0, to - box.y - box.height / 2);
	};
	await drag("end", await middle(page, 2));
	await expect(selected(page)).toHaveCount(3);
	await drag("start", await middle(page, 0));
	await expect(selected(page)).toHaveCount(4);
	await drag("end", await middle(page, 1));
	await expect(selected(page)).toHaveCount(2);
	await button(page, "转换为").tap();
	await page
		.locator(".fo-dock-panel")
		.getByRole("button", { name: "无序列表" })
		.tap();
	expect(await markdown(page)).toMatch(/^- 一\n- 二\n\n!/);
	await expect(selected(page)).toHaveCount(2);
	await button(page, "下移").tap();
	expect(await markdown(page)).toMatch(/svg\)\n\n- 一\n- 二\n/);

	// A tap on text goes back to writing.
	await rich(page, 3).tap();
	await expect(selected(page)).toHaveCount(0);
	await expect(page.locator(".fo-range-grip")).toHaveCount(0);
	await expect(rich(page, 3)).toBeFocused();
});

test("selected blocks are turned into another kind together", async ({
	page,
}) => {
	await open(page, "一\n\n![图](/a.svg)\n\n- 二\n\n三");
	await caret(page, 0, 1);
	await button(page, "选择块").tap();
	await run(page, (w) => {
		const ids = w.a.getBlocks().map((b: { id: string }) => b.id);
		w.a.setSelection({ kind: "blocks", anchor: ids[0], focus: ids[2] });
	});
	await button(page, "转换为").tap();
	const panel = page.locator(".fo-dock-panel");
	await panel.getByRole("button", { name: "待办列表" }).tap();
	expect(await markdown(page)).toBe(
		"- [ ] 一\n\n![图](/a.svg)\n\n- [ ] 二\n\n三\n",
	);
	// The blocks stay selected and the panel open, to try another one.
	await expect(panel.getByRole("button", { name: "待办列表" })).toHaveAttribute(
		"aria-pressed",
		"true",
	);
	await panel.getByRole("button", { name: "引用" }).tap();
	expect(await markdown(page)).toBe("> 一\n\n![图](/a.svg)\n\n> 二\n\n三\n");
	await button(page, "转换为").tap();
	await expect(panel).toHaveCount(0);

	// Back in the text, the keyboard is the phone's again.
	await button(page, "转换为").tap();
	await rich(page, 2).tap();
	await expect(rich(page, 2)).toBeFocused();
	await expect(panel).toHaveCount(0);
	await expect(rich(page, 2)).not.toHaveAttribute("inputmode", "none");

	// Nothing to turn an image into.
	await page.locator(".fo-image-frame img").tap();
	await expect(button(page, "转换为")).toBeDisabled();
});

test("the text of selected blocks is formatted together", async ({ page }) => {
	await open(page, "一\n\n![图](/a.svg)\n\n二\n\n三");
	await caret(page, 0, 1);
	await button(page, "选择块").tap();
	await run(page, (w) => {
		const ids = w.a.getBlocks().map((b: { id: string }) => b.id);
		w.a.setSelection({ kind: "blocks", anchor: ids[0], focus: ids[2] });
	});
	await button(page, "粗体").tap();
	expect(await markdown(page)).toBe("**一**\n\n![图](/a.svg)\n\n**二**\n\n三\n");
	await expect(button(page, "粗体")).toHaveAttribute("aria-pressed", "true");
	await expect(selected(page)).toHaveCount(3);
	await button(page, "粗体").tap();

	// The panel is there without a keyboard, and leaves the blocks selected.
	await button(page, "文字样式").tap();
	const panel = page.locator(".fo-dock-panel");
	await panel.getByRole("button", { name: "斜体" }).tap();
	expect(await markdown(page)).toBe("*一*\n\n![图](/a.svg)\n\n*二*\n\n三\n");
	await expect(selected(page)).toHaveCount(3);
	await button(page, "文字样式").tap();
	await expect(panel).toHaveCount(0);

	// An image alone has no text.
	await page.locator(".fo-image-frame img").tap();
	await expect(selected(page)).toHaveCount(1);
	await expect(button(page, "粗体")).toHaveCount(0);
	await expect(button(page, "文字样式")).toHaveCount(0);
});

test("a panel for selected blocks does not cover them", async ({ page }) => {
	const rows = Array.from({ length: 30 }, (_, i) => `第 ${i} 段`);
	for (const panels of ["dock", "popover"]) {
		await open(page, rows.join("\n\n"), `{ keyboardPanels: "${panels}" }`);
		await caret(page, 11, 1);
		await button(page, "选择块").tap();
		const chosen = selected(page);
		await expect(chosen).toHaveCount(1);
		const before = (await chosen.boundingBox())?.y ?? 0;
		await button(page, "文字样式").tap();
		const panel = page.locator(".fo-dock-panel, .fo-dock-popover[data-open]");
		await expect(panel).toBeVisible();
		const room = async () => {
			const [block, over] = [await chosen.boundingBox(), await panel.boundingBox()];
			return (over?.y ?? 0) - (block?.y ?? 0) - (block?.height ?? 0);
		};
		await expect.poll(room).toBeGreaterThanOrEqual(8);
		expect((await chosen.boundingBox())?.y).toBeGreaterThan(0);
		// Closed, the text is where it was.
		await button(page, "文字样式").tap();
		await expect(panel).toHaveCount(0);
		await expect
			.poll(async () => Math.abs(((await chosen.boundingBox())?.y ?? 0) - before))
			.toBeLessThan(2);
	}
});

test("the menus of a handle stay on the screen, above the toolbar", async ({
	page,
}) => {
	const rows = Array.from({ length: 12 }, (_, i) => `第 ${i} 段`);
	for (const [width, height] of [
		[844, 390],
		[740, 360],
		// Next to each other they do not fit.
		[390, 700],
	]) {
		await page.setViewportSize({ width, height });
		await open(page, rows.join("\n\n"));
		await page.addStyleTag({
			content: ".folio .fo-blk .fo-blk-gutter { display: flex; }",
		});
		for (const i of [0, 4]) {
			await run(page, (w) => w.a.setSelection(null));
			await page.evaluate((i) => {
				// biome-ignore lint/suspicious/noExplicitAny: the test page's handle
				const { a } = window as any;
				const [from, to] = a.getBlocks().slice(i, i + 2);
				a.setSelection({ kind: "blocks", anchor: from.id, focus: to.id });
			}, i);
			// Over that of the first one is the grip of the selection.
			await selected(page).last().locator(".fo-grip").tap();
			const main = page.locator(".fo-block-menu:not(.fo-add-menu)");
			const row = main.getByRole("menuitem", { name: "在下方添加" });
			await row.tap();
			const add = page.locator(".fo-add-menu");
			const top = (await bar(page).boundingBox())?.y ?? 0;
			const [one, two] = [await main.boundingBox(), await add.boundingBox()];
			if (!one || !two) throw new Error("not open");
			for (const box of [one, two]) {
				expect(box.x).toBeGreaterThanOrEqual(8);
				expect(box.x + box.width).toBeLessThanOrEqual(width - 8);
				expect(box.y).toBeGreaterThanOrEqual(8);
				expect(box.y + box.height).toBeLessThanOrEqual(top);
			}
			const line = await row.boundingBox();
			if (width > 720) expect(two.x).toBeGreaterThanOrEqual(one.x + one.width);
			else expect(two.y).toBeGreaterThan((line?.y ?? 0) + (line?.height ?? 0));
			await row.tap();
			await expect(add).toHaveCount(0);
			await row.tap();
			await add.getByRole("menuitem", { name: "引用" }).tap();
			await expect(main).toHaveCount(0);
			expect(await markdown(page)).toContain(`第 ${i + 1} 段\n\n>`);
			await run(page, (w) => w.a.undo());
		}
	}
});

test("Enter and Backspace work without key events", async ({ page }) => {
	await open(page, "一二\n\n三\n\n| a |\n| --- |\n| b |\n");
	await caret(page, 0, 1);
	await input(page, "insertParagraph");
	expect(await markdown(page)).toContain("一\n\n二\n\n三");
	await input(page, "deleteContentBackward");
	expect(await markdown(page)).toContain("一二\n\n三");
	await caret(page, 0, 2);
	await input(page, "deleteContentForward");
	expect(await markdown(page)).toContain("一二三");
	await input(page, "insertText", "\n");
	expect(await markdown(page)).toContain("一二\n\n三");

	await page.locator("[data-cell='0:0'] [data-rich]").tap();
	await input(page, "insertParagraph");
	await expect(page.locator("[data-cell='1:0'] [data-rich]")).toBeFocused();
});

test("--- makes a divider although smart punctuation turns -- into a dash", async ({
	page,
}) => {
	await open(page, "一");
	await caret(page, 0, 1);
	await page.keyboard.press("Enter");
	// What iOS sends: "-", then the second one replaces both with a dash.
	await page.keyboard.type("-");
	await page.keyboard.press("Backspace");
	await page.keyboard.insertText("—");
	await page.keyboard.type("-");
	expect(await run(page, (w) => w.a.getBlocks().map((b: { type: string }) => b.type))).toEqual([
		"paragraph",
		"divider",
		"paragraph",
	]);
	await page.keyboard.type("二");
	expect(await markdown(page)).toBe("一\n\n---\n\n二\n");
});

test("composed text: Enter keeps the last word, shortcuts and chosen format apply", async ({
	page,
}) => {
	await open(page, "");
	await rich(page).tap();
	const cdp = await page.context().newCDPSession(page);
	const compose = (text: string) =>
		cdp.send("Input.imeSetComposition", {
			text,
			selectionStart: text.length,
			selectionEnd: text.length,
		});

	// Enter arrives while "nihao" is still composing.
	await compose("你好");
	await input(page, "insertParagraph");
	expect(await run(page, (w) => w.a.getBlocks().length)).toBe(2);
	expect((await markdown(page)).trim()).toBe("你好");

	// "# " typed through a composing keyboard makes a heading.
	await compose("# ");
	await cdp.send("Input.insertText", { text: "# " });
	await expect.poll(() => run(page, (w) => w.a.getBlocks()[1].type)).toBe(
		"heading",
	);

	await button(page, "粗体").tap();
	await compose("字");
	await cdp.send("Input.insertText", { text: "字" });
	await expect.poll(() => markdown(page)).toBe("你好\n\n# **字**\n");
});

test("the block menu opens above the keyboard toolbar", async ({ page }) => {
	await open(page, "");
	await rich(page).tap();
	await keyboard(page, KEYBOARD);
	await page.keyboard.type("/");
	const menu = await page.locator(".fo-slash-menu").boundingBox();
	const dock = await page.locator(".fo-dock").boundingBox();
	expect((menu?.y ?? 0) + (menu?.height ?? 0)).toBeLessThanOrEqual(
		dock?.y ?? 0,
	);
	await page.keyboard.type("表情");
	await page.locator(".fo-slash-menu [role=option]").first().tap();
	await expect(page.locator(".fo-dock-panel [data-emoji]").first()).toBeVisible();
	expect((await markdown(page)).trim()).toBe("");
});

test("options: own buttons, off, and the source editor", async ({ page }) => {
	await open(
		page,
		"abc",
		`{ keyboardToolbar: { text: ["bold", { key: "x", title: "自定义", icon: "X", onClick: () => { window.clicked = true; } }] } }`,
	);
	await rich(page).tap();
	// Between "insert" and "hide the keyboard".
	await expect(bar(page).locator(".fo-dock-items button")).toHaveCount(4);
	await button(page, "自定义").tap();
	expect(await run(page, (w) => w.clicked)).toBe(true);
	await expect(rich(page)).toBeFocused();

	await run(page, (w) => w.a.setMode("source"));
	const source = page.locator(".fo-md-source textarea");
	await source.tap();
	await source.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 3));
	await button(page, "粗体").tap();
	await expect(source).toHaveValue("**abc**\n");

	await open(page, "abc", "{ keyboardToolbar: false }");
	await rich(page).tap();
	await expect(page.locator(".fo-format-toolbar")).toBeVisible();
	await expect(bar(page)).toHaveCount(0);
});

test("taps never zoom: touch-action, field sizes, and the touchZoom option", async ({
	page,
}) => {
	const value =
		"正文 `code`\n\n### 标题\n\n| a |\n| --- |\n| b |\n\n```\nx\n```\n\n![图](/a.svg)\n";
	const check = () =>
		page.evaluate(() => {
			const all = Array.from(
				document.querySelectorAll<HTMLElement>(".folio, .folio *, .folio-layer *"),
			);
			const fields = all.filter((el) =>
				el.matches(
					"input:not([hidden]), textarea:not(.fo-code-area-input), select, [contenteditable=true]",
				),
			);
			return {
				actions: [...new Set(all.map((el) => getComputedStyle(el).touchAction))],
				smallest: Math.min(
					...fields.map((el) => Number.parseFloat(getComputedStyle(el).fontSize)),
				),
			};
		});
	/** Whether the page let a two-finger gesture and a double tap through. */
	const gestures = () =>
		page.evaluate(() => {
			const el = document.querySelector(".fo-blocks");
			return ["gesturestart", "dblclick"].map((type) =>
				el?.dispatchEvent(new Event(type, { bubbles: true, cancelable: true })),
			);
		});
	await open(page, value);
	await rich(page).tap();
	await button(page, "文字样式").tap();
	const pinch = await check();
	expect(pinch.smallest).toBeGreaterThanOrEqual(16);
	expect(pinch.actions).not.toContain("auto");
	expect(pinch.actions).toContain("manipulation");
	expect(await gestures()).toEqual([true, false]);

	await open(page, value, "{ touchZoom: false }");
	const none = await check();
	expect(none.actions).toContain("pan-x pan-y");
	expect(none.actions).not.toContain("manipulation");
	expect(await gestures()).toEqual([false, false]);

	await open(page, value, "{ touchZoom: true }");
	expect((await check()).actions).toContain("auto");
	expect(await gestures()).toEqual([true, true]);
});

test("on an iPhone the page does not zoom in on code, which is smaller", async ({
	page,
}) => {
	// Only iOS knows this one.
	await page.addInitScript(() => {
		const supports = CSS.supports.bind(CSS) as (...args: string[]) => boolean;
		CSS.supports = (...args: string[]) =>
			args[0] === "-webkit-touch-callout" || supports(...args);
	});
	const viewport = () =>
		page.locator('meta[name="viewport"]').getAttribute("content");
	const own = "width=device-width, initial-scale=1";
	await open(page, "正文\n\n```\nx\n```\n");
	expect(await viewport()).toBe(`${own}, maximum-scale=1`);
	await page.evaluate("window.a.destroy()");
	expect(await viewport()).toBe(own);
	await open(page, "正文\n\n```\nx\n```\n", "{ touchZoom: true }");
	expect(await viewport()).toBe(own);
});

test("select all takes every block, also those a finger cannot type in", async ({
	page,
}) => {
	const text = "# 题\n\n一\n\n![图](/a.svg)\n\n- 二\n\n| 甲 | 乙 |\n| --- | --- |\n| 丙 | 丁 |";
	await open(page, text);
	const before = await markdown(page);
	await caret(page, 1, 1);
	await button(page, "全选").tap();
	await expect(selected(page)).toHaveCount(5);
	await expect(page.locator("[data-rich]:focus")).toHaveCount(0);
	await expect(page.locator(".fo-range-grip")).toHaveCount(2);

	// A tap on text goes back to writing.
	await rich(page, 1).tap();
	await expect(selected(page)).toHaveCount(0);

	// From one block to all; copying and deleting them is in reach.
	await page.setViewportSize({ width: 360, height: 640 });
	await button(page, "选择块").tap();
	await expect(selected(page)).toHaveCount(1);
	await button(page, "全选").tap();
	await expect(selected(page)).toHaveCount(5);
	await bar(page)
		.locator(".fo-dock-items")
		.evaluate((el) => el.scrollTo(0, 0));
	await expect(button(page, "复制")).toBeInViewport({ ratio: 1 });
	await button(page, "删除").tap();
	expect((await markdown(page)).trim()).toBe("");
	await run(page, (w) => w.a.undo());
	expect(await markdown(page)).toBe(before);
});

test("lists change kind with one tap, wherever they are selected", async ({
	page,
}) => {
	await open(page, "- 一\n  - 二\n- 三\n\n正文\n\n![图](/a.svg)");
	const bulleted = button(page, "无序列表");
	const numbered = button(page, "有序列表");
	// The caret in an item: only that one.
	await caret(page, 2, 1);
	await expect(bulleted).toHaveAttribute("aria-pressed", "true");
	await expect(numbered).toBeInViewport({ ratio: 1 });
	await numbered.tap();
	expect(await markdown(page)).toContain("- 一\n  - 二\n1. 三");
	await expect(rich(page, 2)).toBeFocused();
	await bulleted.tap();

	// Whole items: all of them, with their levels.
	const take = (from: number, to: number) =>
		page.evaluate(
			([from, to]) => {
				// biome-ignore lint/suspicious/noExplicitAny: the test page's handle
				const api = (window as any).a;
				const ids = api.getBlocks().map((b: { id: string }) => b.id);
				api.setSelection({ kind: "blocks", anchor: ids[from], focus: ids[to] });
			},
			[from, to],
		);
	await button(page, "选择块").tap();
	await take(0, 2);
	await expect(bulleted).toHaveAttribute("aria-pressed", "true");
	await expect(numbered).toBeInViewport({ ratio: 1 });
	await numbered.tap();
	expect(await markdown(page)).toMatch(/^1\. 一\n {2,3}1\. 二\n2\. 三\n/);
	await expect(selected(page)).toHaveCount(3);
	await expect(numbered).toHaveAttribute("aria-pressed", "true");
	await expect(bulleted).toHaveAttribute("aria-pressed", "false");

	// Once more takes the list off; the buttons stay under the finger.
	await numbered.tap();
	expect(await markdown(page)).toMatch(/^一\n\n二/);
	await bulleted.tap();
	expect(await markdown(page)).toMatch(/^- 一\n {2}- 二\n- 三\n/);

	// Of mixed blocks neither is on; an image alone cannot become a list.
	await take(2, 3);
	await expect(bulleted).toHaveAttribute("aria-pressed", "false");
	await take(4, 4);
	await expect(button(page, "上移")).toBeVisible();
	await expect(bulleted).toHaveCount(0);
});

test("a host's own button selects all, except when read-only", async ({
	page,
}) => {
	await open(page, "一\n\n二\n\n三");
	await rich(page).tap();
	await run(page, (w) => w.a.selectAll());
	await expect(selected(page)).toHaveCount(3);
	await expect(page.locator("[data-rich]:focus")).toHaveCount(0);
	await expect(button(page, "复制")).toBeVisible();

	await open(page, "一\n\n二", "{ readOnly: true }");
	await run(page, (w) => w.a.selectAll());
	await expect(selected(page)).toHaveCount(0);
});

test("a host's own button opens find, without shortcuts", async ({ page }) => {
	await open(page, "第一段\n\n有鱼\n\n还有鱼", "{ shortcuts: false }");
	await rich(page).tap();
	await run(page, (w) => w.a.openFind());
	const find = page.locator(".fo-find");
	const input = find.getByRole("searchbox");
	await expect(input).toBeFocused();
	expect(
		await input.evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize)),
	).toBeGreaterThanOrEqual(16);
	await input.fill("鱼");
	await expect(find.getByRole("status")).toHaveText("1 / 2");
	const next = find.getByRole("button", { name: "下一个匹配项" });
	expect((await next.boundingBox())?.height).toBeGreaterThanOrEqual(40);
	await next.tap();
	await expect(find.getByRole("status")).toHaveText("2 / 2");
	await find.getByRole("button", { name: "关闭查找" }).tap();
	await expect(find).toHaveCount(0);

	// From a button outside, with nothing being edited: it still gets the caret.
	await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
	await run(page, (w) => w.a.openFind());
	await expect(input).toBeFocused();
});

/** The history of a short document, with versions of these names. */
async function openVersions(
	page: Page,
	names: string[],
	more = "",
	origin = "https://folio.test",
) {
	await open(
		page,
		"第一段",
		`{ versions: { onOpen: (back) => { window.back = back; }, onClose: () => { window.back = null; } }, ${more} }`,
		origin,
	);
	for (const [i, name] of names.entries())
		await page.evaluate(
			([name, i]) => {
				// biome-ignore lint/suspicious/noExplicitAny: the page's globals
				const { a } = window as any;
				a.setMarkdown(`第一段\n\n改了 ${i} 次`);
				return a.saveVersion(name);
			},
			[name, i] as const,
		);
	await run(page, (w) => w.a.openHistory());
	await expect(page.locator(".fo-versions-page.is-list")).toBeVisible();
}
const back = (page: Page) => run(page, (w) => w.back()) as Promise<boolean>;

test("versions are kept on a page without https", async ({ page }) => {
	await openVersions(page, ["甲", "乙"], "", "http://folio.test");
	expect(await page.evaluate(() => typeof crypto.subtle)).toBe("undefined");
	await expect(page.locator(".fo-versions-pick", { hasText: "甲" })).toBeVisible();
	await expect(page.locator(".fo-versions-pick", { hasText: "乙" })).toBeVisible();
});

test("version history: every step back closes one thing, and the history last", async ({
	page,
}) => {
	await openVersions(page, ["甲", "乙"]);
	const list = page.locator(".fo-versions-page.is-list");
	const version = page.locator(".fo-versions-page.is-version");
	const menu = page.getByRole("menu");
	const form = page.locator(".fo-versions-sheet input");

	// For a host that lets a finger move the page: only while back takes it away.
	const leaves = page.locator(".fo-versions-page[data-leaves]");
	await expect(leaves).toHaveClass(/is-list/);
	await list.getByRole("button", { name: "更多" }).tap();
	await expect(menu).toBeVisible();
	await expect(leaves).toHaveCount(0);
	expect(await back(page)).toBe(false);
	await expect(menu).toHaveCount(0);

	await list.getByRole("button", { name: "更多" }).tap();
	await page.getByRole("menuitem", { name: "多选" }).tap();
	await expect(list.locator(".fo-versions-check")).not.toHaveCount(0);
	expect(await back(page)).toBe(false);
	await expect(list.locator(".fo-versions-check")).toHaveCount(0);

	await list.locator(".fo-versions-pick", { hasText: "甲" }).tap();
	await expect(version).toBeVisible();
	await version.getByRole("button", { name: "更多" }).tap();
	await page.getByRole("menuitem", { name: "命名和备注" }).tap();
	await expect(form).toHaveValue("甲");
	expect(await back(page)).toBe(false);
	await expect(form).toHaveCount(0);
	await expect(version).toBeVisible();
	await expect(leaves).toHaveClass(/is-version/);

	expect(await back(page)).toBe(false);
	await expect(version).toHaveCount(0);
	await expect(list).toBeVisible();
	expect(await back(page)).toBe(true);
	await expect(page.locator(".fo-versions")).toHaveCount(0);
	expect(await run(page, (w) => w.back)).toBeNull();
});

test("version history: a tap beside an open menu only closes it", async ({
	page,
}) => {
	await openVersions(page, ["甲", "乙"]);
	await page.getByRole("button", { name: "更多" }).tap();
	await expect(page.getByRole("menu")).toBeVisible();
	const row = await page
		.locator(".fo-versions-pick", { hasText: "甲" })
		.boundingBox();
	await page.touchscreen.tap((row?.x ?? 0) + 30, (row?.y ?? 0) + 20);
	await expect(page.getByRole("menu")).toHaveCount(0);
	await expect(page.locator(".is-version")).toHaveCount(0);
});

test("version history: the search field stays above the keyboard, and its text is a step back", async ({
	page,
}) => {
	const names = Array.from({ length: 9 }, (_, i) => `第 ${i + 1} 稿`);
	await openVersions(page, names);
	const search = page.getByRole("searchbox");
	await search.tap();
	await keyboard(page, KEYBOARD);
	const height = page.viewportSize()?.height ?? 0;
	const bottom = async () => {
		const box = await search.boundingBox();
		return (box?.y ?? 0) + (box?.height ?? 0);
	};
	await expect.poll(bottom).toBeLessThanOrEqual(height - KEYBOARD);
	expect(await bottom()).toBeGreaterThan(height - KEYBOARD - 60);
	expect(
		await search.evaluate((el) =>
			Number.parseFloat(getComputedStyle(el).fontSize),
		),
	).toBeGreaterThanOrEqual(16);
	await search.fill("第 3");
	await expect(page.locator(".fo-versions-item-title")).toHaveText(["第 3 稿"]);
	await keyboard(page, 0);

	// From a version back to what was found, then to all of them.
	await page.locator(".fo-versions-pick").tap();
	await expect(page.locator(".is-version")).toBeVisible();
	expect(await back(page)).toBe(false);
	await expect(page.locator(".is-version")).toHaveCount(0);
	await expect(search).toHaveValue("第 3");
	expect(await back(page)).toBe(false);
	await expect(search).toHaveValue("");
	expect(await back(page)).toBe(true);
});

test("version history: a read-only document can be looked through, not changed", async ({
	page,
}) => {
	await openVersions(page, ["甲"]);
	await back(page);
	// The page that is on its way out is still drawn for a moment.
	await expect(page.locator(".fo-versions")).toHaveCount(0);
	await run(page, (w) => w.a.update({ readOnly: true }));
	await run(page, (w) => w.a.openHistory());
	await expect(page.getByRole("button", { name: "保存版本" })).toHaveCount(0);
	await page.getByRole("button", { name: "更多" }).tap();
	await expect(page.getByRole("menuitemradio")).toHaveCount(4);
	await expect(page.getByRole("menuitem")).toHaveCount(0);
	expect(await back(page)).toBe(false);
	await page.locator(".fo-versions-pick", { hasText: "甲" }).tap();
	const version = page.locator(".is-version");
	await expect(version.getByRole("button", { name: "对比" })).toBeVisible();
	await expect(version.getByRole("button", { name: "恢复" })).toHaveCount(0);
	await version.getByRole("button", { name: "更多" }).tap();
	await expect(page.getByRole("menuitem")).toHaveText([
		"对比方式",
		"导出为 Markdown",
	]);
});
