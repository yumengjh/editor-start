import { expect, type Page, test } from "@playwright/test";

// Tools of the assistant with the real editor around them: its versions, its
// files, its to-dos. The model that is played on the page calls any tool by
// its name (src/components/trial/pretend.ts). The start page has all of it.

const side = (page: Page) => page.locator(".fo-side");
const card = (page: Page) => side(page).locator(".ya-changed:visible").last();
const text = (page: Page) => page.locator(".fo-blocks");

test.use({ viewport: { width: 1440, height: 860 } });

test.beforeEach(async ({ page }) => {
	await page.goto("/");
	await page.locator(".fo-blocks > .fo-blk").first().waitFor();
	await page.locator('[data-item="agentChat"]:visible').click();
	await side(page).locator("textarea").first().waitFor();
});

async function say(page: Page, words: string) {
	const field = side(page).locator("textarea").first();
	await field.fill(words);
	await side(page).getByRole("button", { name: "发送" }).click();
}
/** What the tool answered, as the model saw it. */
async function use(page: Page, name: string, args: unknown = {}) {
	const answers = side(page).locator(".ya-run pre");
	const before = await answers.count();
	await say(page, `工具 ${name} ${JSON.stringify(args)}`);
	await expect(answers).toHaveCount(before + 1, { timeout: 15_000 });
	await expect(side(page).getByRole("button", { name: "停下" })).toHaveCount(0);
	return JSON.parse((await answers.last().textContent()) ?? "");
}

/** One after the other: blocks that go together are one change. */
async function acceptAll(page: Page) {
	const accept = page.locator(".fo-review-bar .fo-review-accept").first();
	const bar = page.locator(".fo-review-bar");
	await bar.waitFor();
	for (let i = 0; i < 20 && (await bar.count()); i++) {
		await accept.click();
		await page.waitForTimeout(150);
	}
	await expect(bar).toHaveCount(0);
}

test("several answers to one question", async ({ page }) => {
	await say(page, "让我选几个");
	const answers = side(page).locator(".ya-options");
	const send = answers.getByRole("button", { name: "发送" });
	await expect(send).toHaveAttribute("aria-disabled", "true");
	await answers.getByRole("button", { name: "语气" }).click();
	await answers.getByRole("button", { name: "错字" }).click();
	await expect(answers.getByRole("button", { name: "错字" })).toHaveAttribute(
		"aria-pressed",
		"true",
	);
	await send.click();
	// In the order they were offered, not that of choosing.
	await expect(side(page)).toContainText("错字 / 语气");
	await expect(side(page)).toContainText("好，就改这些", { timeout: 10_000 });
});

test("keeps a version, and brings it back for the user to accept", async ({
	page,
}) => {
	const { version } = await use(page, "save_version", {
		name: "改之前",
		note: "试一下",
	});
	const before = await text(page).innerText();
	await use(page, "replace_note", { markdown: "# 只剩一行", why: "重写" });
	await expect(card(page)).toContainText("等你看");
	await acceptAll(page);
	await expect(text(page)).toHaveText(/^\s*只剩一行\s*$/);

	const { versions } = await use(page, "list_versions");
	expect(versions).toContainEqual(
		expect.objectContaining({ id: version, name: "改之前", note: "试一下" }),
	);
	const { total } = await use(page, "compare_versions", { before: version });
	expect(total).toBeGreaterThan(3);
	const { blocks } = await use(page, "read_note", { version, limit: 500 });
	expect(blocks.length).toBeGreaterThan(0);
	await use(page, "restore_version", { version, why: "换回来" });
	await acceptAll(page);
	await expect.poll(() => text(page).innerText()).toBe(before);
});

