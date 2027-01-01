import { readFileSync } from "node:fs";
import { devices, expect, type Page, test } from "@playwright/test";

/*
 * The outline plugin (packages/outline): a list beside the text, a row of
 * dashes where there is no room or it was put away, a drawer on phones, and the
 * pages of the host in it or at the left.
 */

const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];
const dists: Record<string, URL> = {
	outline: new URL("../packages/outline/dist/", import.meta.url),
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
	/** Chapters, each with two parts. */
	chapters?: number;
	/** JavaScript: options of the plugin, and of the editor. */
	plugin?: string;
	more?: string;
}
const NOTES = `pages: [{
	key: "notes", title: "笔记",
	action: { icon: "<svg width='20' height='20'></svg>", label: "写笔记", run: (context) => { window.wrote = context.where; } },
	render(element, { where, close }) {
		window.drawn = (window.drawn ?? 0) + 1;
		element.innerHTML = '<input class="find" style="font-size:16px"><button class="other">别的笔记</button>';
		element.querySelector(".other").onclick = () => close().then(() => { window.opened = where; });
		return () => { window.drawn--; };
	},
}]`;

async function open(
	page: Page,
	{ chapters = 8, plugin = "", more = "" }: Options = {},
) {
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	await page.route("http://folio.test/**", (route) => {
		const { pathname } = new URL(route.request().url());
		const [, dir, file] = pathname.match(/^\/(?:(outline|glass)\/)?(.*)$/) ?? [];
		if (file)
			return route.fulfill({
				contentType: file.endsWith(".css") ? "text/css" : "text/javascript",
				body: readFileSync(new URL(file, dists[dir ?? ""])),
			});
		return route.fulfill({
			contentType: "text/html",
			body: `<!doctype html><html lang="zh"${glass ? ' data-skin="float-glass"' : ""}><head><meta charset="utf-8"><link rel="icon" href="data:,"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/outline/style.css"><link rel="stylesheet" href="/glass/style.css"><style>body{margin:0}</style></head><body><div id="a" style="height:100vh"></div><script type="module">
import { createEditor } from "/folio.standalone.js";
${glass ? 'import { floatGlass } from "/glass/index.js";' : ""}
import { outlinePlugin } from "/outline/index.js";
const block = (id, type, words, props = {}) => ({ id, type, props, content: [{ text: words }] });
const blocks = [block("title", "heading", "山里两天", { level: 1 }), block("intro", "paragraph", "写在前面。")];
for (let i = 1; i <= ${chapters}; i++) {
	blocks.push(block("c" + i, "heading", "第 " + i + " 章", { level: 2 }));
	for (const part of ["a", "b"]) {
		blocks.push(block("c" + i + part, "heading", i + part, { level: 3 }));
		for (let k = 0; k < 3; k++) blocks.push(block("p" + i + part + k, "paragraph", i + part + " 的第 " + (k + 1) + " 段。" + "路很窄，靠边等。".repeat(9)));
	}
}
window.back = [];
window.plugin = outlinePlugin({ onDrawer: (close) => window.back.push(close), ${plugin} });
window.demo = { name: "demo", setup() {} };
window.a = createEditor("#a", { locale: "zh", header: false, versions: false, ${glass ? "skin: floatGlass," : ""} plugins: [window.plugin, window.demo], defaultBlocks: blocks, ${more} });
</script></body></html>`,
		});
	});
	await page.goto("http://folio.test/");
	await page.locator("[data-scroller]").first().waitFor();
	return errors;
}

const look = (page: Page) => page.locator(".yol").getAttribute("data-look");
const list = (page: Page) => page.locator(".yol-list");
const row = (page: Page, text: string) =>
	page.locator(".yol-row", { hasText: new RegExp(`^${text}$`) });
