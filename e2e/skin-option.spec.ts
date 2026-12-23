import { existsSync, readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";

/* The `skin` option on its own, in the package build and without the demo site. */

const dist = new URL("../packages/folio/dist/", import.meta.url);
test.skip(
	!existsSync(new URL("folio.standalone.js", dist)),
	"run `pnpm --dir packages/folio build` first",
);

const CSS = `
body { margin: 0; display: grid; grid-template-columns: 1fr 1fr; }
#a, #b { height: 700px; }
[data-skin="test"] { --fo-gap: 12; --fo-align: center; --fo-leave: 400; }
.folio-layer[data-skin="test"] .fo-floating[data-leaving] {
	transform: scale(var(--fo-from));
	opacity: 0;
	transition: transform 0.4s linear, opacity 0.4s linear;
}`;

async function open(page: Page) {
	await page.route("http://folio.test/**", (route) => {
		const name = new URL(route.request().url()).pathname.slice(1);
		if (name)
			return route.fulfill({
				contentType: name.endsWith(".css") ? "text/css" : "text/javascript",
				body: readFileSync(new URL(name, dist)),
			});
		return route.fulfill({
			contentType: "text/html",
			body: `<!doctype html><html><head><link rel="stylesheet" href="/style.css"><style>${CSS}</style></head><body><div id="a"></div><div id="b"></div>
<script type="module">
import { createEditor } from "/folio.standalone.js";
const options = { defaultValue: "# Title\\n\\ntext", locale: "en" };
window.skin = {
	name: "test",
	icons: { Bold: '<path data-test="bold" d="M4 4h16"/>', History: '<path data-test="history" d="M4 4h16"/>' },
	defaults: { header: ["history", "spacer", "settings"], toolbar: ["bold", "blockType", "emoji"], statusbar: false },
};
window.a = createEditor("#a", { ...options, skin: window.skin });
window.b = createEditor("#b", { ...options, statusbar: true, skin: undefined });
</script></body></html>`,
		});
	});
	await page.goto("http://folio.test/");
	await expect(page.locator("#b .fo-blk-heading")).toHaveText("Title");
}

test("a skin brings its name, icons and defaults to one editor", async ({
	page,
}) => {
	const errors: string[] = [];
	page.on("pageerror", (e) => errors.push(String(e)));
	page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
	await open(page);
	await expect(page.locator("#a .folio")).toHaveAttribute("data-skin", "test");
	await expect(page.locator(".folio-layer").first()).toHaveAttribute(
		"data-skin",
		"test",
	);
	await expect(page.locator('#a [data-test="bold"]')).toHaveCount(1);
	// Those of the version history come in a part of their own.
	await expect(page.locator('#a [data-test="history"]')).toHaveCount(1);
	await expect(page.locator("#a .fo-topbar-group")).toHaveCount(2);
	await expect(page.locator("#a .fo-statusbar")).toHaveCount(0);
	await expect(page.locator("#a .fo-format-toolbar button")).toHaveCount(3);

	await expect(page.locator("#b .folio")).not.toHaveAttribute("data-skin");
	await expect(page.locator("#b [data-test]")).toHaveCount(0);
	await expect(page.locator("#b .fo-statusbar")).toHaveCount(1);

	// The document, its undo steps and the caret stay when the look changes.
	await page.locator("#a .fo-tb-paragraph [data-rich]").click();
	await page.keyboard.press("End");
	await page.keyboard.type(" more");
	const swap = (from: string, to: string, skin: string) =>
		page.evaluate(
			([from, to, skin]) => {
				const w = window as unknown as Record<string, any>;
				w[from].update({ skin: undefined });
				w[to].update({ skin: skin ? w.skin : undefined });
			},
			[from, to, skin],
		);
	await swap("a", "b", "yes");
	await expect(page.locator("#a .folio")).not.toHaveAttribute("data-skin");
	await expect(page.locator(".folio-layer").first()).not.toHaveAttribute(
		"data-skin",
	);
	await expect(page.locator("#a [data-test]")).toHaveCount(0);
	await expect(page.locator("#a .fo-statusbar")).toHaveCount(1);
	await expect(page.locator('#b [data-test="bold"]')).toHaveCount(1);
	// What the host asks for itself wins over the skin.
	await expect(page.locator("#b .fo-statusbar")).toHaveCount(1);
	await page.keyboard.type("!");
	await expect(page.locator("#a .fo-tb-paragraph")).toHaveText("text more!");
	await page.keyboard.press("ControlOrMeta+z");
	await page.keyboard.press("ControlOrMeta+z");
	await expect(page.locator("#a .fo-tb-paragraph")).toHaveText("text");
	expect(errors).toEqual([]);
});

test("a menu knows its button, and leaves a copy for the way back", async ({
	page,
}) => {
	await open(page);
	const button = page.locator("#a .fo-type-select");
	await page.locator("#a .fo-tb-paragraph [data-rich]").click();
	await button.click();
	const menu = page.locator(".fo-type-menu:not([data-leaving])");
	await expect(menu).toBeVisible();
	const at = await menu.evaluate((el: HTMLElement) => {
		const origin = getComputedStyle(el).transformOrigin.split(" ");
		// Not from its box: that one moves while it comes in.
		const left = Number.parseFloat(el.style.left);
		const top = Number.parseFloat(el.style.top);
		return {
			x: left + Number.parseFloat(origin[0]),
			y: top + Number.parseFloat(origin[1]),
			top,
			middle: left + el.offsetWidth / 2,
			from: Number(el.style.getPropertyValue("--fo-from")),
			width: el.offsetWidth,
		};
	});
	const box = await button.boundingBox();
	if (!box) throw new Error("no button");
	expect(at.x).toBeCloseTo(box.x + box.width / 2, 0);
	expect(at.y).toBeCloseTo(box.y + box.height / 2, 0);
	expect(at.top).toBeCloseTo(box.y + box.height + 12, 0);
	expect(at.middle).toBeCloseTo(box.x + box.width / 2, 0);
	expect(at.from).toBeCloseTo(Math.min(0.5, box.width / at.width), 2);

	// Closed at once for everything but the eye.
	const copy = page.locator(".fo-type-menu[data-leaving]");
	await button.click();
	const leaving = await copy.evaluate((el: HTMLElement) => ({
		inert: el.inert,
		hidden: el.getAttribute("aria-hidden"),
		role: el.getAttribute("role"),
	}));
	expect(leaving).toEqual({ inert: true, hidden: "true", role: null });
	await expect(menu).toHaveCount(0);
	await expect(button).toHaveAttribute("aria-expanded", "false");
	await expect(copy).toHaveCount(0);

	// The default look has none of it.
	await page.locator("#b .fo-tb-paragraph [data-rich]").click();
	await page.locator("#b .fo-type-select").first().click();
	await expect(menu).toBeVisible();
	const gap = await menu.evaluate((el: HTMLElement) =>
		Number.parseFloat(el.style.top),
	);
	const other = await page.locator("#b .fo-type-select").first().boundingBox();
	expect(gap).toBeCloseTo((other?.y ?? 0) + (other?.height ?? 0) + 6, 0);
	await page.keyboard.press("Escape");
	expect(await page.locator(".fo-type-menu").count()).toBe(0);
});