test("adds a picture and a to-do, and sees them", async ({ page }) => {
	const svg =
		'<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40"/></svg>';
	const { changes } = await use(page, "add_file", {
		name: "方块",
		type: "image/svg+xml",
		text: svg,
		why: "配图",
	});
	await expect(text(page).locator('img[src^="data:image/svg"]')).toBeVisible();
	const { files } = await use(page, "list_files");
	const { block } = changes[0];
	expect(files).toContainEqual(expect.objectContaining({ block, alt: "方块" }));
	expect((await use(page, "get_file", { block })).content).toBe(svg);

	await use(page, "add_todos", {
		todos: [{ text: "交房租", due: "2026-12-30" }],
		why: "记下来",
	});
	const { todos } = await use(page, "list_todos", { view: "planned" });
	expect(todos).toContainEqual(
		expect.objectContaining({ text: "交房租", due: "2026-12-30" }),
	);
	// Where it comes there is a line until one goes there.
	await side(page).getByRole("button", { name: /去看/ }).last().click();
	await expect(text(page)).toContainText("交房租");
});

/** Red and green above, blue and white below. */
const quarters = (page: Page) =>
	page.evaluate(() => {
		const canvas = document.createElement("canvas");
		canvas.width = 200;
		canvas.height = 100;
		const context = canvas.getContext("2d") as CanvasRenderingContext2D;
		for (const [i, color] of ["#f00", "#0f0", "#00f", "#fff"].entries()) {
			context.fillStyle = color;
			context.fillRect((i % 2) * 100, Math.floor(i / 2) * 50, 100, 50);
		}
		return canvas.toDataURL("image/png").split(",")[1];
	});
/** What color it is at these places, in parts of its size. */
const colorsOf = (page: Page, alt: string, places: [number, number][]) =>
	page
		.locator(`.fo-blocks .fo-image-frame img[alt="${alt}"]`)
		.first()
		.evaluate((img: HTMLImageElement, places) => {
			const canvas = document.createElement("canvas");
			canvas.width = img.naturalWidth;
			canvas.height = img.naturalHeight;
			const context = canvas.getContext("2d") as CanvasRenderingContext2D;
			context.drawImage(img, 0, 0);
			const names = places.map(([x, y]) => {
				const { data } = context.getImageData(
					x * canvas.width,
					y * canvas.height,
					1,
					1,
				);
				return [0, 1, 2].map((i) => (data[i] > 127 ? "1" : "0")).join("");
			});
			return [canvas.width, canvas.height, ...names];
		}, places);

test("cuts a picture, turns and mirrors it, and it stays in its place", async ({
	page,
}) => {
	const base64 = await quarters(page);
	const file = { name: "四色", type: "image/png", base64, why: "x" };
	const { changes } = await use(page, "add_file", file);
	await acceptAll(page);
	const [{ block }] = changes;
	const made = await use(page, "crop_picture", {
		block,
		width: 50,
		turn: 90,
		flip: true,
		why: "只留左边",
	});
	expect(made.changes).toEqual([{ block, kind: "modified" }]);
	expect(made.note).toContain("cannot see");
	await acceptAll(page);
	// To the right, blue is on the left of red; in the mirror, right of it.
	await expect
		.poll(() =>
			colorsOf(page, "四色", [
				[0.2, 0.5],
				[0.8, 0.5],
			]),
		)
		.toEqual([100, 100, "100", "001"]);
	await expect(side(page)).toContainText("裁了一张图");

	const answers = side(page).locator(".ya-run pre");
	const before = await answers.count();
	await say(
		page,
		`工具 crop_picture ${JSON.stringify({ block, ratio: "1:1", why: "x" })}`,
	);
	await expect(answers).toHaveCount(before + 1);
	await expect(answers.last()).toContainText("whole picture");
	await expect(side(page)).toContainText("图没有裁成");
});