const button = (page: Page) => page.locator('[data-item^="toc"]');
const dashes = (page: Page) => page.locator(".yol-dashes");
const card = (page: Page) => page.locator(".yol-card[data-open]");
const drawer = (page: Page) => page.locator(".yol-drawer[data-open]");
const panel = (page: Page) => page.locator(".yol-panel[data-open]");
const topOf = (page: Page, id: string) =>
	run(
		page,
		(w, id) =>
			w.document
				.querySelector(`.fo-blocks [data-block-id="${id}"]`)
				?.getBoundingClientRect().top ?? null,
		id,
	);
const textBox = async (page: Page) => {
	// It moves there.
	await page.waitForTimeout(450);
	const box = await page.locator(".fo-blocks").boundingBox();
	if (!box) throw new Error("There is no text");
	return box;
};
/** Of 25 dashes the eleventh is that of chapter 4; its first part comes after it. */
const FOURTH = 10 / 24;
/** The pointer on a dash: 0 the first, 1 the last. */
async function pointAt(page: Page, share: number) {
	const box = await dashes(page).boundingBox();
	if (!box) throw new Error("There are no dashes");
	await page.mouse.move(
		box.x + 30,
		box.y + 9 + (box.height - 18) * share,
		{ steps: 4 },
	);
}

test("the list is beside the text, and leads to a heading", async ({ page }) => {
	await page.setViewportSize({ width: 1400, height: 800 });
	const errors = await open(page);
	expect(await look(page)).toBe("list");
	// The editor's own list is not there as well, nor is its switch.
	await expect(page.locator(".fo-outline")).toHaveCount(0);
	await expect(page.locator(".yol-row")).toHaveCount(25);
	const text = await textBox(page);
	const beside = await list(page).boundingBox();
	expect(beside?.x).toBeGreaterThanOrEqual(text.x + text.width + 24);
	expect((beside?.x ?? 0) + (beside?.width ?? 0)).toBeLessThanOrEqual(1400);

	await row(page, "第 4 章").click();
	await expect.poll(() => topOf(page, "c4")).toBeLessThan(130);
	await expect(page.locator(".yol-list [aria-current]")).toHaveText("第 4 章");
	// The caret did not go there: one reads.
	await page.locator(".fo-scroller").hover();
	await page.mouse.wheel(0, 900);
	await expect(page.locator(".yol-list [aria-current]")).not.toHaveText(
		"第 4 章",
	);
	// The last one cannot get to the top, and is marked all the same.
	await row(page, "8b").click();
	await page.waitForTimeout(900);
	await expect(page.locator(".yol-list [aria-current]")).toHaveText("8b");
	await page.mouse.move(600, 400);
	await page.mouse.wheel(0, 9000);
	await page.waitForTimeout(300);
	await expect(page.locator(".yol-list [aria-current]")).toHaveText("8b");
	expect(errors).toEqual([]);
});

test("folding hides what is beneath, and marks the one above", async ({
	page,
}) => {
	await page.setViewportSize({ width: 1400, height: 800 });
	await open(page);
	const fold = page.getByRole("button", { name: "折叠“第 2 章”" });
	await expect(fold).toHaveAttribute("aria-expanded", "true");
	await fold.click();
	await expect(page.locator(".yol-list .yol-row")).toHaveCount(23);
	await run(page, (w) => w.a.scrollToBlock("c2b", "start"));
	await expect(page.locator(".yol-list [aria-current]")).toHaveText("第 2 章");
	// The title cannot be folded: nothing would be left.
	await expect(page.getByRole("button", { name: "折叠“山里两天”" })).toHaveCount(
		0,
	);
	await page.getByRole("button", { name: "全部折叠" }).click();
	await expect(page.locator(".yol-list .yol-row")).toHaveCount(9);
	await page.getByRole("button", { name: "全部展开" }).click();
	await expect(page.locator(".yol-list .yol-row")).toHaveCount(25);
});

