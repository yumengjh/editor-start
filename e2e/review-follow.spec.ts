import { readFileSync } from "node:fs";
import { devices, expect, type Page, test } from "@playwright/test";

/*
 * Changes that come are gone to one after the other (`follow`), until the user
 * does something else; then a button offers to go on.
 */

const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];
const dist = new URL("../packages/folio/dist/", import.meta.url);
const LONG = Array.from({ length: 80 }, (_, i) => `Paragraph ${i}.`).join("\n\n");

let errors: string[] = [];
test.beforeEach(() => {
	errors = [];
});
test.afterEach(() => {
	expect(errors).toEqual([]);
});

async function open(page: Page, value = LONG, options = "{}") {
	page.on("pageerror", (e) => errors.push(e.message));
	await page.route("https://folio.test/**", (route) => {
		const file = new URL(route.request().url()).pathname.slice(1);
		if (!file)
			return route.fulfill({
				contentType: "text/html",
				body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body style="margin:0"><div id="a" style="height:100vh"></div><script type="module">
import { createEditor } from "/folio.standalone.js";
import { makeChanges } from "/review.js";
window.a = createEditor("#a", { locale: "en", defaultValue: ${JSON.stringify(value)}, ...(${options}) });
const start = window.a.getBlocks();
const now = structuredClone(start);
/** Rewrites these paragraphs as well, and shows all there are. */
window.change = (numbers, options = {}) => {
	// Another block each time: one that is compared once is known by what it was then.
	for (const n of numbers) now[n] = { ...now[n], content: [{ text: "Changed " + n + ", in other words." }] };
	return window.a.review.show([{ id: "one", by: "Helper", changes: makeChanges(start, now).map((change) => ({ ...change, id: change.before.id, group: change.before.id })) }], { follow: true, ...options });
};
/** Which changes were in sight for a while, in the order they were, and what had the focus. */
window.seen = [];
window.focused = new Set();
/** What was about to change, in sight. */
window.framed = new Set();
const since = new Map();
const look = (time) => {
	const port = document.querySelector("[data-scroller]").getBoundingClientRect();
	const bar = document.querySelector(".fo-review-controls")?.getBoundingClientRect();
	const bottom = bar?.height ? bar.top : port.bottom;
	for (const row of document.querySelectorAll(".fo-review-row")) {
		const n = Number(/Changed (\\d+)/.exec(row.textContent)?.[1]);
		const box = row.getBoundingClientRect();
		if (box.top < port.top || box.bottom > bottom) { since.delete(n); continue; }
		if (!since.has(n)) since.set(n, time);
		if (time - since.get(n) > 150 && !window.seen.includes(n)) window.seen.push(n);
	}
	for (const block of document.querySelectorAll(".fo-blk[data-coming]")) {
		const box = block.getBoundingClientRect();
		if (box.top >= port.top && box.bottom <= bottom) window.framed.add(block.querySelector(".fo-rich")?.textContent);
	}
	window.focused.add(document.activeElement?.className ?? "");
	requestAnimationFrame(look);
};
requestAnimationFrame(look);
window.ready = true;
</script></body></html>`,
			});
		return route.fulfill({
			contentType: file.endsWith(".css") ? "text/css" : "text/javascript",
			body: readFileSync(new URL(file, dist)),
		});
	});
	await page.goto("https://folio.test/");
	await page.locator(".fo-blocks .fo-blk").first().waitFor();
	await page.waitForFunction("window.ready");
}

const change = (page: Page, numbers: number[], options = "{}") =>
	page.evaluate(`window.change(${JSON.stringify(numbers)}, ${options})`);
const seen = (page: Page) => page.evaluate("window.seen") as Promise<number[]>;
const top = (page: Page) =>
	page.evaluate(
		() => document.querySelector("[data-scroller]")?.scrollTop ?? 0,
	);
const button = (page: Page) => page.locator(".fo-review-follow");
const rows = (page: Page) => page.locator(".fo-review-row");

for (const motion of ["no-preference", "reduce"] as const)
	test.describe(`motion: ${motion}`, () => {
		test.use({ contextOptions: { reducedMotion: motion } });

		test("one is taken to each, from the top, and the focus stays", async ({
			page,
		}) => {
			await open(page);
			await change(page, [2, 3, 30, 50, 70]);
			await expect
				.poll(() => seen(page), { timeout: 15_000 })
				.toEqual([2, 3, 30, 50, 70]);
			await expect(button(page)).toHaveCount(0);
			const focused = await page.evaluate("[...window.focused].join()");
			expect(focused).not.toContain("fo-review-row");
			// Those that are looked at are what the buttons are about.
			await expect(page.locator(".fo-review-count")).toHaveText("5 / 5");
		});

		test("those that come meanwhile are gone to as well, what is above last", async ({
			page,
		}) => {
			await open(page);
			await change(page, [30]);
			await expect
				.poll(() => seen(page), { timeout: 10_000 })
				.toContain(30);
			await change(page, [1, 55]);
			await expect
				.poll(() => seen(page), { timeout: 15_000 })
				.toEqual([30, 55, 1]);
		});

		test("scrolling ends it, and the button goes on", async ({ page }) => {
			await open(page);
			await change(page, [2, 30, 50, 70]);
			await expect.poll(() => seen(page), { intervals: [50] }).toEqual([2]);
			await page.mouse.move(400, 300);
			await page.mouse.wheel(0, 40);
			await expect(button(page)).toContainText("Follow along");
			await expect(button(page).locator("b")).toHaveText("3");
			await page.waitForTimeout(300);
			const was = await top(page);
			await page.waitForTimeout(2500);
			expect(await top(page)).toBe(was);
			await button(page).click();
			await expect(button(page)).toHaveCount(0);
			await expect
				.poll(() => seen(page), { timeout: 15_000 })
				.toEqual([2, 30, 50, 70]);
		});
	});

test("the places one gets to alone are not left to see", async ({ page }) => {
	await open(page);
	await change(page, [2, 40]);
	await expect.poll(() => seen(page), { intervals: [50] }).toEqual([2]);
	await page.mouse.move(400, 300);
	await page.mouse.wheel(0, 10);
	await expect(button(page).locator("b")).toHaveText("1");
	await page
		.locator(".fo-blk", { hasText: "Paragraph 40." })
		.evaluate((element) => element.scrollIntoView({ block: "center" }));
	await expect(button(page)).toHaveCount(0);
	await expect(rows(page).filter({ hasText: "Changed 40" })).toBeInViewport();
});

test("what is out of sight appears when one is there", async ({ page }) => {
	await open(page);
	await change(page, [2, 60]);
	await expect(rows(page).filter({ hasText: "Changed 2," })).toHaveCount(1);
	// Not yet: it would have come in where nobody looks.
	await expect(rows(page).filter({ hasText: "Changed 60" })).toHaveCount(0);
	await expect(rows(page).filter({ hasText: "Changed 60" })).toBeInViewport();
	expect(await page.evaluate("[...window.framed]")).toEqual([
		"Paragraph 2.",
		"Paragraph 60.",
	]);
});

for (const [what, act] of [
	[
		"a press in the text",
		(page: Page) => page.locator(".fo-blk", { hasText: "Paragraph 4." }).click(),
	],
	[
		"the button for the next one",
		(page: Page) =>
			page.getByRole("button", { name: "Next change" }).first().click(),
	],
	[
		"to decide",
		(page: Page) => page.locator(".fo-review-bar .fo-review-accept").click(),
	],
] as const)
	test(`${what} ends it`, async ({ page }) => {
		await open(page);
		await change(page, [2, 30, 50, 70]);
		await expect.poll(() => seen(page), { intervals: [50] }).toEqual([2]);
		await act(page);
		await expect(button(page)).toBeVisible();
		// To the next one at most, however long one waits.
		await page.waitForTimeout(4500);
		expect(await seen(page)).not.toContain(50);
	});

test("with `stay` nothing is scrolled, but one can ask for it", async ({
	page,
}) => {
	await open(page);
	await change(page, [30, 60], "{ stay: true }");
	await expect(button(page).locator("b")).toHaveText("2");
	await page.waitForTimeout(1500);
	expect(await top(page)).toBe(0);
	await button(page).click();
	await expect
		.poll(() => seen(page), { timeout: 10_000 })
		.toEqual([30, 60]);
});

test("in a long text that is drawn in parts", async ({ page }) => {
	await open(
		page,
		Array.from({ length: 900 }, (_, i) => `Paragraph ${i}.`).join("\n\n"),
	);
	await expect(page.locator(".fo-blocks-virtual")).toHaveCount(1);
	await change(page, [3, 400, 800]);
	await expect
		.poll(() => seen(page), { timeout: 15_000 })
		.toEqual([3, 400, 800]);
});

test.describe("on a phone", () => {
	test.use(phone);

	test("the button has room for a finger", async ({ page }) => {
		await open(page);
		await change(page, [30, 60], "{ stay: true }");
		await expect(button(page)).toBeVisible();
		const high = await button(page).evaluate(
			(element) =>
				element.getBoundingClientRect().height -
				2 * Number.parseFloat(getComputedStyle(element, "::after").top),
		);
		expect(high).toBeGreaterThanOrEqual(44);
		await button(page).tap();
		await expect
			.poll(() => seen(page), { timeout: 10_000 })
			.toEqual([30, 60]);
	});
});
