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
