import { devices, expect, type Page, test } from "@playwright/test";

// Words offered behind the caret while one writes. The service is played here
// and says the same sentence each time. Nothing leaves this computer.

const MODEL = "https://model.example.com/v1";
const OWN = {
	id: "own",
	service: "custom",
	name: "model.example.com",
	format: "openai",
	url: MODEL,
	key: "sk-own",
	model: "m-1",
};
const NEXT = "一起去公园走走吧。";
const WROTE = "今天的天气真的很好，我们";

interface Body {
	messages: { role: string; content: unknown }[];
	tools?: unknown[];
}
async function begin(
	page: Page,
	{
		on = true,
		says = NEXT,
		has = {},
		models = [OWN],
		gate,
	}: {
		on?: boolean;
		says?: string | string[];
		/** More that was chosen in the settings. */
		has?: Record<string, unknown>;
		models?: unknown[];
		/** Each answer waits for it. */
		gate?: () => Promise<void>;
	} = {},
) {
	const bodies: Body[] = [];
	await page.route(
		({ protocol, hostname }) =>
			/^https?:$/.test(protocol) && hostname !== "127.0.0.1",
		(route) => route.abort(),
	);
	await page.route(`${MODEL}/**`, async (route) => {
		const text = Array.isArray(says)
			? says[bodies.length % says.length]
			: says;
		bodies.push(route.request().postDataJSON() as Body);
		const piece = (delta: unknown, finish: string | null) =>
			`data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 1, model: "m-1", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
		try {
			await gate?.();
		} catch {
			return route.fulfill({ status: 400, json: { error: "no" } });
		}
		return route.fulfill({
			contentType: "text/event-stream",
			body: `${piece({ role: "assistant", content: text }, null)}${piece({}, "stop")}data: [DONE]\n\n`,
		});
	});
	await page.addInitScript(
		(all) => {
			for (const [key, value] of Object.entries(all))
				if (localStorage.getItem(key) === null)
					localStorage.setItem(key, JSON.stringify(value));
		},
		{
			"trial-connections": models,
			"yueditor.agent.use": { id: OWN.id, thinking: "off" },
			...(on && { "yueditor.agent.predict": { on: true, pause: 400, ...has } }),
		},
	);
	await page.goto("/trial#mark");
	await page.locator(".fo-blocks > .fo-blk").first().waitFor();
	// What asks is fetched after a while, not to be in the way of the page.
	if (on) await page.waitForTimeout(2500);
	return bodies;
}

const paragraph = (page: Page) =>
	page.locator(".fo-tb-paragraph .fo-rich").first();
const ghost = (page: Page) => page.locator("[data-suggestion]");
/** The first paragraph says this, and the caret is behind it. */
async function write(page: Page, text = WROTE) {
	await paragraph(page).click();
	await page.keyboard.press("ControlOrMeta+a");
	await page.keyboard.type(text);
}
const offers = (page: Page, text: string) =>
	expect(ghost(page)).toHaveAttribute("data-suggestion", text, {
		timeout: 8000,
	});

test.describe("on a computer", () => {
	test.use({ viewport: { width: 1280, height: 860 } });

	test("Tab takes it, as one step to undo", async ({ page }) => {
		const bodies = await begin(page);
		await write(page);
		await offers(page, NEXT);
		// It is seen, and is not in the document.
		await expect(paragraph(page)).toHaveText(WROTE);
		await page.keyboard.press("Tab");
		await expect(paragraph(page)).toHaveText(WROTE + NEXT);
		await expect(ghost(page)).toHaveCount(0);
		await page.keyboard.press("ControlOrMeta+z");
		await expect(paragraph(page)).toHaveText(WROTE);
		expect(bodies).toHaveLength(1);
		expect(JSON.stringify(bodies[0])).toContain(WROTE);
		expect(bodies[0].tools ?? []).toHaveLength(0);
	});

	test("one word at a time", async ({ page }) => {
		await begin(page, { says: "go for a walk." });
		await write(page, "The weather is fine, so we");
		await offers(page, " go for a walk.");
		await page.keyboard.press("ControlOrMeta+ArrowRight");
		await expect(paragraph(page)).toHaveText("The weather is fine, so we go");
		await offers(page, " for a walk.");
	});

	test("stays while one writes the same, and goes with anything else", async ({
		page,
	}) => {
		const bodies = await begin(page);
		await write(page);
		await offers(page, NEXT);
		await page.keyboard.type("一起");
		await offers(page, NEXT.slice(2));
		expect(bodies).toHaveLength(1);
		await page.keyboard.type("回");
		await expect(ghost(page)).toHaveCount(0);
		await expect(paragraph(page)).toHaveText(`${WROTE}一起回`);
	});

	test("Escape and a click elsewhere leave it, and it is not asked again", async ({
		page,
	}) => {
		const bodies = await begin(page);
		await write(page);
		await offers(page, NEXT);
		await page.keyboard.press("Escape");
		await expect(ghost(page)).toHaveCount(0);
		// The caret is still there: the block was not selected instead.
		await page.keyboard.type("在");
		await expect(paragraph(page)).toHaveText(`${WROTE}在`);
		await offers(page, NEXT);
		await page.keyboard.press("Backspace");
		await expect(ghost(page)).toHaveCount(0);
		await page.waitForTimeout(900);
		await expect(ghost(page)).toHaveCount(0);
		expect(bodies).toHaveLength(2);
	});

	test("not in the middle of a text, and goes as the caret moves", async ({
		page,
	}) => {
		const bodies = await begin(page);
		await write(page);
		await offers(page, NEXT);
		await page.keyboard.press("ArrowLeft");
		await expect(ghost(page)).toHaveCount(0);
		await page.keyboard.type("都");
		await page.waitForTimeout(900);
		expect(bodies).toHaveLength(1);
	});

	test("the button asks at once, also where it is off, and again for others", async ({
		page,
	}) => {
		let go = () => {};
		const bodies = await begin(page, {
			on: false,
			says: [NEXT, "在家看书也不错。"],
			gate: () => new Promise((done) => (go = done)),
		});
		await write(page, "今天");
		const button = page.locator('[data-item="agentPredict"]:visible');
		await page.keyboard.press("ArrowLeft");
		await button.click();
		// Something happens, and the caret is where the words will be.
		await expect(paragraph(page)).toHaveAttribute("data-suggesting", "");
		await expect(paragraph(page)).toBeFocused();
		await expect.poll(() => bodies.length).toBe(1);
		go();
		await offers(page, NEXT);
		await expect(page.locator("[data-suggesting]")).toHaveCount(0);
		await button.click();
		await expect.poll(() => bodies.length).toBe(2);
		expect(JSON.stringify(bodies[1])).toContain(NEXT);
		go();
		await offers(page, "在家看书也不错。");
		await page.keyboard.press("Tab");
		await expect(paragraph(page)).toHaveText("今天在家看书也不错。");
		// By itself nothing comes.
		await page.waitForTimeout(900);
		expect(bodies).toHaveLength(2);
	});

	test("the button says what is wrong, and tries again", async ({ page }) => {
		let works = false;
		await begin(page, {
			on: false,
			gate: async () => {
				if (!works) throw new Error("no answer");
			},
		});
		await page.locator("table .fo-rich, td [contenteditable]").first().click();
		await page.keyboard.press("ControlOrMeta+Shift+Enter");
		await expect(
			page.getByText("先把光标放到要接着写的那一段里"),
		).toBeVisible();
		await write(page);
		await page.keyboard.press("ControlOrMeta+Shift+Enter");
		await expect(page.getByText(/^模型没有答上来/)).toBeVisible();
		await expect(paragraph(page)).toHaveText(WROTE);
		works = true;
		await page.getByRole("button", { name: "再试一次" }).last().click();
		await offers(page, NEXT);
	});

	test("→ takes it and the next follows, where one chose that", async ({
		page,
	}) => {
		await begin(page, {
			says: ["一起去走走。", "然后回家。"],
			has: { arrow: true, goesOn: true, pause: 3000 },
		});
		await write(page);
		await offers(page, "一起去走走。");
		await page.keyboard.press("ArrowRight");
		await expect(paragraph(page)).toHaveText(`${WROTE}一起去走走。`);
		// Sooner than the pause of three seconds.
		await expect(ghost(page)).toHaveAttribute("data-suggestion", "然后回家。", {
			timeout: 2500,
		});
	});

	test("the settings are kept, and go back to the usual ones", async ({
		page,
	}) => {
		await begin(page);
		await page.locator('[data-item="agentChat"]:visible').click();
		const side = page.locator(".fo-side");
		await side.getByRole("button", { name: "设置", exact: true }).click();
		await side.getByRole("button", { name: /^自动预测/ }).click();
		const pause = side.getByRole("slider", { name: "停多久算停笔" });
		await expect(pause).toHaveAttribute("aria-valuetext", "0.4 秒");
		await pause.focus();
		await page.keyboard.press("ArrowRight");
		await expect(pause).toHaveAttribute("aria-valuetext", "0.5 秒");
		await side.getByRole("switch", { name: "标题里也给" }).check();
		await side.getByRole("textbox", { name: "写法上的要求" }).fill("口语一点");
		const kept = () =>
			page.evaluate(() =>
				JSON.parse(localStorage.getItem("yueditor.agent.predict") ?? "{}"),
			);
		await expect
			.poll(kept)
			.toMatchObject({
				pause: 500,
				where: ["lists", "quotes", "headings"],
				style: "口语一点",
			});
		await side.getByRole("button", { name: "恢复默认的设置" }).click();
		await side.getByRole("button", { name: "再按一次恢复" }).click();
		await expect
			.poll(kept)
			.toMatchObject({ on: true, pause: 600, where: ["lists", "quotes"], style: "" });
		await expect(pause).toHaveAttribute("aria-valuetext", "0.6 秒");
	});

	test("Tab still indents where nothing is offered", async ({ page }) => {
		await begin(page);
		// In a list, where that is what one wants of it.
		await write(page, "- 一");
		await page.keyboard.press("Enter");
		await page.keyboard.type("短");
		await page.waitForTimeout(700);
		await expect(ghost(page)).toHaveCount(0);
		const item = page.locator(".fo-tb-bulleted .fo-rich").nth(1);
		await expect(item).toHaveText("短");
		const left = async () => (await item.boundingBox())?.x ?? 0;
		const before = await left();
		await page.keyboard.press("Tab");
		await expect(item).toHaveText("短");
		await expect.poll(left).toBeGreaterThan(before);
	});

	test("waits until an input method is done", async ({ page }) => {
		const bodies = await begin(page);
		await write(page);
		const client = await page.context().newCDPSession(page);
		await client.send("Input.imeSetComposition", {
			text: "yi",
			selectionStart: 2,
			selectionEnd: 2,
		});
		await page.waitForTimeout(1000);
		expect(bodies).toHaveLength(0);
		await client.send("Input.insertText", { text: "一" });
		await expect(paragraph(page)).toHaveText(`${WROTE}一`);
		// The first letter of it is there already.
		await expect(ghost(page)).toHaveCount(1, { timeout: 8000 });
		await expect(paragraph(page)).toHaveText(`${WROTE}一`);
	});

	test("is off until one switches it on, with what it does said there", async ({
		page,
	}) => {
		const bodies = await begin(page, { on: false });
		await write(page);
		await page.waitForTimeout(1200);
		expect(bodies).toHaveLength(0);
		await page.locator('[data-item="agentChat"]:visible').click();
		const side = page.locator(".fo-side");
		await side.getByRole("button", { name: "设置", exact: true }).click();
		await side.getByRole("button", { name: /^自动预测/ }).click();
		const toggle = side.getByRole("switch", { name: /^停笔时自动给/ });
		await expect(toggle).not.toBeChecked();
		await expect(side.getByText("会发给下面选的模型")).toBeVisible();
		// When it comes by itself is of no use before.
		await expect(side.getByRole("slider")).toHaveCount(1);
		await toggle.check();
		await expect(side.getByRole("slider")).toHaveCount(3);
		await write(page);
		await offers(page, NEXT);
		await expect(side.getByText("今天问了 1 次")).toBeVisible();
		await side.getByRole("switch", { name: /^这一篇也用/ }).uncheck();
		await write(page, `${WROTE}明天`);
		await page.waitForTimeout(1200);
		expect(bodies).toHaveLength(1);
	});
});

test.describe("on a phone", () => {
	const { defaultBrowserType: _, ...pixel } = devices["Pixel 7"];
	// As narrow as most phones are.
	test.use({ ...pixel, viewport: { width: 390, height: 844 } });

	test("a tap on the light letters takes them, beside them it does not", async ({
		page,
	}) => {
		await begin(page);
		await paragraph(page).tap();
		await page.keyboard.press("ControlOrMeta+a");
		await page.keyboard.type(WROTE);
		await offers(page, NEXT);
		// Where the letters end is where the light ones begin.
		const at = await paragraph(page).evaluate((element) => {
			const range = document.createRange();
			range.selectNodeContents(element);
			const rects = range.getClientRects();
			const last = rects[rects.length - 1];
			return { x: last.right, y: last.top + last.height / 2 };
		});
		await page.touchscreen.tap(at.x - 30, at.y);
		await expect(paragraph(page)).toHaveText(WROTE);
		await write(page, `${WROTE}，`);
		await offers(page, NEXT);
		await page.touchscreen.tap(at.x + 24, at.y);
		await expect(paragraph(page)).toHaveText(`${WROTE}，${NEXT}`);
		// The caret stays, and the keyboard with it.
		await expect(paragraph(page)).toBeFocused();
	});

	test("a button above the keyboard asks at once", async ({ page }) => {
		await begin(page, { on: false });
		await paragraph(page).tap();
		await page.keyboard.press("ControlOrMeta+a");
		await page.keyboard.type("今天");
		await page.locator('[data-item="agentPredictText"]:visible').tap();
		await offers(page, NEXT);
		await expect(paragraph(page)).toBeFocused();
	});

	const bar = (page: Page) =>
		page.locator(".fo-dock-items:not([data-side])").last();
	const button = (page: Page, name: string) =>
		bar(page).getByRole("button", { name, exact: true });
	/** Asked for with the button, and there. */
	async function asked(page: Page, options: Parameters<typeof begin>[1] = {}) {
		const bodies = await begin(page, { on: false, ...options });
		await paragraph(page).tap();
		await page.keyboard.press("ControlOrMeta+a");
		await page.keyboard.type("今天");
		const ask = page.locator('[data-item="agentPredictText"]:visible');
		// It is there without sliding the toolbar.
		const { x, width } = (await ask.boundingBox()) ?? { x: 0, width: 0 };
		expect(x + width).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0);
		await ask.tap();
		return bodies;
	}

	test("what was asked for is taken word by word, on the toolbar", async ({
		page,
	}) => {
		await asked(page);
		await offers(page, NEXT);
		await expect(bar(page).locator("[data-word]")).toHaveCount(4);
		await expect(button(page, "插入")).toHaveCount(0);
		await page.waitForTimeout(450);
		const word = button(page, "只接受一个词");
		const before = await word.boundingBox();
		// What a word is in Chinese, the browser says.
		const words = await page.evaluate(
			(text) =>
				[
					...new Intl.Segmenter(undefined, { granularity: "word" }).segment(
						text,
					),
				].map(({ segment }) => segment),
			NEXT,
		);
		await word.tap();
		await expect(paragraph(page)).toHaveText(`今天${words[0]}`);
		await offers(page, words.slice(1).join(""));
		// In the same place, to be pressed again at once.
		// It springs back from the press first.
		await expect.poll(() => word.boundingBox()).toEqual(before);
		await word.tap();
		await expect(paragraph(page)).toHaveText(`今天${words[0]}${words[1]}`);
		await button(page, "全部接受").tap();
		await expect(paragraph(page)).toHaveText(`今天${NEXT}`);
		// The buttons of before, and the keyboard never went.
		await expect(bar(page).locator("[data-word]")).toHaveCount(0);
		await expect(button(page, "插入")).toBeVisible();
		await expect(paragraph(page)).toBeFocused();
	});

	test("on the toolbar one asks for another, or for none", async ({ page }) => {
		let answer = () => {};
		let waits = false;
		const bodies = await asked(page, {
			says: [NEXT, "下雨了，带把伞。"],
			gate: () =>
				waits
					? new Promise<void>((done) => {
							answer = done;
						})
					: Promise.resolve(),
		});
		await offers(page, NEXT);
		await page.waitForTimeout(450);
		waits = true;
		await button(page, "换一个说法").tap();
		// Meanwhile the buttons stay, and one can still think better of it.
		await expect(button(page, "全部接受")).toBeDisabled();
		await expect(button(page, "不要这个建议")).toBeEnabled();
		await expect.poll(() => bodies.length).toBe(2);
		answer();
		await offers(page, "下雨了，带把伞。");
		await button(page, "不要这个建议").tap();
		await expect(ghost(page)).toHaveCount(0);
		await expect(bar(page).locator("[data-word]")).toHaveCount(0);
		await expect(paragraph(page)).toHaveText("今天");
	});

	test("writing on brings the usual buttons back", async ({ page }) => {
		await asked(page);
		await offers(page, NEXT);
		await expect(bar(page).locator("[data-word]")).toHaveCount(4);
		await page.keyboard.type("，");
		await expect(bar(page).locator("[data-word]")).toHaveCount(0);
		await expect(ghost(page)).toHaveCount(0);
	});

	test("what comes by itself leaves the toolbar alone until one asks", async ({
		page,
	}) => {
		const bodies = await begin(page);
		await paragraph(page).tap();
		await page.keyboard.press("ControlOrMeta+a");
		await page.keyboard.type(WROTE);
		await offers(page, NEXT);
		await expect(bar(page).locator("[data-word]")).toHaveCount(0);
		await page.locator('[data-item="agentPredictText"]:visible').tap();
		await expect(bar(page).locator("[data-word]")).toHaveCount(4);
		// The same words: nothing more was asked for.
		await offers(page, NEXT);
		expect(bodies).toHaveLength(1);
	});

	test("two quick presses do not take what was not seen yet", async ({
		page,
	}) => {
		await begin(page);
		await paragraph(page).tap();
		await page.keyboard.press("ControlOrMeta+a");
		await page.keyboard.type(WROTE);
		await offers(page, NEXT);
		await page.locator('[data-item="agentPredictText"]:visible').tap();
		await button(page, "全部接受").evaluate((it: HTMLElement) => it.click());
		await expect(paragraph(page)).toHaveText(WROTE);
	});
});
