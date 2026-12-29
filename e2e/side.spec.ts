import { readFileSync } from "node:fs";
import { devices, expect, type Page, test } from "@playwright/test";

/*
 * A panel of a plugin beside the document (packages/folio/src/side.ts):
 * docked, floating, and on a phone from below; sizes, focus and keys.
 */

const dist = new URL("../packages/folio/dist/", import.meta.url);
const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];

const LONG = `# Plan\n\n${Array.from({ length: 60 }, (_, i) => `Paragraph ${i}. ${"Some words that fill a line or two of the text. ".repeat(5)}`).join("\n\n")}`;

interface Setup {
	options?: string;
	/** Of the page, around the editor. */
	css?: string;
}

async function open(page: Page, { options = "{}", css = "#a{height:100vh}" }: Setup = {}) {
	page.on("pageerror", (error) => console.error(error.message));
	await page.route("https://folio.test/**", (route) => {
		const file = new URL(route.request().url()).pathname.slice(1);
		if (!file)
			return route.fulfill({
				contentType: "text/html",
				body: `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><style>body{margin:0}${css}</style></head><body><div id="a"></div><script type="module">
import { createEditor } from "/folio.standalone.js";
window.drawn = 0; window.shut = 0; window.looks = [];
const panel = {
	name: "demo",
	title: "Demo",
	from: () => document.querySelector('[data-item="demo"]'),
	header(el) { el.textContent = "Talk"; },
	render(el, side) {
		window.drawn++;
		const list = document.createElement("div");
		list.className = "list";
		list.style.cssText = "flex:1;min-height:0;overflow:auto";
		list.innerHTML = "<p>line</p>".repeat(60);
		const field = document.createElement("textarea");
		field.className = "field";
		field.style.fontSize = "16px";
		el.append(list, field);
		const off = side.subscribe(() => window.looks.push(side.look));
		return () => { off(); window.drawn--; };
	},
	onClose() { window.shut++; },
};
window.panel = panel;
const plugin = {
	name: "demo",
	buttons: [{
		key: "demo", title: "Demo", icon: "<svg width='18' height='18'></svg>", in: { corner: true },
		active: (editor) => editor.getSide() === "demo",
		onClick: (editor) => editor.getSide() ? editor.closeSide() : editor.openSide(panel),
	}],
	keys: { "Mod-j": (editor) => { window.pressed = (window.pressed ?? 0) + 1; } },
};
window.a = createEditor("#a", { versions: false, settings: { outline: false, width: "narrow" }, defaultValue: ${JSON.stringify(LONG)}, plugins: [plugin], ...(${options}) });
</script></body></html>`,
			});
		return route.fulfill({
			contentType: file.endsWith(".css") ? "text/css" : "text/javascript",
			body: readFileSync(new URL(file, dist)),
		});
	});
	await page.goto("https://folio.test/");
	await page.locator(".fo-blocks .fo-blk").first().waitFor();
}

// biome-ignore lint/suspicious/noExplicitAny: the page's globals
const run = <T>(page: Page, fn: (w: any) => T) =>
	page.evaluate(`(${fn.toString()})(window)`) as Promise<T>;
const side = (page: Page) => page.locator(".fo-side");
const panel = (page: Page) => page.locator(".fo-side-box");
const button = (page: Page) => page.locator('[data-item="demo"]');
const field = (page: Page) => page.locator(".fo-side .field");
const openSide = async (page: Page) => {
	await run(page, (w) => void w.a.openSide(w.panel));
	await settled(page);
};
/** Its place, once it does not move any more. */
async function settled(page: Page) {
	await side(page).waitFor();
	await page.waitForTimeout(30);
	await panel(page).evaluate((el) =>
		Promise.all(el.getAnimations().map((each) => each.finished.catch(() => {}))),
	);
	const box = await panel(page).boundingBox();
	if (!box) throw new Error("not there");
	return box;
}
/** The first paragraph that begins in view, and where. */
const reading = (page: Page) =>
	run(page, () => {
		const top = document.querySelector("[data-scroller]")?.getBoundingClientRect().top ?? 0;
		for (const row of document.querySelectorAll(".fo-blocks .fo-blk")) {
			const at = row.getBoundingClientRect().top;
			if (at >= top) return { id: row.getAttribute("data-block-id"), at };
		}
	}) as Promise<{ id: string; at: number }>;