test("put away, the dashes are a wave under the pointer, with a card", async ({
	page,
}) => {
	await page.setViewportSize({ width: 1400, height: 800 });
	await open(page);
	const before = await textBox(page);
	await page.getByRole("button", { name: "收起，只留短横" }).click();
	await expect.poll(() => look(page)).toBe("dashes");
	await expect(page.locator(".yol-dashes > i")).toHaveCount(25);
	// In the middle of the window, where it may have been already.
	expect((await textBox(page)).x).toBeGreaterThanOrEqual(before.x);

	await pointAt(page, FOURTH);
	await expect(card(page)).toContainText("第 4 章");
	const sizes = await page.locator(".yol-dashes > i").evaluateAll((all) =>
		all.map((each) =>
			Number((each as HTMLElement).style.getPropertyValue("--long")),
		),
	);
	const longest = sizes.indexOf(Math.max(...sizes));
	expect(longest).toBe(10);
	expect(sizes[9]).toBeLessThan(sizes[10]);
	expect(sizes[8]).toBeLessThan(sizes[9]);
	expect(sizes[20]).toBeCloseTo(6 / 26, 2);
	// It stays for the way to the card, and is gone when one leaves.
	await card(page).hover();
	await page.waitForTimeout(300);
	await expect(card(page)).toHaveCount(1);
	await page.mouse.move(300, 300);
	await expect(card(page)).toHaveCount(0);

	// Without a text of its own: what is beneath it; else how it begins.
	await pointAt(page, FOURTH);
	await expect(card(page)).toContainText("4a · 4b");
	await pointAt(page, 11 / 24);
	await expect(card(page)).toContainText("4a 的第 1 段。");
	await page.mouse.down();
	await page.mouse.up();
	await expect(card(page)).toHaveCount(0);
	await expect.poll(() => topOf(page, "c4a")).toBeLessThan(130);

	// Kept for the next time; and the button above the dashes brings it back.
	await page.reload();
	await page.locator(".yol").waitFor({ state: "attached" });
	expect(await look(page)).toBe("dashes");
	await pointAt(page, 0.1);
	await page.getByRole("button", { name: "展开目录" }).click();
	await expect.poll(() => look(page)).toBe("list");
});

test("keys go over the dashes", async ({ page }) => {
	await page.setViewportSize({ width: 900, height: 800 });
	await open(page);
	expect(await look(page)).toBe("dashes");
	await dashes(page).focus();
	await page.keyboard.press("End");
	await expect(card(page)).toContainText("8b");
	await page.keyboard.press("ArrowUp");
	await expect(card(page)).toContainText("8a");
	await expect(dashes(page)).toHaveAttribute("aria-valuetext", "8a");
	await page.keyboard.press("Escape");
	await expect(card(page)).toHaveCount(0);
	await page.keyboard.press("Home");
	await page.keyboard.press("ArrowDown");
	await page.keyboard.press("Enter");
	await expect.poll(() => topOf(page, "c1")).toBeLessThan(130);
});

test("with very many headings only the higher ones have a dash", async ({
	page,
}) => {
	await page.setViewportSize({ width: 900, height: 700 });
	await open(page, { chapters: 50 });
	// 151 headings: room for about 80, so the parts of the chapters go.
	await expect(page.locator(".yol-dashes > i")).toHaveCount(51);
	await pointAt(page, 1);
	await expect(card(page)).toContainText("第 50 章");
	const box = await dashes(page).boundingBox();
	expect(box?.height).toBeLessThan(700 * 0.7);
});

