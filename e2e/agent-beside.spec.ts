import { devices, expect, type Page, test } from "@playwright/test";

// What is asked for at a mark, beside the text: with the model that is played
// on the page (src/components/trial/pretend.ts).

const block = (page: Page, at: number) =>
	page.locator(".fo-blocks > .fo-blk").nth(at);
const cards = (page: Page) =>
	page.locator(".fo-review-beside .fo-annotation-card");
const open = (page: Page) => page.locator(".fo-annotation-card.is-current");
const field = (page: Page) => open(page).locator("textarea");
const number = (page: Page, no: number) =>
	page.locator(".fo-annotations > button", { hasText: String(no) });
const busy = (page: Page) => page.locator(".fo-annotation-busy");
const DONE = { timeout: 20_000 };

async function start(page: Page) {
	await page.goto("/trial#mark");
	await block(page, 0).waitFor();
}
/** Letters of a paragraph are selected, and marked by the keys. */
async function mark(page: Page, at: number, from = 0, to = 12) {
	await block(page, at).evaluate(
		(element, [from, to]) => {
			const rich = element.querySelector<HTMLElement>("[data-rich]");
			const text = rich?.querySelector("span")?.firstChild ?? rich?.firstChild;
			rich?.focus();
			const range = document.createRange();
			if (!text) throw new Error("No text");
			const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
			const node = text.nodeType === 3 ? text : walker.nextNode();
			if (!node) throw new Error("No text");
			range.setStart(node, from);
			range.setEnd(node, to);
			const selection = getSelection();
			selection?.removeAllRanges();
			selection?.addRange(range);
		},
		[from, to],
	);
	await page.keyboard.press("ControlOrMeta+Shift+M");
	await expect(field(page)).toBeFocused();
}
const words = (page: Page) =>
	page.evaluate(() =>
		[...document.querySelectorAll(".fo-blocks > .fo-blk [data-rich]")]
			.map(({ textContent }) => textContent)
			.join("|"),
	);

