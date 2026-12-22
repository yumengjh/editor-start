import { devices, expect, test } from "@playwright/test";

/* The demo page's liquid glass toolbar: injected files only, on a phone. */

const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];
test.use(phone);

test("the injected skin frames the toolbar, lights a press and animates it away", async ({
	page,
}) => {
	const errors: string[] = [];
	page.on("pageerror", (e) => errors.push(e.message));
	// The copy that animates away is gone in a moment: note that it was there.
	await page.addInitScript(() => {
		new MutationObserver((records) => {
			for (const { addedNodes } of records)
				for (const node of addedNodes)
					if (node instanceof Element && node.matches("[data-lg-leaving]"))
						Object.assign(window, { left: true });
		}).observe(document, { childList: true, subtree: true });
	});
	await page.goto("/");
	await page.locator(".fo-blocks [data-rich]").nth(1).tap();
	const dock = page.locator(".fo-dock:not([data-lg-leaving])");
	await expect(dock).toBeVisible();

	const glass = await dock.evaluate((el) => {
		const s = getComputedStyle(el, "::before");
		return { radius: s.borderTopLeftRadius, blur: s.backdropFilter, left: s.left };
	});
	expect(glass.radius).toBe("28px");
	expect(glass.blur).toContain("blur");
	expect(glass.left).toBe("8px");
	// Text runs on behind the glass, and the frame ends above the screen's edge.
	const [bar, scroller] = await Promise.all([
		page.locator(".fo-dock-bar").boundingBox(),
		page.locator(".fo-editor-scroller").boundingBox(),
	]);
	expect((scroller?.y ?? 0) + (scroller?.height ?? 0)).toBeGreaterThan(
		(bar?.y ?? 0) + 20,
	);

	const button = dock.getByRole("button").nth(1);
	const box = await button.boundingBox();
	const x = (box?.x ?? 0) + 20;
	const y = (box?.y ?? 0) + 20;
	const cdp = await page.context().newCDPSession(page);
	await cdp.send("Input.dispatchTouchEvent", {
		type: "touchStart",
		touchPoints: [{ x, y }],
	});
	await expect(dock).toHaveAttribute("data-lg-lens");
	await expect
		.poll(() => dock.evaluate((el) => el.style.getPropertyValue("--lg-x")))
		.toBe(`${x - 8}px`);
	await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
	await expect(dock).not.toHaveAttribute("data-lg-lens");

	await dock.getByRole("button").last().tap();
	await page.waitForFunction(() => (window as { left?: boolean }).left);
	await expect(page.locator(".fo-dock")).toHaveCount(0);
	expect(errors).toEqual([]);
});

test("the skin's script may run before the page has a body", async ({ page }) => {
	const errors: string[] = [];
	page.on("pageerror", (e) => errors.push(e.message));
	await page.goto("/robots.txt");
	const result = await page.evaluate(async () => {
		const body = document.body;
		body.remove();
		await import(`${location.origin}/skins/liquid-glass/liquid-glass.js`);
		document.documentElement.append(body);
		document.dispatchEvent(new Event("DOMContentLoaded"));
		const layer = document.createElement("div");
		layer.className = "folio-layer";
		const dock = document.createElement("div");
		dock.className = "fo-dock";
		layer.append(dock);
		body.append(layer);
		await new Promise((done) => setTimeout(done, 50));
		dock.remove();
		await Promise.resolve();
		return layer.querySelectorAll("[data-lg-leaving]").length;
	});
	expect(result).toBe(1);
	expect(errors).toEqual([]);
});