test("it gives way: a narrow window, a panel, cards beside the text", async ({
	page,
}) => {
	await page.setViewportSize({ width: 1400, height: 800 });
	await open(page);
	expect(await look(page)).toBe("list");
	// A conversation at the right: the dashes are at its left.
	await run(page, (w) => {
		w.a.openSide({ name: "demo", title: "Demo", render() {} });
	});
	await page.locator('.folio[data-side="docked"]').waitFor();
	await expect.poll(() => look(page)).toBe("dashes");
	await expect
		.poll(async () => {
			const rail = await page.locator(".yol-rail").boundingBox();
			const side = await page.locator(".fo-side").boundingBox();
			return Math.round((side?.x ?? 0) - (rail?.x ?? 0) - (rail?.width ?? 0));
		})
		.toBe(0);
	const text = await textBox(page);
	const rail = await page.locator(".yol-dashes > i").first().boundingBox();
	expect((rail?.x ?? 0) + 8).toBeGreaterThanOrEqual(text.x + text.width);
	await run(page, (w) => w.a.closeSide());
	await expect.poll(() => look(page)).toBe("list");

	// Something is said about a place: there is no room for both.
	await run(page, (w) => {
		w.a.annotate("demo", [
			{
				id: "1",
				label: "1",
				places: [{ kind: "text", block: "intro", from: 0, to: 2 }],
				card: {
					render(element: HTMLElement) {
						element.textContent = "这里再想想";
						return undefined;
					},
				},
			},
		]);
	});
	await expect.poll(() => look(page)).toBe("dashes");
	const said = page.getByText("这里再想想");
	await expect(said).toBeVisible();
	await page.waitForTimeout(500);
	const at = await said.boundingBox();
	const mark = await page.locator(".yol-dashes > i").first().boundingBox();
	expect((at?.x ?? 0) + (at?.width ?? 0)).toBeLessThan(
		(mark?.x ?? 0) + (mark?.width ?? 0) - 28,
	);
	await run(page, (w) => w.a.annotate("demo", []));
	await expect.poll(() => look(page)).toBe("list");

	await page.setViewportSize({ width: 1000, height: 800 });
	await expect.poll(() => look(page)).toBe("dashes");
	await page.setViewportSize({ width: 700, height: 800 });
	await expect.poll(() => look(page)).toBe("none");
	// What was chosen is still that.
	await page.setViewportSize({ width: 1400, height: 800 });
	await expect.poll(() => look(page)).toBe("list");
});