test.describe("beside the text", () => {
	test.use({ viewport: { width: 1440, height: 860 } });

	test("Enter keeps it, and nothing is asked; ⌘↩ has it done", async ({
		page,
	}) => {
		await start(page);
		const before = await words(page);
		await mark(page, 1);
		await page.keyboard.type("改短一点");
		await page.keyboard.press("Enter");
		await expect(open(page)).toHaveCount(0);
		await page.waitForTimeout(700);
		await expect(busy(page)).toHaveCount(0);

		await number(page, 1).click();
		await expect(field(page)).toBeFocused();
		await page.keyboard.press("ControlOrMeta+Enter");
		// It stays open, and says all it does.
		await expect(busy(page)).toHaveCount(1);
		await expect(open(page)).toContainText("正在想");
		await expect(field(page)).toBeFocused();
		await expect(open(page)).toContainText("1 段等你看", DONE);
		await expect(busy(page)).toHaveCount(0);
		await expect(page.locator(".fo-review-row")).toHaveCount(1);

		// One card for both, and to accept it is to be done with the mark.
		await expect(page.locator(".fo-review-beside .fo-review-card")).toHaveCount(1);
		await open(page).getByRole("button", { name: "接受" }).click();
		await expect(number(page, 1)).toHaveCount(0);
		expect(await words(page)).not.toBe(before);
		await page.locator(".fo-review-back").click();
		await expect(number(page, 1)).toHaveCount(1);
		expect(
			await page.locator(".fo-review-row").first().textContent(),
		).toContain("改过");
	});

	test("one near the bottom comes up as it grows, but not while one writes in the text", async ({
		page,
	}) => {
		await start(page);
		const at = 9;
		const scrolled = () =>
			page.evaluate(
				() => document.querySelector("[data-scroller]")?.scrollTop ?? -1,
			);
		// This page has its tools at the top; where they are at the bottom, the card
		// is above them. Before it is asked: the card takes its place as it grows.
		await page
			.locator(".folio")
			.evaluate((element) => element.setAttribute("data-toolbar", "bottom"));
		await mark(page, at);
		await page.keyboard.type("给几个版本");
		await page.keyboard.press("ControlOrMeta+Enter");
		await expect(open(page).locator(".fo-review-choice")).toHaveCount(3, DONE);
		const tools = page.locator(".fo-format-toolbar");
		await expect
			.poll(async () => {
				const card = await open(page).boundingBox();
				const bar = await tools.boundingBox();
				return card && bar ? Math.round(card.y + card.height - bar.y) : 999;
			})
			.toBeLessThanOrEqual(0);
		await expect(block(page, at - 1)).toBeInViewport();

		// More is said on it, but the caret is in the text.
		await page.keyboard.type("为什么这样写？");
		await page.keyboard.press("Enter");
		await block(page, at - 3).click();
		await page.waitForTimeout(400);
		const before = await scrolled();
		await page.waitForTimeout(3500);
		expect(await scrolled()).toBe(before);
	});

	test("the numbers stay at their words when the panel opens", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1500, height: 860 });
		await start(page);
		await mark(page, 1);
		await page.keyboard.type("改短一点");
		await page.keyboard.press("Enter");
		/** From the left of its paragraph. */
		const at = async () => {
			const own = await number(page, 1).boundingBox();
			const text = await block(page, 1).boundingBox();
			if (!own || !text) throw new Error("Not there");
			return { by: Math.round(own.x - text.x), left: Math.round(text.x) };
		};
		const before = await at();
		await page.locator('[data-item="agentChat"]:visible').click();
		await expect(page.locator(".fo-side")).toBeVisible();
		await expect.poll(async () => (await at()).left).toBeLessThan(before.left);
		await expect.poll(async () => (await at()).by).toBe(before.by);
	});

	test("goes on from what it did; the old one is not to be accepted", async ({
		page,
	}) => {
		await start(page);
		await mark(page, 1);
		await page.keyboard.type("改短一点");
		await page.keyboard.press("ControlOrMeta+Enter");
		await expect(open(page)).toContainText("1 段等你看", DONE);
		await page.keyboard.type("再短一点");
		await page.keyboard.press("Enter");
		await expect(busy(page)).toHaveCount(1);
		await expect(open(page).getByRole("button", { name: "接受" })).toHaveCount(
			0,
		);
		const accept = page.locator(".fo-review-bar .fo-review-accept");
		await expect(accept).toHaveAttribute("aria-disabled", "true");
		await accept.click({ force: true });
		await expect(page.locator(".fo-review-row")).toHaveCount(1);
		await expect(open(page).getByRole("button", { name: "接受" })).toHaveCount(
			1,
			DONE,
		);
		await expect(page.locator(".fo-review-row")).toHaveCount(1);
		await expect(page.locator(".fo-review-row")).toContainText("（改过）（改过）");
	});

	test("other ways to say it stand in the text, and can be taken back", async ({
		page,
	}) => {
		await start(page);
		const before = await words(page);
		await mark(page, 1);
		await page.keyboard.type("其他的方案");
		await page.keyboard.press("ControlOrMeta+Enter");
		await expect(open(page)).toContainText("写了三个版本", DONE);
		// Not a second mark over the first, of which one sees nothing.
		await expect(page.locator(".fo-annotations > button")).toHaveCount(1);
		await expect(page.locator(".fo-review-row")).not.toHaveCount(0);
		await expect(page.getByText("客气一点").first()).toBeVisible();

		await field(page).click();
		await page.keyboard.type("都收回吧");
		await page.keyboard.press("Enter");
		await expect(open(page)).toContainText("和原来一样", DONE);
		await expect(open(page)).toContainText("它自己收回了");
		await expect(page.locator(".fo-review-row")).toHaveCount(0);
		await expect(number(page, 1)).toHaveCount(1);
		expect(await words(page)).toBe(before);
	});

	test("an answer to a mark is on its card, and is news there", async ({
		page,
	}) => {
		await start(page);
		await mark(page, 1);
		await page.keyboard.type("这句留着吗？");
		await page.keyboard.press("Enter");
		await page.keyboard.press("ControlOrMeta+J");
		await page.locator(".ya-chat textarea, .fo-side textarea").first().click();
		await page.keyboard.press("Enter");
		const small = cards(page).first();
		await expect(small).toContainText("？回答了", DONE);
		await number(page, 1).click();
		await expect(open(page)).toContainText("前后的关系");
		await expect(field(page)).toBeVisible();
	});

	test("marks that are taken away come back all at once", async ({ page }) => {
		await start(page);
		for (const at of [1, 2]) {
			await mark(page, at);
			await page.keyboard.type("看看");
			await page.keyboard.press("Enter");
		}
		await page.keyboard.press("ControlOrMeta+J");
		await page.locator(".ya-chat textarea, .fo-side textarea").first().click();
		await page.keyboard.type("把标记都去掉");
		await page.keyboard.press("Enter");
		const notice = page.locator(".ya-notice");
		await expect(notice).toContainText("AI 去掉了标记 1，2", DONE);
		await expect(page.locator(".fo-annotations > button")).toHaveCount(0);
		await notice.getByRole("button", { name: "撤回" }).click();
		await expect(page.locator(".fo-annotations > button")).toHaveCount(2);
	});

	test("several at once, and one goes on writing elsewhere", async ({
		page,
	}) => {
		await start(page);
		await mark(page, 1);
		await page.keyboard.press("ControlOrMeta+Enter");
		await expect(busy(page)).toHaveCount(1);
		await mark(page, 2);
		await page.keyboard.press("ControlOrMeta+Enter");
		await expect(busy(page)).toHaveCount(2);
		await mark(page, 2, 14, 20);
		await page.keyboard.press("ControlOrMeta+Enter");
		await expect(open(page)).toContainText("等 2 改完");
		await expect(cards(page)).toHaveCount(3);

		// Letter by letter, while they all stream.
		const list = block(page, 4).locator("[data-rich]").last();
		// Not with End: on a Mac that scrolls the page.
		await list.click();
		const top = await page.evaluate(
			() => document.querySelector("[data-scroller]")?.scrollTop,
		);
		const text = "一边改一边写字不会断也不会跳到别处去";
		await page.keyboard.type(text, { delay: 60 });
		await expect(list).toContainText(text);
		await expect(list).toBeFocused();
		expect(
			await page.evaluate(
				() => document.querySelector("[data-scroller]")?.scrollTop,
			),
		).toBe(top);

		await expect(busy(page)).toHaveCount(0, DONE);
		await expect(page.locator(".fo-review-row")).toHaveCount(2);
		await expect(cards(page).nth(0)).toContainText("等你看");
		// Two marks at one paragraph: one change, and accepted once.
		// The one that was open is so still, and has the buttons.
		await expect(number(page, 3)).toHaveAttribute("aria-pressed", "true");
		await open(page).getByRole("button", { name: "接受" }).click();
		await expect(number(page, 2)).toHaveCount(0);
		await expect(number(page, 3)).toHaveCount(0);
		await expect(number(page, 1)).toHaveCount(1);
	});

	test("an answer that was not seen says so, and changes nothing", async ({
		page,
	}) => {
		await start(page);
		const before = await words(page);
		await mark(page, 1);
		await page.keyboard.type("这句是什么意思？");
		await page.keyboard.press("ControlOrMeta+Enter");
		await expect(busy(page)).toHaveCount(1);
		await page.keyboard.press("Escape");
		await expect(cards(page)).toContainText("回答了", DONE);
		await expect(number(page, 1)).toHaveAttribute("data-news", "");
		expect(await words(page)).toBe(before);
		await number(page, 1).click();
		await expect(open(page)).toContainText("不改也读得通");
		await expect(number(page, 1)).not.toHaveAttribute("data-news", "");
		await page.keyboard.press("Escape");
		await expect(cards(page)).not.toContainText("回答了");
	});

	test("asks before it changes more than was marked", async ({ page }) => {
		await start(page);
		await mark(page, 1);
		await page.keyboard.type("改短，别处也要");
		await page.keyboard.press("ControlOrMeta+Enter");
		await open(page).getByRole("button", { name: "一起改" }).click(DONE);
		await expect(busy(page)).toHaveCount(1);
		await expect(open(page)).toContainText("1 段等你看", DONE);
	});

	test('"/" offers what one can do at a place', async ({ page }) => {
		await start(page);
		await mark(page, 1);
		await page.keyboard.type("/");
		const list = open(page).getByRole("listbox");
		await expect(list).toContainText("几个版本");
		const box = await field(page).boundingBox();
		await page.keyboard.type("版本");
		await page.keyboard.press("Enter");
		await expect(field(page)).toHaveValue("/几个版本 ");
		await expect(list).toBeHidden();
		expect((await field(page).boundingBox())?.y).toBe(box?.y);
		await page.keyboard.press("ControlOrMeta+Enter");
		await expect(
			open(page).locator(".fo-review-choice:visible"),
		).toHaveCount(3, DONE);
		await open(page).getByRole("button", { name: "接受" }).click();
		await expect(number(page, 1)).toHaveCount(0);
	});

	test("the conversation has a line for each, which leads there", async ({
		page,
	}) => {
		await start(page);
		await mark(page, 1);
		await page.keyboard.type("改短一点");
		await page.keyboard.press("ControlOrMeta+Enter");
		await page.keyboard.press("Escape");
		await page.locator('[data-item="agentChat"]').click();
		const line = page.locator(".fo-side .ya-card-line");
		await expect(line).toContainText("等你看", DONE);
		await line.click();
		await expect(open(page)).toContainText("去掉了重复的");
	});

	test("marked one after the other, they are worked through at once", async ({
		page,
	}) => {
		await start(page);
		await page.locator('[data-item="agentMark"]').click();
		await block(page, 1).click({ position: { x: 60, y: 20 } });
		await block(page, 2).click({ position: { x: 60, y: 20 } });
		await page.getByRole("button", { name: "处理 2 处" }).click();
		await expect(page.locator(".fo-side")).toContainText("处理 2 处标记");
		await expect(busy(page)).not.toHaveCount(0);
		await expect(busy(page)).toHaveCount(0, DONE);
	});
});