test("puts in a sticker by its name; one who sees names the others", async ({
	page,
}) => {
	const { stickers } = await use(page, "list_stickers", { query: "困" });
	expect(stickers).toEqual([{ id: "sleepy", name: "困了", pack: "示例" }]);
	await use(page, "add_sticker", {
		sticker: "sleepy",
		after: "start",
		width: 20,
		align: "center",
		why: "晚安",
	});
	await expect(side(page)).toContainText("加了贴纸“困了”");
	await acceptAll(page);
	const sticker = page.locator('.fo-blocks .fo-sticker img[alt="困了"]');
	await expect(sticker).toBeVisible();
	const wide = await sticker.evaluate(
		(img) =>
			img.getBoundingClientRect().width /
			(img.closest(".fo-sticker") as HTMLElement).getBoundingClientRect().width,
	);
	expect(wide).toBeCloseTo(0.2, 1);

	// This one only reads text, by its name.
	await say(page, '工具 look_at_stickers {"stickers":["fish"]}');
	await expect(side(page)).toContainText("这个模型看不了图片");

	await side(page).locator(".ya-model-button").click();
	const menu = page.locator(".ya-menu:visible");
	await expect(menu).not.toContainText("能看图");
	await menu.getByRole("menuitem").first().click();
	// Open already: this model has a price of its own.
	await expect(
		side(page).getByText("看名字，它看不了图", { exact: false }),
	).toBeVisible();
	await side(page).getByRole("combobox", { name: "看图片" }).click();
	await page.getByRole("option", { name: "能", exact: true }).click();
	await side(page).locator(".ya-connect-button").click();
	await side(page).locator("textarea").first().waitFor();
	await side(page).locator(".ya-model-button").click();
	await expect(menu).toContainText("能看图");
	await page.keyboard.press("Escape");

	const seen = await use(page, "look_at_stickers", {
		stickers: ["fish", "sleepy"],
	});
	expect(seen.stickers).toHaveLength(2);
	const { kept } = await (async () => {
		await say(
			page,
			'工具 name_stickers {"names":[{"sticker":"fish","name":"大鱼"}]}',
		);
		const last = side(page).locator(".ya-run pre").last();
		await expect(last).toContainText("kept");
		return JSON.parse((await last.textContent()) ?? "");
	})();
	expect(kept[0].why).toContain("小鱼");
});

test("the trial page has everything the AI has a tool for", async ({ page }) => {
	await page.goto("/trial#mark");
	await page.locator(".fo-blocks > .fo-blk").first().waitFor();
	await page.locator('[data-item="agentChat"]:visible').first().click();
	await side(page).locator("textarea").first().waitFor();
	expect((await use(page, "list_stickers")).total).toBe(6);
	await use(page, "save_version", { name: "试用" });
	expect((await use(page, "list_versions")).versions[0].name).toBe("试用");
	await use(page, "add_todos", {
		todos: [{ text: "交房租", due: "2026-12-30" }],
		why: "记下来",
	});
	const { todos } = await use(page, "list_todos");
	expect(todos).toContainEqual(
		expect.objectContaining({ text: "交房租", due: "2026-12-30" }),
	);
});

test("a sticker over the text has the frame around it, not a line in its place", async ({
	page,
}) => {
	const row = page.locator(".fo-review-row[data-floats]");
	const boxes = row.locator(".fo-sticker-box");
	const look = (at: number) =>
		boxes.nth(at).evaluate((box) => {
			const { outlineStyle, outlineWidth } = getComputedStyle(box);
			const mark = getComputedStyle(box, "::before").content;
			return [outlineStyle, outlineWidth, mark];
		});
	const { changes } = await use(page, "add_sticker", {
		sticker: "heart",
		after: "start",
		place: "free",
		width: 14,
		x: 70,
		y: 12,
		why: "x",
	});
	const [{ block }] = changes;
	await expect(boxes).toHaveCount(1);
	expect(await look(0)).toEqual(["solid", "2px", '"+"']);
	// Nothing is drawn around the row itself.
	const line = await row.evaluate((element) => [
		element.getBoundingClientRect().height,
		getComputedStyle(element, "::after").content,
		getComputedStyle(element).boxShadow,
	]);
	expect(line).toEqual([0, "none", "none"]);
	await acceptAll(page);

	// How it was is there as well.
	await use(page, "format_blocks", {
		edits: [{ blocks: [block], x: 30, rotate: 40 }],
		why: "x",
	});
	await expect(boxes).toHaveCount(2);
	const [style, , mark] = await look(0);
	expect([style, mark]).toEqual(["dashed", "none"]);
	expect(await look(1)).toEqual(["solid", "2px", '"~"']);
	const [was, is] = await boxes.evaluateAll((all) =>
		all.map((box) => box.getBoundingClientRect().left),
	);
	expect(was).toBeGreaterThan(is + 100);
	// A press on it is one on the change.
	await boxes.nth(1).click();
	await expect(row).toHaveClass(/is-current/);
	await acceptAll(page);

	await use(page, "mark", { marks: [{ block, quote: "", note: "换一个" }] });
	const sticker = page.locator(".fo-blocks .fo-sticker-box");
	const frame = page.locator('[data-look="frame"]');
	await expect(sticker).toHaveCount(1);
	await expect(frame.first()).toBeVisible();
	const sizes = await Promise.all(
		[sticker, frame.first()].map(async (each) => await each.boundingBox()),
	);
	expect(Math.abs((sizes[0]?.height ?? 0) - (sizes[1]?.height ?? 99))).toBeLessThan(12);

	await use(page, "update_blocks", {
		edits: [{ do: "delete", blocks: [block] }],
		why: "x",
	});
	await expect(boxes).toHaveCount(1);
	expect(await look(0)).toEqual(["solid", "2px", '"−"']);
});