test("the source and the preview have it too, the split view has not", async ({
	page,
}) => {
	await page.setViewportSize({ width: 1400, height: 800 });
	await open(page);
	for (const mode of ["source", "preview"]) {
		await run(page, (w, mode) => w.a.setMode(mode), mode);
		await page.waitForTimeout(400);
		expect(await look(page)).toBe("list");
		await row(page, "第 5 章").click();
		await expect(page.locator(".yol-list [aria-current]")).toHaveText(
			"第 5 章",
		);
		const scroller = page.locator("[data-scroller]").first();
		await expect
			.poll(() => scroller.evaluate((el) => el.scrollTop))
			.toBeGreaterThan(600);
		await page.waitForTimeout(700);
		const top = await run(
			page,
			(w, mode) => {
				const all = [
					...w.document.querySelectorAll(
						mode === "preview" ? ".fo-preview h2" : ".fo-ln",
					),
				] as HTMLElement[];
				return all
					.find((el) => /^(## )?第 5 章/.test(el.textContent ?? ""))
					?.getBoundingClientRect().top;
			},
			mode,
		);
		expect(top).toBeGreaterThan(0);
		expect(top).toBeLessThan(140);
		// Read on, it goes along.
		await scroller.hover({ position: { x: 300, y: 300 } });
		await page.mouse.wheel(0, 700);
		await expect(page.locator(".yol-list [aria-current]")).not.toHaveText(
			"第 5 章",
		);
	}
	await run(page, (w) => w.a.setMode("split"));
	await expect.poll(() => look(page)).toBe("none");
	await run(page, (w) => w.a.setMode("wysiwyg"));
	await expect.poll(() => look(page)).toBe("list");
});

test("a title alone is no outline, and the next heading makes one", async ({
	page,
}) => {
	await page.setViewportSize({ width: 1400, height: 800 });
	await open(page, { chapters: 0 });
	expect(await look(page)).toBe("none");
	await run(page, (w) =>
		w.a.setBlocks([
			...w.a.getBlocks(),
			{
				id: "new",
				type: "heading",
				props: { level: 2 },
				content: [{ text: "新的" }],
			},
		]),
	);
	await expect.poll(() => look(page)).toBe("list");
	await expect(page.locator(".yol-list .yol-row")).toHaveCount(2);
});

test("off and the side of the drawer are in the settings", async ({ page }) => {
	await page.setViewportSize({ width: 1400, height: 800 });
	await open(page, { more: 'header: ["outline", "spacer", "settings"],' });
	// In the place of the editor's own button.
	await expect(page.locator(".fo-topbar [data-item=toc]")).toHaveCount(1);
	await expect(page.locator(".fo-outline-toggle")).toHaveCount(0);
	await page.getByRole("button", { name: "显示设置" }).click();
	const group = (name: string) => page.getByRole("group", { name, exact: true });
	await expect(page.getByText("显示大纲")).toHaveCount(0);
	await group("目录").getByText("关闭").click();
	await expect.poll(() => look(page)).toBe("none");
	await group("目录").getByText("短横").click();
	await expect.poll(() => look(page)).toBe("dashes");
	await group("目录抽屉").getByText("右侧").click();
	await expect(page.locator("[data-item=toc-end]")).toHaveCount(1);
	await expect(page.locator("[data-item=toc]")).toHaveCount(0);
});

test("the pages of the host stay at the left of the text", async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 800 });
	await open(page, { plugin: NOTES });
	const before = await textBox(page);
	await expect(panel(page)).toHaveCount(0);
	await button(page).click();
	await expect(panel(page)).toHaveCount(1);
	// Out of its button, and the text makes way.
	const text = await textBox(page);
	const box = await panel(page).boundingBox();
	expect(box?.x).toBeCloseTo(12, 1);
	expect(text.x).toBeGreaterThanOrEqual((box?.x ?? 0) + (box?.width ?? 0) + 10);
	expect(text.width).toBe(before.width);
	expect(await look(page)).toBe("list");
	await page.getByRole("button", { name: "写笔记" }).click();
	expect(await run(page, (w) => w.wrote)).toBe("panel");
	await page.getByText("别的笔记").click();
	await expect.poll(() => run(page, (w) => w.opened)).toBe("panel");
	await expect(panel(page)).toHaveCount(1);
	// Open the next time as well; there, and not on its way.
	await page.reload();
	await expect(panel(page)).toHaveCount(1);
	expect((await panel(page).boundingBox())?.width).toBe(256);
	// With less room the list goes first, then the panel: the button has the drawer.
	await page.setViewportSize({ width: 1200, height: 800 });
	await expect.poll(() => look(page)).toBe("dashes");
	await expect(panel(page)).toHaveCount(1);
	await page.setViewportSize({ width: 1000, height: 800 });
	await expect(panel(page)).toHaveCount(0);
	await button(page).click();
	await expect(drawer(page)).toHaveCount(1);
	await expect(drawer(page).getByRole("button", { name: "目录" })).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(page.locator(".yol-drawer")).toHaveCount(0);
	await expect.poll(() => run(page, (w) => w.drawn)).toBe(0);
});

