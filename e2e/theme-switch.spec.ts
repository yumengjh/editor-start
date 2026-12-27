import { devices, expect, type Page, test } from "@playwright/test";
import { WITH_HEADER } from "./header";

/* The site's two looks: 浮岛 (float-glass) and the editor's own (default). */

const LIQUID_GLASS = 'link[href*="liquid-glass"]';
const MOD = process.platform === "darwin" ? "Meta" : "Control";

// A first visit: nothing is stored.
test.use({ storageState: WITH_HEADER });

const html = (page: Page) => page.locator("html");
const switchLook = (page: Page) =>
	page.getByRole("button", { name: /^(外观|Look)/ });
const stored = (page: Page) =>
	page.evaluate(() => window.localStorage.getItem("skin"));
const paragraph = (page: Page) =>
	page.locator(".fo-blocks [data-rich]").nth(1);

async function expectLook(page: Page, look: "float-glass" | "default") {
	if (look === "float-glass") {
		await expect(html(page)).toHaveAttribute("data-skin", look);
		await expect(page.locator(".folio")).toHaveAttribute("data-skin", look);
		await expect(page.locator(".folio-layer")).toHaveAttribute(
			"data-skin",
			look,
		);
		await expect(page.locator(LIQUID_GLASS)).toHaveCount(0);
	} else {
		await expect(html(page)).not.toHaveAttribute("data-skin");
		await expect(page.locator(".folio")).not.toHaveAttribute("data-skin");
		await expect(page.locator(".folio-layer")).not.toHaveAttribute("data-skin");
		await expect(page.locator(LIQUID_GLASS)).toHaveCount(1);
	}
}

test("a first visit is in 浮岛, with none of the default look's files", async ({
	page,
}) => {
	const asked: string[] = [];
	page.on("request", (r) => asked.push(r.url()));
	const errors: string[] = [];
	page.on("pageerror", (e) => errors.push(e.message));
	await page.goto("/");
	await expect(paragraph(page)).toBeVisible();
	await expectLook(page, "float-glass");
	await expect(switchLook(page)).toHaveAttribute(
		"title",
		"外观：浮岛（点按换成默认）",
	);
	expect(asked.filter((url) => url.includes("/skins/"))).toEqual([]);
	// Looking is not choosing.
	expect(await stored(page)).toBeNull();
	expect(errors).toEqual([]);

	await page.goto("/en");
	await expect(switchLook(page)).toHaveAttribute(
		"title",
		"Look: Float Glass (click for the default one)",
	);
});

test("changing the look keeps the text, the caret and what can be undone", async ({
	page,
}) => {
	const errors: string[] = [];
	page.on("pageerror", (e) => errors.push(e.message));
	await page.goto("/");
	const text = paragraph(page);
	const before = await text.innerText();
	await text.click();
	await page.keyboard.press("End");
	await page.keyboard.type(" one");

	await switchLook(page).click();
	await expectLook(page, "default");
	await page.keyboard.type(" two");
	await expect(text).toHaveText(`${before} one two`);

	await switchLook(page).click();
	await expectLook(page, "float-glass");
	await page.keyboard.type(" three");
	await expect(text).toHaveText(`${before} one two three`);

	await expect(async () => {
		await page.keyboard.press(`${MOD}+z`);
		await expect(text).toHaveText(before, { timeout: 100 });
	}).toPass();
	expect(errors).toEqual([]);
});

test("the default look is the editor's own, untouched by 浮岛's styles", async ({
	page,
}) => {
	// Both are on the page: one must not reach into the other.
	await page.emulateMedia({ colorScheme: "light" });
	await page.goto("/?skin=default");
	await expect(paragraph(page)).toBeVisible();
	await expect(page.locator(".fo-blocks a").first()).toHaveCSS(
		"color",
		"rgb(0, 102, 204)",
	);
	await expect(page.locator(".fo-topbar")).toHaveCSS(
		"border-bottom-color",
		"rgb(230, 230, 233)",
	);
	await expect(page.locator(".folio")).toHaveCSS(
		"background-color",
		"rgb(255, 255, 255)",
	);
	await page.getByRole("button", { name: "显示设置" }).click();
	await expect(page.locator(".fo-floating")).toHaveCSS("border-radius", "10px");
	await expect(page.locator(".fo-floating")).toHaveCSS(
		"backdrop-filter",
		"none",
	);
});

test("the choice is kept, and every page follows it", async ({ page }) => {
	await page.goto("/");
	await switchLook(page).click();
	expect(await stored(page)).toBe("default");
	await page.reload();
	await expect(paragraph(page)).toBeVisible();
	await expectLook(page, "default");
	for (const path of ["/render", "/board", "/nowhere"]) {
		await page.goto(path);
		await expect(html(page), path).not.toHaveAttribute("data-skin");
	}

	await page.goto("/render");
	await expect(page.locator(".folio-view article")).toBeVisible();
	await switchLook(page).click();
	expect(await stored(page)).toBe("float-glass");
	for (const path of ["/render", "/board", "/nowhere", "/en"]) {
		await page.goto(path);
		await expect(html(page), path).toHaveAttribute("data-skin", "float-glass");
	}
	await expectLook(page, "float-glass");
});