test("searches the web and reads what it found, where answers come as a stream", async ({
	page,
}) => {
	// As Exa answers. It once worked in Node and in no browser.
	const headers = {
		"access-control-allow-origin": "*",
		"access-control-allow-headers":
			"accept, content-type, mcp-session-id, mcp-protocol-version",
		"access-control-expose-headers": "mcp-session-id",
	};
	const found = "https://tides.example.com/today";
	await page.route("https://r.jina.ai/**", (route) => route.abort());
	await page.route("https://mcp.exa.ai/mcp", (route) => {
		const { id, method, params } = route.request().postDataJSON() ?? {};
		if (id === undefined) return route.fulfill({ status: 202, headers });
		const result =
			method === "initialize"
				? {
						protocolVersion: params.protocolVersion,
						capabilities: { tools: {} },
						serverInfo: { name: "exa", version: "1" },
					}
				: {
						content: [
							{
								type: "text",
								text:
									params.name === "web_search_exa"
										? `Title: 今天的潮汐\nURL: ${found}`
										: "高潮在下午三点。",
							},
						],
					};
		return route.fulfill({
			headers: { ...headers, "mcp-session-id": "one" },
			contentType: "text/event-stream",
			body: `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id, result })}\n\n`,
		});
	});
	const answers = side(page).locator(".ya-run pre");
	await say(page, `工具 search_web ${JSON.stringify({ query: "今天的潮汐" })}`);
	await expect(answers.last()).toContainText(found);
	await say(page, `工具 read_page ${JSON.stringify({ url: found })}`);
	await expect(answers.last()).toContainText("高潮在下午三点");
});

test("a timetable is filled in, and more is handed over at it", async ({
	page,
}) => {
	await use(page, "set_timetable", {
		start: "2027-03-01",
		courses: [
			{ name: "高等数学", times: [{ day: 1, from: 1, to: 2, place: "A201" }] },
		],
		why: "整理好了",
	});
	await acceptAll(page);
	const table = text(page).locator(".tt");
	await expect(table.locator(".tt-course")).toHaveText(/高等数学/);
	const { found } = await use(page, "read_timetable", {
		day: "2027-03-08",
	});
	expect(found[0]).toMatchObject({
		week: 2,
		lessons: [{ name: "高等数学", time: "08:00-09:40" }],
	});

	await table.getByRole("button", { name: "更多" }).click();
	await page.getByRole("menuitem", { name: "让 AI 整理" }).click();
	await page
		.locator(".tt-card textarea")
		.fill("星期三 3-4 大学英语 B104 周老师\n星期五 5-6 体育 操场");
	await page.getByRole("button", { name: "交给助手" }).click();
	await expect(side(page)).toContainText("星期三 3-4 大学英语");
	const told = text(page).locator(".fo-review-row .tt-told");
	await expect(told).toContainText("加 2 次", { timeout: 15_000 });
	await acceptAll(page);
	await expect(table.locator(".tt-course")).toHaveCount(3);
});
