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
	{ on = true, says = NEXT }: { on?: boolean; says?: string } = {},
) {
	const bodies: Body[] = [];
	await page.route(
		({ protocol, hostname }) =>
			/^https?:$/.test(protocol) && hostname !== "127.0.0.1",
		(route) => route.abort(),
	);
	await page.route(`${MODEL}/**`, (route) => {
		bodies.push(route.request().postDataJSON() as Body);
		const piece = (delta: unknown, finish: string | null) =>
			`data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 1, model: "m-1", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
		return route.fulfill({
			contentType: "text/event-stream",
			body: `${piece({ role: "assistant", content: says }, null)}${piece({}, "stop")}data: [DONE]\n\n`,
		});
	});
	await page.addInitScript(
		(all) => {
			for (const [key, value] of Object.entries(all))
				if (localStorage.getItem(key) === null)
					localStorage.setItem(key, JSON.stringify(value));
		},
		{
			"trial-connections": [OWN],
			"yueditor.agent.use": { id: OWN.id, thinking: "off" },
			...(on && { "yueditor.agent.predict": { on: true, pause: 400 } }),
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
		const toggle = side.getByRole("switch", { name: /^打开自动预测/ });
		await expect(toggle).not.toBeChecked();
		await expect(side.getByText("会发给下面选的模型")).toBeVisible();
		await expect(side.getByRole("combobox")).toHaveCount(0);
		await toggle.check();
		await expect(side.getByRole("combobox")).toHaveCount(3);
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
	test.use(pixel);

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
});