test("a button of the host is told what it does, and that it is open", async ({
	page,
}) => {
	await page.setViewportSize({ width: 1440, height: 800 });
	await open(page, {
		plugin: `button: false, onButton: (state) => (window.told ??= []).push(state.kind + " " + state.open), ${NOTES}`,
	});
	const told = () => run(page, (w) => w.told);
	await expect(button(page)).toHaveCount(0);
	await expect.poll(told).toEqual(["panel false"]);
	await run(page, (w) => w.plugin.toggle(w.a));
	await expect(panel(page)).toHaveCount(1);
	expect((await told()).at(-1)).toBe("panel true");
	// While something else has the page, such as drawing, what has a button stays.
	await run(page, (w) => w.a.root.setAttribute("data-cover", ""));
	await expect(list(page)).toBeHidden();
	await expect(panel(page)).toBeVisible();
	await run(page, (w) => w.a.root.removeAttribute("data-cover"));
	await expect(list(page)).toBeVisible();

	await page.setViewportSize({ width: 1000, height: 800 });
	await expect.poll(async () => (await told()).at(-1)).toBe("drawer false");
	// Asked for by its key it is there, and is not what the button brings the next time.
	await run(page, (w) => w.plugin.show(w.a, "notes"));
	await expect(drawer(page).locator(".find")).toBeVisible();
	expect((await told()).at(-1)).toBe("drawer true");
	await run(page, (w) => w.plugin.close(w.a));
	await expect(page.locator(".yol-drawer")).toHaveCount(0);
	await run(page, (w) => w.plugin.toggle(w.a));
	await expect(drawer(page).locator(".yol-row").first()).toBeVisible();
	expect((await told()).at(-1)).toBe("drawer true");
});

