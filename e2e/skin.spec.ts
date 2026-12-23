import { devices, expect, test } from "@playwright/test";

/* The demo page's liquid glass toolbar: injected files only, on a phone. */

const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];
test.use(phone);

test("the injected skin frames the toolbar, lights a press and fades it away", async ({
	page,
}) => {
	const errors: string[] = [];
	page.on("pageerror", (e) => errors.push(e.message));
	// Only the default look has it.
	await page.goto("/?skin=default");
	await page.locator(".fo-blocks [data-rich]").nth(1).tap();
	const dock = page.locator(".fo-dock");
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
	await expect(dock).not.toHaveAttribute("data-open");
	await expect(page.locator(".fo-dock")).toHaveCount(0);
	expect(errors).toEqual([]);
});