const topOf = (page: Page, id: string) =>
	page
		.locator(`.fo-blocks .fo-blk[data-block-id="${id}"]`)
		.evaluate((el) => el.getBoundingClientRect().top);

async function drag(page: Page, from: { x: number; y: number }, by: { x: number; y: number }) {
	await page.mouse.move(from.x, from.y);
	await page.mouse.down();
	await page.mouse.move(from.x + by.x / 2, from.y + by.y / 2);
	await page.mouse.move(from.x + by.x, from.y + by.y);
	await page.waitForTimeout(40);
	await page.mouse.up();
	await page.waitForTimeout(40);
}

test.describe("on a computer", () => {
	test.use({ viewport: { width: 1320, height: 800 } });

	test("docked: the text makes way, and what one reads stays", async ({ page }) => {
		await open(page);
		await page.locator("[data-scroller]").evaluate((el) => {
			el.scrollTop = 900;
		});
		await page.waitForTimeout(100);
		const before = await reading(page);
		await button(page).click();
		const box = await settled(page);
		await expect(side(page)).toHaveAttribute("data-look", "docked");
		await expect(side(page)).toHaveAttribute("role", "complementary");
		await expect(side(page)).toHaveAttribute("aria-label", "Demo");
		expect(box).toEqual({ x: 960, y: 0, width: 360, height: 800 });
		await expect(button(page)).toHaveAttribute("aria-pressed", "true");
		expect(Math.abs((await topOf(page, before.id)) - before.at)).toBeLessThan(2);

		// Further than it goes: the text keeps 440.
		await drag(page, { x: 960, y: 400 }, { x: -500, y: 0 });
		expect((await settled(page)).width).toBe(640);
		expect(Math.abs((await topOf(page, before.id)) - before.at)).toBeLessThan(2);
		await drag(page, { x: 680, y: 400 }, { x: 600, y: 0 });
		expect((await settled(page)).width).toBe(300);
		await page.mouse.dblclick(1020, 400);
		expect((await settled(page)).width).toBe(360);

		const edge = side(page).getByRole("separator");
		await edge.focus();
		await edge.press("ArrowLeft");
		await expect(edge).toHaveAttribute("aria-valuenow", "376");

		await button(page).click();
		await expect(side(page)).toHaveCount(0);
		await expect(page.locator(".folio")).toHaveCSS("padding-right", "0px");
		expect(Math.abs((await topOf(page, before.id)) - before.at)).toBeLessThan(2);
	});

	test("floating and back: nothing in it is drawn anew", async ({ page }) => {
		await open(page);
		await openSide(page);
		await field(page).fill("half a sentence");
		await field(page).evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(4, 4));
		await page.locator(".list").evaluate((el) => {
			el.scrollTop = 200;
		});
		await side(page).getByRole("button", { name: "Let it float" }).click();
		const box = await settled(page);
		expect([box.width, box.height]).toEqual([360, 560]);
		expect(box.x + box.width).toBe(1308);
		await expect(page.locator(".folio")).toHaveCSS("padding-right", "0px");
		await expect(field(page)).toHaveValue("half a sentence");
		await expect(field(page)).toBeFocused();
		expect(await field(page).evaluate((el: HTMLTextAreaElement) => el.selectionStart)).toBe(4);
		expect(await page.locator(".list").evaluate((el) => el.scrollTop)).toBe(200);
		expect(await run(page, (w) => [w.drawn, w.shut, w.looks])).toEqual([1, 0, ["floating"]]);

		// By its row, no further than the edge of the window.
		await drag(page, { x: box.x + 150, y: box.y + 20 }, { x: -2000, y: 0 });
		expect((await settled(page)).x).toBe(12);
		// By a corner, no smaller than it may be.
		const now = await settled(page);
		await drag(
			page,
			{ x: now.x + now.width, y: now.y + now.height },
			{ x: -500, y: -500 },
		);
		const small = await settled(page);
		expect([small.width, small.height]).toEqual([300, 280]);

		// Kept, and moved back into a window that is smaller.
		await run(page, (w) => w.a.closeSide());
		await expect(side(page)).toHaveCount(0);
		await openSide(page);
		expect(await settled(page)).toEqual(small);
		await page.setViewportSize({ width: 900, height: 300 });
		await expect
			.poll(async () => {
				const at = await settled(page);
				return at.y + at.height <= 288 + 1 && at.y >= 12;
			})
			.toBe(true);
		await side(page).getByRole("button", { name: "Dock at the side" }).click();
		await expect(side(page)).toHaveAttribute("data-look", "docked");
	});

	test("without room beside the text it floats by itself", async ({ page }) => {
		await open(page);
		await openSide(page);
		await page.setViewportSize({ width: 735, height: 700 });
		await expect(side(page)).toHaveAttribute("data-look", "floating");
		await expect(side(page).getByRole("button")).toHaveCount(1);
		await page.setViewportSize({ width: 1000, height: 700 });
		await expect(side(page)).toHaveAttribute("data-look", "docked");
	});

	test("the caret stays in the text, and comes back to it", async ({ page }) => {
		await open(page);
		const text = page.locator(".fo-blocks [data-rich]").nth(1);
		await text.click({ position: { x: 60, y: 10 } });
		await button(page).click();
		await settled(page);
		await expect(text).toBeFocused();
		await page.keyboard.type("XX");
		await expect(text).toContainText("XX");
		await field(page).click();
		await page.keyboard.press("Escape");
		await expect(text).toBeFocused();
		await page.keyboard.type("YY");
		await expect(text).toContainText("XXYY");
		await expect(side(page)).toHaveCount(0);
		expect(await run(page, (w) => [w.drawn, w.shut])).toEqual([0, 1]);
	});

	test("Escape is for what is in it first, and keys are not the document's", async ({ page }) => {
		await open(page);
		await openSide(page);
		await field(page).evaluate((el) =>
			el.addEventListener("keydown", (event) => event.preventDefault(), { once: true }),
		);
		await field(page).press("Escape");
		await field(page).press("ControlOrMeta+j");
		expect(await run(page, (w) => [w.shut, w.pressed ?? 0])).toEqual([0, 0]);
		await field(page).press("Escape");
		await expect(side(page)).toHaveCount(0);
	});

	test("on its way out it can come back, and is told once", async ({ page }) => {
		await open(page);
		await openSide(page);
		await run(page, (w) => {
			w.a.closeSide();
			w.a.closeSide();
		});
		await page.waitForTimeout(60);
		await run(page, (w) => void w.a.openSide(w.panel));
		await page.waitForTimeout(500);
		expect((await settled(page)).x).toBe(960);
		expect(await run(page, (w) => [w.drawn, w.shut, w.a.getSide()])).toEqual([1, 1, "demo"]);
		// The plugin goes, and takes it along.
		await run(page, (w) => w.a.update({ plugins: [] }));
		await expect(side(page)).toHaveCount(0);
		expect(await run(page, (w) => [w.drawn, w.shut])).toEqual([0, 2]);
	});

	test("in a page that scrolls it stays in view", async ({ page }) => {
		await open(page, {
			css: "#a{margin:200px 40px}.folio{height:auto!important}.fo-scroller{height:auto!important}",
			options: '{ header: false, statusbar: false, virtualize: false }',
		});
		await openSide(page);
		await page.evaluate(() => window.scrollTo(0, 1500));
		await page.waitForTimeout(100);
		const box = await settled(page);
		expect(box).toEqual({ x: 920, y: 0, width: 360, height: 800 });
		const before = await reading(page);
		await drag(page, { x: 920, y: 400 }, { x: -120, y: 0 });
		expect((await settled(page)).width).toBe(480);
		expect(Math.abs((await topOf(page, before.id)) - before.at)).toBeLessThan(2);
	});

	test("the corner: in the header, else at the end of the tools", async ({ page }) => {
		await open(page);
		await expect(page.locator(".fo-topbar-group.end > :last-child")).toHaveAttribute(
			"data-item",
			"demo",
		);
		await expect(page.locator(".fo-corner")).toHaveCount(0);
		await run(page, (w) => w.a.update({ header: false }));
		const box = await page.locator(".fo-corner [data-item]").boundingBox();
		expect(box && box.x + box.width).toBeGreaterThan(1290);
		await button(page).click();
		await settled(page);
		const moved = await page.locator(".fo-corner [data-item]").boundingBox();
		expect(moved && moved.x + moved.width).toBeLessThan(960);
	});

	test("less motion: it only fades", async ({ page }) => {
		await page.emulateMedia({ reducedMotion: "reduce" });
		await open(page);
		await run(page, (w) => void w.a.openSide(w.panel));
		await side(page).waitFor();
		await expect(panel(page)).toHaveCSS("transform", "none");
		await expect(panel(page)).toHaveCSS("opacity", "1");
	});
});

