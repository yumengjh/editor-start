import { expect, type Page, test } from "@playwright/test";

/*
 * What the assistant changes is gone to where one can see it: beside, above or
 * below the conversation, however high that is, and not behind the keyboard.
 */

test.use({ locale: "zh-CN" });

const code = Array.from(
	{ length: 90 },
	(_, i) => `const line${i} = compute(${i});`,
).join("\n");
const text = [
	"开头一段。",
	`\`\`\`js\n${code}\n\`\`\``,
	...Array.from({ length: 6 }, (_, i) => `结尾第 ${i} 段。`),
].join("\n\n");

type Played = Window & { keyboard(height: number): void };

const side = (page: Page) => page.locator(".fo-side");
const field = (page: Page) => side(page).locator("textarea").first();
const seen = (page: Page) =>
	page.evaluate(() => (window as unknown as { read: string[] }).read);

/** Opens the page with the text above and the conversation, `kept` as it was left. */
async function open(page: Page, kept: object = {}) {
	await page.addInitScript((kept) => {
		localStorage.setItem("folio:side:agent", JSON.stringify(kept));
		const view = new EventTarget();
		let covered = 0;
		Object.assign(view, { offsetTop: 0, offsetLeft: 0, scale: 1 });
		Object.defineProperty(view, "width", { get: () => window.innerWidth });
		Object.defineProperty(view, "height", {
			get: () => window.innerHeight - covered,
		});
		Object.defineProperty(window, "visualViewport", { value: view });
		const read: string[] = [];
		const since = new Map<string, number>();
		Object.assign(window, {
			read,
			keyboard: (height: number) => {
				covered = height;
				view.dispatchEvent(new Event("resize"));
			},
		});
		// What of the changes was there to be read for half a second.
		const look = (now: number) => {
			requestAnimationFrame(look);
			const port = document
				.querySelector("[data-scroller]")
				?.getBoundingClientRect();
			if (!port) return;
			const over = [
				...document.querySelectorAll(".fo-side, .fo-review-controls"),
			]
				.filter((each) => getComputedStyle(each).visibility !== "hidden")
				.map((each) => each.getBoundingClientRect());
			for (const each of document.querySelectorAll(
				".fo-review-row .fo-versions-ins",
			)) {
				const [name] = /换\d/.exec(each.textContent ?? "") ?? [];
				if (!name) continue;
				const box = each.getBoundingClientRect();
				const there =
					box.height > 0 &&
					box.top >= port.top &&
					box.bottom <= Math.min(port.bottom, window.innerHeight - covered) &&
					box.left >= port.left &&
					box.right <= port.right &&
					!over.some(
						(one) =>
							one.height > 0 &&
							box.bottom > one.top &&
							box.top < one.bottom &&
							box.right > one.left &&
							box.left < one.right,
					);
				if (!there) since.delete(name);
				else if (!since.has(name)) since.set(name, now);
				else if (now - (since.get(name) ?? now) > 500 && !read.includes(name))
					read.push(name);
			}
		};
		requestAnimationFrame(look);
	}, kept);
	await page.goto("/");
	await page.locator(".fo-blocks > .fo-blk").first().waitFor();
	await page.getByRole("tab", { name: /源码/ }).click();
	await page.locator("textarea").first().click();
	await page.keyboard.press("ControlOrMeta+a");
	await page.keyboard.insertText(text);
	await page.getByRole("tab", { name: /所见即所得/ }).click();
	await page.locator(".fo-blk-code").first().waitFor();
	await page.locator('[data-item="agentChat"]:visible').first().click();
	await field(page).waitFor();
	await page.evaluate(() => {
		const port = document.querySelector("[data-scroller]");
		if (port) port.scrollTop = 0;
	});
}

/** Two places in the code, too far apart to be seen together, and one after it. */
async function change(page: Page) {
	const edits = [
		{ old: "compute(8)", new: "换1(8)" },
		{ old: "compute(66)", new: "换2(66)" },
		{ old: "结尾第 4 段。", new: "结尾第 4 段换3了。" },
	];
	await field(page).fill(`工具 edit_note ${JSON.stringify({ edits, why: "x" })}`);
	await side(page).getByRole("button", { name: "发送" }).click();
	await expect(side(page).locator(".ya-changed:visible").last()).toContainText(
		"改了 2 段",
		{ timeout: 15_000 },
	);
}
const all = ["换1", "换2", "换3"];

test.describe("beside the text", () => {
	test.use({ viewport: { width: 1440, height: 860 } });

	test("each place in a long code block is gone to", async ({ page }) => {
		await open(page, { docked: true });
		await expect(side(page)).toHaveAttribute("data-look", "docked");
		await change(page);
		await expect.poll(() => seen(page), { timeout: 20_000 }).toEqual(all);
	});

	test("also where the conversation floats over the text", async ({ page }) => {
		await open(page, {
			docked: false,
			box: { left: 200, top: 400, width: 700, height: 440 },
		});
		await expect(side(page)).toHaveAttribute("data-look", "floating");
		await change(page);
		await expect.poll(() => seen(page), { timeout: 20_000 }).toEqual(all);
	});
});

test.describe("on a phone", () => {
	test.use({
		viewport: { width: 390, height: 844 },
		hasTouch: true,
		isMobile: true,
	});

	for (const height of [40, 58, 75])
		test(`above the conversation, ${height}% high`, async ({ page }) => {
			await open(page, { height });
			await expect(side(page)).toHaveAttribute("data-look", "sheet");
			await change(page);
			await expect.poll(() => seen(page), { timeout: 20_000 }).toEqual(all);
		});

	test("with the keyboard over it all it waits, and goes on when that is gone", async ({
		page,
	}) => {
		await open(page);
		await field(page).focus();
		await page.evaluate(() => (window as unknown as Played).keyboard(336));
		await change(page);
		// Sent: the keyboard is to go away, for the text to be seen. It does not
		// take the conversation with it.
		await expect(field(page)).not.toBeFocused();
		await expect(side(page)).toBeVisible();
		await page.waitForTimeout(2500);
		expect(await seen(page)).toEqual([]);
		await page.evaluate(() => (window as unknown as Played).keyboard(0));
		await expect.poll(() => seen(page), { timeout: 20_000 }).toEqual(all);
	});
});