test.describe("on a phone", () => {
	test.use({ ...phone, viewport: { width: 390, height: 720 } });

	test("the drawer has the outline and the pages of the host", async ({
		page,
	}) => {
		const errors = await open(page, { plugin: NOTES });
		await expect(page.locator(".yol-dashes")).toBeHidden();
		expect((await textBox(page)).width).toBeGreaterThan(330);
		await button(page).tap();
		await page.waitForTimeout(600);
		const box = await drawer(page).boundingBox();
		expect(box?.x).toBe(8);
		expect(box?.width).toBe(318);
		const rows = await page
			.locator(".yol-drawer li")
			.evaluateAll((all) => all.map((each) => (each as HTMLElement).offsetHeight));
		expect(Math.min(...rows)).toBeGreaterThanOrEqual(44);

		// A choice closes it, and brings up no keyboard.
		await page.locator(".yol-drawer .yol-row", { hasText: "第 3 章" }).tap();
		await expect(page.locator(".yol-drawer")).toHaveCount(0);
		await expect.poll(() => topOf(page, "c3")).toBeLessThan(140);
		expect(await run(page, (w) => w.document.activeElement?.tagName)).toBe(
			"BODY",
		);

		// The page chosen last is there the next time. The tabs do not move.
		await button(page).tap();
		await page.waitForTimeout(600);
		const notes = drawer(page).getByRole("button", { name: "笔记", exact: true });
		const tab = await notes.boundingBox();
		await notes.tap();
		await page.waitForTimeout(300);
		expect((await notes.boundingBox())?.y).toBe(tab?.y);
		await expect(drawer(page).locator(".find")).toBeVisible();
		await drawer(page).locator(".other").tap();
		await expect.poll(() => run(page, (w) => w.opened)).toBe("drawer");
		await expect(page.locator(".yol-drawer")).toHaveCount(0);
		await button(page).tap();
		await expect(drawer(page).locator(".find")).toBeVisible();

		// The back button of the phone, and a tap beside it.
		expect(await run(page, (w) => typeof w.back.at(-1))).toBe("function");
		await run(page, (w) => w.back.at(-1)());
		await expect(page.locator(".yol-drawer")).toHaveCount(0);
		expect(await run(page, (w) => w.back.at(-1))).toBeNull();
		await button(page).tap();
		await page.waitForTimeout(550);
		await page.touchscreen.tap(365, 400);
		await expect(page.locator(".yol-drawer")).toHaveCount(0);
		expect(errors).toEqual([]);
	});

	for (const side of ["left", "right"] as const)
		test(`it goes back to its edge with the finger: ${side}`, async ({
			page,
		}) => {
			await open(page, {
				plugin: `prefs: { get: () => ({ drawer: "${side}" }), set() {} }`,
			});
			// The button is on that side as well.
			const at = await button(page).boundingBox();
			expect((at?.x ?? 0) < 195).toBe(side === "left");
			const touch = await page.context().newCDPSession(page);
			const swipe = async (to: number, steps: number, wait: number) => {
				const from = side === "left" ? 250 : 140;
				const sign = side === "left" ? -1 : 1;
				const send = (type: string, x?: number) =>
					touch.send("Input.dispatchTouchEvent", {
						type: type as "touchStart",
						touchPoints: x === undefined ? [] : [{ x, y: 400 }],
					});
				await send("touchStart", from);
				for (let i = 1; i <= steps; i++) {
					await send("touchMove", from + (sign * to * i) / steps);
					await page.waitForTimeout(wait);
				}
				return () => send("touchEnd");
			};
			await button(page).tap();
			await page.waitForTimeout(600);
			const first = await drawer(page).boundingBox();
			expect(Math.round((first?.x ?? 0) + (side === "left" ? 0 : 318))).toBe(
				side === "left" ? 8 : 382,
			);
			// Not far, and slowly: it stays.
			let end = await swipe(70, 7, 40);
			const held = await page.locator(".yol-drawer").boundingBox();
			expect(Math.abs((held?.x ?? 0) - (first?.x ?? 0))).toBeGreaterThan(40);
			await page.waitForTimeout(120);
			await end();
			await page.waitForTimeout(550);
			expect((await drawer(page).boundingBox())?.x).toBe(first?.x);
			// Fast: it goes.
			end = await swipe(90, 3, 8);
			await end();
			await expect(page.locator(".yol-drawer")).toHaveCount(0);
		});

	test("a finger on the list scrolls it, and the drawer stays", async ({
		page,
	}) => {
		await open(page);
		await button(page).tap();
		await page.waitForTimeout(600);
		const touch = await page.context().newCDPSession(page);
		const scrolled = () =>
			page.locator(".yol-drawer .yol-scroll").evaluate((el) => el.scrollTop);
		const was = await scrolled();
		await touch.send("Input.synthesizeScrollGesture", {
			x: 150,
			y: 500,
			yDistance: -250,
			xDistance: -15,
			gestureSourceType: "touch",
		});
		expect(await scrolled()).toBeGreaterThan(was + 100);
		await expect(drawer(page)).toHaveCount(1);
	});

	test("the keyboard goes when it opens, and does not come back", async ({
		page,
	}) => {
		await open(page);
		await page.locator('[data-block-id="intro"] [data-rich]').tap();
		const writing = () =>
			run(page, (w) => Boolean(w.document.activeElement?.isContentEditable));
		expect(await writing()).toBe(true);
		await button(page).tap();
		expect(await writing()).toBe(false);
		await page.waitForTimeout(600);
		await page.touchscreen.tap(365, 400);
		await expect(page.locator(".yol-drawer")).toHaveCount(0);
		expect(await writing()).toBe(false);
	});
});

test("a finger slides over the dashes and goes where it lets go", async ({
	browser,
}) => {
	const context = await browser.newContext({
		viewport: { width: 900, height: 1100 },
		screen: { width: 900, height: 1100 },
		hasTouch: true,
	});
	const page = await context.newPage();
	await open(page);
	const box = await dashes(page).boundingBox();
	if (!box) throw new Error("There are no dashes");
	const touch = await context.newCDPSession(page);
	const at = (share: number) => [
		{ x: box.x + 30, y: box.y + 9 + (box.height - 18) * share },
	];
	await touch.send("Input.dispatchTouchEvent", {
		type: "touchStart",
		touchPoints: at(0.1),
	});
	for (const share of [0.2, 0.3, FOURTH])
		await touch.send("Input.dispatchTouchEvent", {
			type: "touchMove",
			touchPoints: at(share),
		});
	await expect(card(page)).toContainText("第 4 章");
	await touch.send("Input.dispatchTouchEvent", {
		type: "touchEnd",
		touchPoints: [],
	});
	await expect(card(page)).toHaveCount(0);
	await expect.poll(() => topOf(page, "c4")).toBeLessThan(130);
	await context.close();
});
