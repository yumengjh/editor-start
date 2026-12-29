import { devices, expect, type Page, test } from "@playwright/test";

// The whole way: the field, the loop, the tools and the review, with a model
// that is played on the page (src/components/trial/pretend.ts).

const side = (page: Page) => page.locator(".fo-side");
const field = (page: Page) => side(page).locator("textarea").first();
const block = (page: Page, at: number) =>
	page.locator(".fo-blocks > .fo-blk").nth(at);
const card = (page: Page) => side(page).locator(".ya-changed:visible").last();

async function open(page: Page) {
	await page.goto("/trial#mark");
	await block(page, 0).waitFor();
	// Outside the editor on a phone, in its corner elsewhere.
	await page
		.locator('[data-item="agentChat"]:visible')
		.click();
	await field(page).waitFor();
}
async function say(page: Page, words: string) {
	await field(page).fill(words);
	await side(page).getByRole("button", { name: "发送" }).click();
}

test.describe("a conversation", () => {
	test.use({ viewport: { width: 1440, height: 860 } });
	test("proposes in the document, and knows what was decided", async ({
		page,
	}) => {
		await open(page);
		await say(page, "改短一点");
		await expect(card(page)).toContainText("3 段等你看", { timeout: 20_000 });
		// The page has gone along with them, to the last one.
		await expect(page.locator(".fo-review-count")).toHaveText("3 / 3");
		await page.locator(".fo-review-bar .fo-review-prev").click();
		await page.locator(".fo-review-bar .fo-review-prev").click();
		await expect(page.locator(".fo-review-count")).toHaveText("1 / 3");
		await page.locator(".fo-review-bar .fo-review-accept").click();
		await expect(card(page)).toContainText("2 段等你看");
		await expect(block(page, 1)).not.toContainText("不要太亮");
		await page.locator(".fo-review-bar .fo-review-reject").click();
		await expect(card(page)).toContainText("1 段等你看");
		await page.locator(".fo-review-back").click();
		await expect(card(page)).toContainText("2 段等你看");
	});

	test("gives way to the list of all marks, and comes back", async ({ page }) => {
		await open(page);
		await page.locator('[data-item="agentMark"]:visible').first().click();
		await block(page, 1).locator("[data-rich]").click();
		await page.locator(".ya-bar").getByRole("button", { name: "完成" }).click();
		await side(page).getByRole("button", { name: "全部标记" }).click();
		await expect(side(page).getByRole("listitem")).toHaveCount(1);
		await side(page).getByRole("button", { name: "返回" }).click();
		await expect(field(page)).toBeVisible();
	});

	test("does not cover the tools, nor what the page has at the top", async ({
		page,
	}) => {
		await open(page);
		await say(page, "改短一点");
		await expect(card(page)).toContainText("3 段等你看", { timeout: 20_000 });
		const box = async (selector: string) => {
			const found = await page.locator(selector).first().boundingBox();
			if (!found) throw new Error(`No ${selector}`);
			return found;
		};
		const bar = await box(".fo-review-controls");
		const more = await box('[data-part="more"]');
		const panel = await box(".fo-side");
		const corner = await box(".fo-corner");
		// The tools are between the page's own buttons, in the middle of the row.
		const tools = await box(".fo-format-toolbar");
		const back = await box('[data-part="back"]');
		const middle = (one: typeof tools) => one.y + one.height / 2;
		expect(middle(tools)).toBeCloseTo(middle(back), 0);
		expect(middle(tools)).toBeCloseTo(middle(corner), 0);
		expect(back.x + back.width).toBeLessThanOrEqual(tools.x);
		expect(tools.x + tools.width).toBeLessThanOrEqual(corner.x);
		expect(860 - bar.y - bar.height).toBeLessThan(30);
		expect(more.x + more.width).toBeLessThanOrEqual(panel.x);
		expect(corner.x + corner.width).toBeLessThanOrEqual(more.x);
		// Where the tools are at the bottom, it is above them.
		await page.locator(".folio").evaluate((el) => el.setAttribute("data-toolbar", "bottom"));
		const above = await box(".fo-review-controls");
		expect(above.y + above.height).toBeLessThanOrEqual((await box(".fo-format-toolbar")).y);
		await page.locator('[data-part="more"]').click();
		await expect(page.locator(".ui-menu")).toBeVisible();
	});

	test("many steps are one line when they are behind it, and open again", async ({
		page,
	}) => {
		await open(page);
		await say(page, "改短一点");
		const line = side(page).locator(".ya-work-line");
		const step = side(page).getByText("改好 1 处").first();
		// Each of them is there while it is at work.
		await expect(step).toBeVisible({ timeout: 20_000 });
		await expect(line).toHaveCount(0);
		await expect(line).toHaveText(/^读了 1 次 · 改了 3 次 · 想了 \d+ 秒$/, {
			timeout: 20_000,
		});
		await expect(step).toBeHidden();
		await line.click();
		await expect(line).toHaveAttribute("aria-expanded", "true");
		await expect(step).toBeVisible();
		await line.click();
		await expect(step).toBeHidden();
	});

	test("earlier conversations are found, removed and brought back", async ({
		page,
	}) => {
		await open(page);
		const again = side(page).getByRole("button", { name: "新对话", exact: true });
		const names = Array.from({ length: 7 }, (_, i) =>
			i === 2 ? "菜单呢" : `第 ${i + 1} 个问题`,
		);
		for (const name of names) {
			await say(page, name);
			await expect(side(page).locator(".ya-after").last()).toBeVisible({
				timeout: 20_000,
			});
			await again.click();
		}
		await side(page).getByRole("button", { name: "历史", exact: true }).click();
		const rows = side(page).locator(".ya-past");
		await expect(rows).toHaveCount(7);
		await expect(rows.first()).toContainText("第 7 个问题");

		const find = side(page).getByRole("searchbox", { name: "找说过的话" });
		await find.fill("菜单呢");
		await expect(rows).toHaveCount(1);
		// Also by what was answered, and then it is shown where.
		await find.fill("自己的密钥");
		await expect(rows).toHaveCount(7);
		await expect(rows.first().locator(".ya-found")).toContainText("自己的密钥");
		await find.fill("没有人说过");
		await expect(side(page)).toContainText("没有找到。");
		await find.fill("");

		await rows.nth(1).hover();
		await rows.nth(1).getByRole("button", { name: "删掉“第 6 个问题”" }).click();
		await expect(rows).toHaveCount(7);
		await expect(rows.nth(1)).toContainText("删掉了");
		await rows.nth(1).getByRole("button", { name: "撤回" }).click();
		await expect(rows.nth(1)).toContainText("第 6 个问题");

		await rows.nth(1).hover();
		await rows.nth(1).getByRole("button", { name: /^删掉/ }).click();
		// Gone for good once one leaves.
		await side(page).getByRole("button", { name: "返回" }).click();
		await side(page).getByRole("button", { name: "历史", exact: true }).click();
		await expect(rows).toHaveCount(6);
		await rows.first().locator(".ya-row").click();
		await expect(side(page)).toContainText("第 7 个问题");
	});

	test("another answer is another version, and what was said can be said otherwise", async ({
		page,
	}) => {
		await open(page);
		await say(page, "菜单怎么写");
		const answers = side(page).locator(".ya-after:visible");
		const bubbles = side(page).locator(".ya-bubble:visible");
		const no = side(page).locator(".ya-version-no:visible");
		await expect(answers).toHaveCount(1, { timeout: 20_000 });
		await expect(no).toHaveCount(0);
		await side(page).getByRole("button", { name: "换一个回答" }).click();
		await expect(no).toHaveText("2 / 2");
		await expect(answers).toHaveCount(1, { timeout: 20_000 });
		await side(page).getByRole("button", { name: "上一个版本" }).click();
		await expect(no).toHaveText("1 / 2");

		await field(page).fill("还没说完");
		await bubbles.first().hover();
		await side(page).getByRole("button", { name: "改这句话" }).click();
		await expect(field(page)).toHaveValue("菜单怎么写");
		await expect(field(page)).toBeFocused();
		await page.keyboard.press("Escape");
		// What was written there before is not lost.
		await expect(field(page)).toHaveValue("还没说完");
		await bubbles.first().hover();
		await side(page).getByRole("button", { name: "改这句话" }).click();
		await field(page).fill("菜单怎么写得清楚");
		await page.keyboard.press("Enter");
		await expect(bubbles).toHaveText(["菜单怎么写得清楚"]);
		await expect(no).toHaveText("3 / 3");
		await expect(field(page)).toHaveValue("还没说完");
		await expect(answers).toHaveCount(1, { timeout: 20_000 });

		await side(page).getByRole("button", { name: /^从这里分出/ }).click();
		await expect(bubbles).toHaveText(["菜单怎么写得清楚"]);
		await expect(no).toHaveCount(0);
		await side(page).getByRole("button", { name: "历史", exact: true }).click();
		await expect(side(page).locator(".ya-past")).toHaveCount(2);
	});

	test("until it is done: a plan, a check, and it goes on with what is missing", async ({
		page,
	}) => {
		test.setTimeout(90_000);
		await open(page);
		await side(page).getByRole("button", { name: "做到底" }).click();
		await expect(field(page)).toBeFocused();
		await say(page, "改短一点，日期不能动");
		const live = side(page).locator(".ya-live");
		const plan = side(page).locator(".ya-plan");
		await expect(live).toBeVisible();
		await expect(live.getByRole("button", { name: "停下" })).toBeVisible();
		await expect(plan).toContainText("日期、地点和数字一个都不变");
		await expect(live).toContainText("/4 · 第");
		await expect(side(page)).toContainText("对照要求检查过，还有 1 处没做到", {
			timeout: 40_000,
		});
		await expect(side(page)).toContainText("对照要求检查过，都对得上", {
			timeout: 40_000,
		});
		await expect(live).toBeHidden();
		await expect(card(page)).toContainText("3 段等你看");
		await expect(plan.locator(".ya-plan-count")).toHaveText("4/4");
		// It is wanted for each thing by itself.
		await expect(
			side(page).getByRole("button", { name: "做到底" }),
		).toHaveAttribute("aria-pressed", "false");
	});

	test("stays at the newest when something above folds up meanwhile", async ({
		page,
	}) => {
		await open(page);
		let said = 0;
		for (const words of ["菜单怎么写", "再说一遍", "还有呢"]) {
			await say(page, words);
			await expect(side(page).locator(".ya-model:visible")).toHaveCount(++said, {
				timeout: 20_000,
			});
		}
		const latest = side(page).locator(".ya-latest:visible");
		await expect(latest).toHaveCount(0);
		const inside = side(page).locator("[class$='-inside']:has(.ya-run)").first();
		const gap = () =>
			inside.evaluate((element) => {
				const { scrollHeight, clientHeight, scrollTop } =
					element.parentElement as HTMLElement;
				return Math.round(scrollHeight - clientHeight - scrollTop);
			});
		await inside.evaluate(async (element) => {
			const above = document.createElement("div");
			above.style.height = "300px";
			element.prepend(above);
			const next = () => new Promise(requestAnimationFrame);
			await next();
			await next();
			for (let height = 300; height >= 0; height -= 50) {
				above.style.height = `${height}px`;
				const more = document.createElement("div");
				more.style.height = "30px";
				element.append(more);
				await next();
			}
		});
		await expect(latest).toHaveCount(0);
		expect(await gap()).toBeLessThan(7);
		// Going up by hand still leaves it.
		await inside.hover();
		await page.mouse.wheel(0, -200);
		await expect(latest).toHaveCount(1);
	});

	test("what it took is told, for the answer and for the conversation", async ({
		page,
	}) => {
		await open(page);
		await say(page, "菜单怎么写");
		const took = side(page).locator(".ya-model:visible");
		await expect(took).toContainText("¥", { timeout: 20_000 });
		await took.click();
		await expect(side(page).locator(".ya-use:visible")).toContainText("第一个字");
		await took.click();
		await expect(side(page).locator(".ya-use:visible")).toHaveCount(0);
		await side(page).locator(".ya-model-button").click();
		await page.getByRole("menuitem", { name: /这段对话/ }).click();
		await expect(side(page).locator(".ya-use-runs li")).toHaveCount(1);
		await side(page).getByRole("radio", { name: "30 天" }).click();
		await expect(side(page).locator(".ya-usage")).toContainText("用在哪里");
		await side(page).getByRole("button", { name: "返回" }).click();
		await expect(field(page)).toBeVisible();
	});

	for (const follows of [true, false])
		test(`the page ${follows ? "goes along with" : "stays where it is during"} the changes`, async ({
			page,
		}) => {
			await page.setViewportSize({ width: 1280, height: 560 });
			await open(page);
			if (!follows) {
				await side(page).getByRole("button", { name: "设置" }).click();
				await side(page).getByRole("switch", { name: /跟着改动走/ }).uncheck();
				await side(page).getByRole("button", { name: "返回" }).click();
			}
			const last = page.locator(".fo-blk", { hasText: "桌椅超了预算" });
			await expect(last).not.toBeInViewport();
			await say(page, "改短一点");
			await expect(card(page)).toContainText("3 段等你看", { timeout: 20_000 });
			if (follows) await expect(last).toBeInViewport({ timeout: 15_000 });
			else {
				await page.waitForTimeout(3000);
				await expect(last).not.toBeInViewport();
			}
		});

	test("a step shows the call as it was made", async ({ page }) => {
		await open(page);
		await say(page, "改短一点");
		await expect(card(page)).toContainText("3 段等你看", { timeout: 20_000 });
		await side(page).locator(".ya-work-line").click();
		await side(page).getByText("改好 1 处").first().click();
		await side(page).getByRole("button", { name: "看原始调用" }).first().click();
		await expect(side(page).locator(".ya-call:visible")).toHaveText("edit_note");
		await expect(side(page).locator(".ya-given:visible").first()).toContainText(
			'"edits"',
		);
	});

	test("stopped, it can be taken up again", async ({ page }) => {
		await open(page);
		await say(page, "改短一点");
		await side(page).locator(".ya-send").click();
		await expect(side(page)).toContainText("停下了");
		await expect(
			side(page).getByRole("button", { name: "发送" }),
		).toBeVisible();
	});

	test("asks, and takes the answer", async ({ page }) => {
		await open(page);
		await say(page, "先问我");
		await side(page).getByRole("button", { name: "随意一点" }).click();
		await expect(side(page)).toContainText("好，按这个来", { timeout: 10_000 });
	});

	test("marks go along, and what is done for them says so", async ({
		page,
	}) => {
		await open(page);
		await block(page, 2).locator("[data-rich]").click({ clickCount: 3 });
		await page.keyboard.press("ControlOrMeta+Shift+m");
		await page.keyboard.type("短一点");
		await page.keyboard.press("Enter");
		await expect(side(page).locator(".ya-chip")).toHaveCount(1);
		// Nothing written, and a mark there: the button says what it does.
		await side(page).getByRole("button", { name: "处理 1 处" }).click();
		await expect(card(page)).toContainText("1 段等你看", { timeout: 15_000 });
		// The caret was in that paragraph: it shows the change all the same.
		await expect(page.locator(".fo-review-row")).toContainText("大家请");
		// Waiting for an answer, it is not offered to be done once more.
		await expect(side(page).locator(".ya-chip")).toHaveCount(0);
		await page.locator(".fo-review-bar .fo-review-accept").click();
		await expect(page.locator(".fo-annotations > button")).toHaveCount(0);
		await page.locator(".fo-review-back").click();
		await expect(card(page)).toContainText("1 段等你看");
		await page.locator(".fo-review-bar .fo-review-reject").click();
		await expect(side(page).locator(".ya-chip")).toHaveCount(1);
	});

	test("several versions of a paragraph to choose from", async ({ page }) => {
		await open(page);
		await say(page, "给几个版本");
		const choices = page.locator(".fo-review-choice:visible");
		await expect(choices).toHaveCount(3, { timeout: 15_000 });
		await choices.nth(1).click();
		await page.locator(".fo-review-bar .fo-review-accept").click();
		await expect(block(page, 1)).toContainText("麻烦大家留意");
		await expect(card(page)).toContainText("接受了");
	});

	test("a key stays on the device, and is in nothing that is shown", async ({
		page,
	}) => {
		await page.route("https://api.example.com/**", (route) =>
			route.request().url().endsWith("/models")
				? route.fulfill({ json: { data: [{ id: "m-1" }] } })
				: route.fulfill({ status: 401, json: { error: { message: "no" } } }),
		);
		await open(page);
		await side(page).locator(".ya-model-button").click();
		await side(page).getByText("加一个连接").first().click();
		await side(page).locator(".ya-input").first().fill("sk-secret-1234567890");
		await expect(side(page).locator(".ya-input").first()).toHaveAttribute(
			"type",
			"password",
		);
		expect(await side(page).innerText()).not.toContain("sk-secret");
	});
});

test.describe("on a phone", () => {
	const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];
	test.use(phone);
	test("begins at the top, and makes way to show a change", async ({
		page,
	}) => {
		await open(page);
		await expect(side(page)).toHaveAttribute("data-look", "sheet");
		expect(
			await side(page)
				.locator(".ya-talk")
				.evaluate((box) => box.scrollTop),
		).toBe(0);
		await say(page, "改短一点");
		await expect(card(page)).toContainText("3 段等你看", { timeout: 20_000 });
		await expect(page.locator(".fo-review-bar")).toBeHidden();
		await card(page).click();
		await expect(side(page)).toHaveCount(0);
		await expect(page.locator(".fo-review-bar")).toBeVisible();
	});
});