test("the look is there before anything is painted", async ({ page }) => {
	await page.addInitScript(() => {
		// The document is still empty here: wait for the parser to open <body>.
		new MutationObserver((_, observer) => {
			if (!document.body) return;
			observer.disconnect();
			const seen = window as never as { firstLook: string | null };
			seen.firstLook = document.documentElement.getAttribute("data-skin");
		}).observe(document, { childList: true, subtree: true });
	});
	const first = () =>
		page.evaluate(() => (window as never as { firstLook: string }).firstLook);
	await page.goto("/");
	expect(await first()).toBe("float-glass");
	await page.evaluate(() => window.localStorage.setItem("skin", "default"));
	await page.reload();
	expect(await first()).toBeNull();
});

test("a link can ask for a look without changing the visitor's choice", async ({
	page,
}) => {
	await page.goto("/?skin=default");
	await expect(paragraph(page)).toBeVisible();
	await expectLook(page, "default");
	expect(await stored(page)).toBeNull();
	await page.goto("/render?skin=default");
	await expect(html(page)).not.toHaveAttribute("data-skin");
	await page.reload();
	await expect(html(page)).not.toHaveAttribute("data-skin");

	// Until the visitor chooses: then the link has done its part.
	await switchLook(page).click();
	await expect(html(page)).toHaveAttribute("data-skin", "float-glass");
	await expect(page).not.toHaveURL(/skin=/);
	expect(await stored(page)).toBe("float-glass");
	await page.goto("/?skin=nonsense");
	await expect(paragraph(page)).toBeVisible();
	await expectLook(page, "float-glass");
});

test("the benchmark measures the editor's own look", async ({ page }) => {
	await page.goto("/?bench=50&skin=float-glass");
	await expect(page.locator(".fo-blocks .fo-blk").first()).toBeVisible();
	await expectLook(page, "default");
	expect(await page.evaluate(() => Object.keys(window.localStorage))).toEqual([
		"folio-header",
	]);
});

test("the pages without an editor take the look's colors, light and dark", async ({
	page,
}) => {
	const colors = (selector: string) =>
		page.locator(selector).evaluate((el) => {
			const { color, backgroundColor } = getComputedStyle(el);
			return { color, backgroundColor };
		});
	await page.goto("/render?doc=nocode");
	await expect(page.locator(".folio-view article")).toBeVisible();
	const ink = { light: "rgb(28, 28, 30)", dark: "rgb(255, 255, 255)" };
	const paper = { light: "rgb(251, 251, 253)", dark: "rgb(28, 28, 30)" };
	for (const theme of ["light", "dark"] as const) {
		await page.evaluate((t) => window.localStorage.setItem("theme", t), theme);
		await page.goto("/render?doc=nocode");
		await expect(page.locator(".folio-view article")).toBeVisible();
		await expect
			.poll(async () => (await colors("body")).backgroundColor)
			.toBe(paper[theme]);
		expect((await colors(".folio-view")).color).toBe(ink[theme]);

		await page.goto("/nowhere");
		await expect(html(page)).toHaveCSS("color-scheme", theme);
		await expect
			.poll(async () => (await colors("body")).backgroundColor)
			.toBe(paper[theme]);
		const home = page.locator(".apple-button-primary");
		await expect(home).toHaveCSS("height", "44px");
		await expect(home).toHaveCSS(
			"background-color",
			theme === "light" ? "rgb(0, 122, 255)" : "rgb(10, 132, 255)",
		);
	}
	// "auto" is what the system says.
	await page.evaluate(() => window.localStorage.setItem("theme", "auto"));
	await page.emulateMedia({ colorScheme: "dark" });
	await page.goto("/nowhere");
	await expect(page.locator("body")).toHaveCSS("background-color", paper.dark);
	await page.emulateMedia({ colorScheme: "light" });
	await expect(page.locator("body")).toHaveCSS("background-color", paper.light);
});

test.describe("on a phone", () => {
	const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];
	test.use(phone);

	test("the switch is in reach, and the toolbar stays while the look changes", async ({
		page,
	}) => {
		await page.goto("/");
		const text = paragraph(page);
		await text.tap();
		const dock = page.locator(".fo-dock[data-open]");
		await expect(dock).toBeVisible();

		const box = await switchLook(page).boundingBox();
		expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
		expect((box?.x ?? 0) + (box?.width ?? 999)).toBeLessThanOrEqual(390);

		await switchLook(page).tap();
		await expectLook(page, "default");
		await expect(text).toBeFocused();
		await expect(dock).toBeVisible();
		await switchLook(page).tap();
		await expectLook(page, "float-glass");
		await expect(text).toBeFocused();
		await expect(dock).toBeVisible();

		// The default look's script cannot be unloaded: it keeps its hands off.
		const button = await dock.getByRole("button").nth(1).boundingBox();
		const cdp = await page.context().newCDPSession(page);
		await cdp.send("Input.dispatchTouchEvent", {
			type: "touchStart",
			touchPoints: [
				{ x: (button?.x ?? 0) + 20, y: (button?.y ?? 0) + 20 },
			],
		});
		await page.waitForTimeout(50);
		await expect(dock).not.toHaveAttribute("data-lg-press");
		await expect(dock).not.toHaveAttribute("style", /--lg-/);
		await cdp.send("Input.dispatchTouchEvent", {
			type: "touchEnd",
			touchPoints: [],
		});
	});
});
