import { existsSync, readFileSync } from "node:fs";
import { devices, expect, type Locator, type Page, test } from "@playwright/test";

/*
 * The option `onKeyboardPanel` with what @yumg/float-glass gives for it, in the
 * package builds: the site does not use it.
 */

const folio = new URL("../packages/folio/dist/", import.meta.url);
const glass = new URL("../packages/float-glass/dist/", import.meta.url);
test.skip(
	!existsSync(new URL("folio.standalone.js", folio)) ||
		!existsSync(new URL("panels.js", glass)),
	"build packages/folio and packages/float-glass first",
);
test.skip(({ browserName }) => browserName !== "chromium", "touches need CDP");
const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];
test.use(phone);

const errors: string[] = [];
async function open(page: Page, extra = "onKeyboardPanel: hooks") {
	errors.length = 0;
	page.on("pageerror", (e) => errors.push(e.message));
	await page.route("http://folio.test/**", (route) => {
		const name = new URL(route.request().url()).pathname.slice(1);
		if (name)
			return route.fulfill({
				contentType: name.endsWith(".css") ? "text/css" : "text/javascript",
				body: readFileSync(
					name.startsWith("glass/")
						? new URL(name.slice(6), glass)
						: new URL(name, folio),
				),
			});
		return route.fulfill({
			contentType: "text/html",
			body: `<!doctype html><html data-skin="float-glass"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/glass/style.css"><style>html,body,#a{height:100%;margin:0}</style><div id="a"></div>
<script type="module">
import { createEditor } from "/folio.standalone.js";
import { floatGlass } from "/glass/index.js";
import { slidingPanels } from "/glass/panels.js";
window.steps = 0;
window.pressed = [];
const sliding = slidingPanels({ onStep: () => window.steps++ });
const hooks = { ...sliding, press(name) { window.pressed.push(name); sliding.press(name); } };
window.a = createEditor("#a", { locale: "en", defaultValue: "one\\n\\ntwo", skin: floatGlass, ${extra} });
</script></html>`,
		});
	});
	await page.goto("http://folio.test/");
	await page.locator(".fo-tb-paragraph [data-rich]").first().tap();
	await expect(page.locator(".fo-dock[data-open]")).toBeVisible();
}

async function finger(page: Page) {
	const client = await page.context().newCDPSession(page);
	const send = (type: string, at?: { x: number; y: number }) =>
		client.send("Input.dispatchTouchEvent", {
			type: type as "touchStart",
			touchPoints: at ? [at] : [],
		});
	return {
		down: (at: { x: number; y: number }) => send("touchStart", at),
		move: (at: { x: number; y: number }) => send("touchMove", at),
		up: () => send("touchEnd"),
	};
}
const middle = async (target: Locator) => {
	const box = await target.boundingBox();
	if (!box) throw new Error("not on the page");
	return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
/** Once nothing moves any more. */
const settled = (target: Locator) =>
	target.evaluate((el) =>
		Promise.all(el.getAnimations().map((a) => a.finished)).then(() => {}),
	);
const panel = (page: Page) => page.locator(".fo-dock-popover[data-open]");
const strip = (page: Page) =>
	page.locator(".fo-dock-items:not([data-side])");
const plus = (page: Page) => strip(page).locator(".fo-icon-btn").first();
const scrolled = (page: Page) => strip(page).evaluate((el) => el.scrollLeft);

test("the finger that holds + goes on to a tile, and lets go of it", async ({
	page,
}) => {
	await open(page);
	const touch = await finger(page);
	const from = await middle(plus(page));
	await touch.down(from);
	await expect(panel(page)).toBeVisible();
	await settled(panel(page));
	// Sideways first: the strip must not take the finger away.
	await touch.move({ x: from.x + 40, y: from.y });
	const tiles = panel(page).locator(".fo-dock-grid button");
	const lit = page.locator(".fo-dock-popover [data-lit]");
	await touch.move(await middle(tiles.first()));
	await expect(lit).toHaveText((await tiles.first().textContent()) ?? "");
	await expect(panel(page).locator(".fg-light-tile")).toHaveAttribute("data-on");
	await touch.move(await middle(tiles.filter({ hasText: /^Quote$/ })));
	await expect(lit).toHaveText("Quote");
	await touch.up();
	await expect(panel(page)).toHaveCount(0);
	await expect(page.locator(".fo-blocks .fo-tb-quote")).toHaveCount(1);
	expect(await scrolled(page)).toBe(0);
	expect(
		await page.evaluate(() => {
			const { steps, pressed } = window as unknown as {
				steps: number;
				pressed: string[];
			};
			return { steps, pressed };
		}),
	).toEqual({ steps: 2, pressed: ["insert"] });
	// The lights went with the panel.
	await expect(page.locator(".fg-light")).toHaveCount(0);
	expect(errors).toEqual([]);
});

test("held and let go of, + leaves its panel open; the strip still slides from it", async ({
	page,
}) => {
	await open(page, "");
	const touch = await finger(page);
	const from = await middle(plus(page));
	await touch.down(from);
	await expect(panel(page)).toBeVisible();
	await touch.up();
	await page.waitForTimeout(500);
	await expect(panel(page)).toBeVisible();
	await expect(page.locator(".fo-tb-paragraph [data-rich]").first()).toBeFocused();
	await plus(page).tap();
	await expect(panel(page)).toHaveCount(0);
	await page.waitForTimeout(400);
	await touch.down({ x: from.x + 20, y: from.y });
	for (const by of [6, 20, 40, 60])
		await touch.move({ x: from.x + 20 - by, y: from.y });
	await touch.up();
	await expect.poll(() => scrolled(page)).toBeGreaterThan(5);
	await expect(panel(page)).toHaveCount(0);
	expect(errors).toEqual([]);
});