test.describe("on a phone", () => {
	test.use(phone);

	const high = (page: Page) => side(page).evaluate((el) => el.getBoundingClientRect().height);

	test("the grip is for the height only, and closing for the button", async ({ page }) => {
		await open(page);
		await openSide(page);
		const all = await page.evaluate(() => window.innerHeight);
		await expect(side(page)).toHaveAttribute("data-look", "sheet");
		expect(Math.abs((await high(page)) / all - 0.58)).toBeLessThan(0.01);
		const grip = side(page).getByRole("slider");
		const at = await grip.boundingBox();
		if (!at) throw new Error("no grip");
		expect(at.height).toBeGreaterThanOrEqual(24);
		const from = { x: at.x + at.width / 2, y: at.y + 12 };
		await drag(page, from, { x: 0, y: all });
		expect(Math.abs((await high(page)) / all - 0.3)).toBeLessThan(0.01);
		expect(await run(page, (w) => w.shut)).toBe(0);

		await grip.click();
		await expect(grip).toHaveAttribute("aria-valuenow", "92");
		await settled(page);
		await grip.click();
		await expect(grip).toHaveAttribute("aria-valuenow", "58");
		await grip.press("ArrowUp");
		await expect(grip).toHaveAttribute("aria-valuenow", "68");
		await settled(page);

		const close = side(page).getByRole("button", { name: "Close" });
		const box = await close.boundingBox();
		expect(box && Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
		await close.tap();
		await expect(side(page)).toHaveCount(0);
		await openSide(page);
		await expect(grip).toHaveAttribute("aria-valuenow", "68");
	});

	test("the toolbar of a selected block makes way for it, and comes back", async ({ page }) => {
		await open(page, { options: '{ defaultValue: "Above\\n\\n---\\n\\nBelow" }' });
		const bar = page.locator(".fo-dock[data-open]:not(.fo-rest *)");
		await page.getByRole("main").getByRole("separator").tap();
		await expect(bar).toBeVisible();
		await openSide(page);
		await expect(bar).toHaveCount(0);
		await side(page).getByRole("button", { name: "Close" }).tap();
		await expect(bar).toBeVisible();
	});

	test("over the keyboard while one writes in it, away while in the text", async ({ page }) => {
		await open(page);
		const size = page.viewportSize() as { width: number; height: number };
		await openSide(page);
		await field(page).tap();
		// The keyboard takes from the height.
		await page.setViewportSize({ ...size, height: size.height - 300 });
		await expect
			.poll(async () => {
				const box = await panel(page).boundingBox();
				return box && Math.round(box.y + box.height);
			})
			.toBe(size.height - 300);
		expect((await panel(page).boundingBox())?.y).toBeGreaterThan(0);
		await expect(panel(page)).toBeVisible();
		await run(page, () => {
			(document.querySelector(".fo-blocks [data-rich]") as HTMLElement).focus();
		});
		await expect(panel(page)).toBeHidden();
		await page.setViewportSize(size);
		await expect(panel(page)).toBeVisible();
	});
});