test.describe("on a phone", () => {
	const { defaultBrowserType: _, ...iphone } = devices["iPhone 13"];
	test.use(iphone);
	test("one card at the bottom, and how far the others are above it", async ({
		page,
	}) => {
		await start(page);
		await mark(page, 1);
		await page.getByRole("button", { name: "现在改" }).tap();
		await expect(field(page)).not.toBeFocused();
		await expect(open(page)).toContainText("正在想");
		await page.locator(".ya-collapse").tap();
		const others = page.locator(".fo-annotation-strip > button");
		await expect(others).toHaveCount(1);
		await others.tap();
		await expect(open(page)).toContainText("1 段等你看", DONE);
		await expect(others).toHaveCount(0);
		// The field is all there, above the buttons to decide.
		const inside = await open(page).boundingBox();
		const box = await open(page).locator(".ya-ask-box").boundingBox();
		const bar = await page.locator(".fo-review-bar").boundingBox();
		if (!inside || !box || !bar) throw new Error("Not there");
		expect(box.y + box.height).toBeLessThanOrEqual(inside.y + inside.height);
		expect(inside.y + inside.height).toBeLessThanOrEqual(bar.y);
		await page.locator(".fo-review-bar .fo-review-accept").tap();
		await expect(open(page)).toHaveCount(0);
	});

	test("the card grows, and what it is about stays in sight", async ({
		page,
	}) => {
		await start(page);
		await mark(page, 2);
		await page.keyboard.type("给几个版本");
		await page.getByRole("button", { name: "现在改" }).tap();
		const choices = open(page).locator(".fo-review-choice");
		await expect(choices).toHaveCount(3, DONE);
		// The reason they have in common is said once.
		await expect(open(page).getByText("换几种说法")).toHaveCount(1);
		const row = page.locator(".fo-review-row").first();
		await expect(row).toBeVisible();
		await expect
			.poll(async () => {
				const text = await row.boundingBox();
				const card = await open(page).boundingBox();
				return text && card ? Math.round(text.y + text.height - card.y) : 999;
			})
			.toBeLessThanOrEqual(0);
	});
});
