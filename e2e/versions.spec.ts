/**
 * Version history: automatic and named versions, the comparison view (two
 * columns or one, only changes, any two versions), restoring a whole version
 * or one block, managing versions (name, note, pin, delete, filter, export),
 * and versions kept in IndexedDB.
 *
 * The 100k-block measurements at the end are opt-in:
 *   FOLIO_VERSIONS_PERF=1 E2E_PORT=4203 playwright test e2e/versions.spec.ts -g "100k"
 * They measure the comparison over the editor's own rendering of the
 * document (FOLIO_VERSIONS_PERF_MODE, default "wysiwyg"), side by side and in
 * one column, and assert the targets. FOLIO_VERSIONS_PERF_BLOCKS sets the
 * size.
 */
import { expect, type Page, test } from "@playwright/test";
import { clearStorage } from "./fixtures/storage";

const BASE =
	"# Title\n\nAlpha paragraph\n\nBeta paragraph\n\nGamma paragraph\n";
const MOD = process.platform === "darwin" ? "Meta" : "Control";

/** The demo page with no saved document and no versions. */
async function freshEditor(page: Page) {
	await page.goto("/");
	await clearStorage(page);
	await page.evaluate(async () => {
		await Promise.all(
			["folio:versions:v1", "folio:doc:v1"].map(
				(name) =>
					new Promise<void>((resolve) => {
						const request = indexedDB.deleteDatabase(name);
						const done = () => resolve();
						request.onsuccess = done;
						request.onerror = done;
						request.onblocked = done;
					}),
			),
		);
	});
	await page.reload();
	await expect(page.locator(".fo-blocks .fo-blk").first()).toBeVisible();
}

function block(page: Page, text: string) {
	return page.locator(".fo-blocks .fo-blk", { hasText: text });
}

async function setDocument(page: Page, markdown: string) {
	await page.getByRole("tab", { name: /源码/ }).click();
	await page.locator(".fo-md-source textarea").fill(markdown);
	await page.getByRole("tab", { name: /所见即所得/ }).click();
	await expect(page.locator(".fo-blocks .fo-blk").first()).toBeVisible();
}

async function markdownOf(page: Page) {
	await page.getByRole("tab", { name: /源码/ }).click();
	const markdown = await page.locator(".fo-md-source textarea").inputValue();
	await page.getByRole("tab", { name: /所见即所得/ }).click();
	return markdown;
}

async function openHistory(page: Page) {
	await page.getByRole("button", { name: "版本历史", exact: true }).click();
	await expect(page.locator(".fo-versions")).toBeVisible();
}

async function closeHistory(page: Page) {
	await page.getByRole("button", { name: "返回编辑" }).click();
	await expect(page.locator(".fo-versions")).toHaveCount(0);
}

async function saveNamedVersion(page: Page, name: string) {
	await page.locator(".fo-versions-save").click();
	await page.locator(".fo-versions-side-head input").fill(name);
	await page.keyboard.press("Enter");
	await expect(
		page.locator(".fo-versions-item-title", { hasText: name }),
	).toBeVisible();
}

/**
 * Modify Alpha, delete Beta, add a block at the end. The new block's text is
 * unlike Beta's: a nearby deleted and added pair with similar text would be
 * shown as one modified block (the diff's re-import heuristic).
 */
async function editDocument(page: Page) {
	await block(page, "Alpha paragraph").locator("[data-rich]").click();
	await page.keyboard.press("End");
	await page.keyboard.type(" changed");
	await block(page, "Beta paragraph").locator("[data-rich]").click();
	await page.keyboard.press("Escape");
	await page.keyboard.press("Backspace");
	await expect(block(page, "Beta paragraph")).toHaveCount(0);
	await block(page, "Gamma paragraph").locator("[data-rich]").click();
	await page.keyboard.press("End");
	await page.keyboard.press("Enter");
	await page.keyboard.type("A brand new closing line");
	await expect(block(page, "A brand new closing line")).toHaveCount(1);
}

test("saves an automatic version once editing pauses", async ({ page }) => {
	await page.clock.install();
	await freshEditor(page);
	await setDocument(page, BASE);
	await block(page, "Gamma paragraph").locator("[data-rich]").click();
	await page.keyboard.press("End");
	await page.keyboard.type(" and more");
	// Five minutes without an edit.
	await page.clock.fastForward("05:30");
	await openHistory(page);
	const items = page.locator(".fo-versions-item");
	await expect(items).toHaveCount(1);
	await expect(items.locator(".fo-versions-item-title")).toHaveText("自动版本");
	// It holds the document as it is now.
	await expect(page.locator(".fo-versions-position")).toHaveText("没有改动");
});

test("keeps a named version across reloads", async ({ page }) => {
	await freshEditor(page);
	await setDocument(page, BASE);
	await openHistory(page);
	await saveNamedVersion(page, "Milestone");
	await page.reload();
	await expect(page.locator(".fo-blocks .fo-blk").first()).toBeVisible();
	await openHistory(page);
	await expect(
		page.locator(".fo-versions-item-title", { hasText: "Milestone" }),
	).toBeVisible();
	await expect(page.locator(".fo-versions-item.on")).toContainText("Milestone");
});

test("marks added, removed and modified blocks, and restores one block", async ({
	page,
}) => {
	await freshEditor(page);
	await setDocument(page, BASE);
	await openHistory(page);
	await saveNamedVersion(page, "Base");
	await closeHistory(page);
	await editDocument(page);

	// The newest version opens, compared with the document.
	await openHistory(page);
	const view = page.locator(".fo-versions-view");
	await expect(page.locator(".fo-versions-position")).toHaveText("1 / 3");
	await expect(view.locator(".fo-versions-row.is-added")).toHaveText(
		/A brand new closing line/,
	);
	const removed = view.locator(".fo-versions-row.is-removed");
	await expect(removed).toHaveText(/Beta paragraph/);
	const modified = view.locator(".fo-versions-row.is-modified");
	await expect(modified).toHaveText(/Alpha paragraph changed/);
	await expect(modified.locator("ins.fo-versions-ins")).toHaveText(" changed");
	await expect(view.locator(".fo-versions-row.is-unchanged")).toHaveCount(2);
	await expect(page.locator(".fo-versions-summary")).toContainText("+1");

	// Put the deleted block back, at its place.
	await removed.hover();
	await removed.locator(".fo-versions-row-restore").click();
	await expect(removed).toHaveCount(0);
	await expect(page.locator(".fo-versions-position")).toHaveText("1 / 2");
	await closeHistory(page);
	const texts = await page.locator(".fo-blocks .fo-blk").allInnerTexts();
	expect(texts.map((text) => text.trim())).toEqual([
		"Title",
		"Alpha paragraph changed",
		"Beta paragraph",
		"Gamma paragraph",
		"A brand new closing line",
	]);
});

test("compares a version with the previous one", async ({ page }) => {
	await freshEditor(page);
	await setDocument(page, BASE);
	await openHistory(page);
	await saveNamedVersion(page, "First");
	await closeHistory(page);
	await editDocument(page);
	await openHistory(page);
	await saveNamedVersion(page, "Second");
	await page.locator(".fo-versions-pick", { hasText: "Second" }).click();
	await page.getByRole("tab", { name: "上一个版本" }).click();
	await expect(page.locator(".fo-versions-position")).toHaveText("1 / 3");
	await expect(
		page.locator(".fo-versions-view .fo-versions-row.is-removed"),
	).toHaveText(/Beta paragraph/);
	// No per-block restore between two stored versions.
	await expect(page.locator(".fo-versions-row-restore")).toHaveCount(0);

	// Reopening starts again from the newest version and the document.
	await page.locator(".fo-versions-pick", { hasText: "First" }).click();
	await closeHistory(page);
	await openHistory(page);
	await expect(page.locator(".fo-versions-item.on")).toContainText("Second");
	await expect(page.getByRole("tab", { name: "当前文档" })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	await expect(page.locator(".fo-versions-position")).toHaveText("没有改动");
});

test("restores a version as one undo step", async ({ page }) => {
	await freshEditor(page);
	await setDocument(page, BASE);
	const original = await markdownOf(page);
	await openHistory(page);
	await saveNamedVersion(page, "Base");
	await closeHistory(page);
	await editDocument(page);
	const edited = await markdownOf(page);
	expect(edited).not.toBe(original);

	await openHistory(page);
	page.once("dialog", (dialog) => dialog.accept());
	await page.locator(".fo-versions-restore").click();
	await expect(page.locator(".fo-versions")).toHaveCount(0);
	expect(await markdownOf(page)).toBe(original);

	await page.getByRole("button", { name: /^撤销/ }).click();
	expect(await markdownOf(page)).toBe(edited);

	// The document the restore replaced was saved first.
	await openHistory(page);
	await expect(
		page.locator(".fo-versions-item-title", { hasText: "恢复版本之前" }),
	).toBeVisible();
});

test("opens from the keyboard and lists the shortcut in help", async ({
	page,
}) => {
	await freshEditor(page);
	await page.locator(".fo-blocks .fo-blk [data-rich]").first().click();
	await page.keyboard.press(`${MOD}+Alt+Shift+KeyH`);
	await expect(page.locator(".fo-versions")).toBeVisible();
	await expect(page.getByRole("button", { name: "返回编辑" })).toBeFocused();
	await page.keyboard.press("Escape");
	await expect(page.locator(".fo-versions")).toHaveCount(0);
	await page.keyboard.press(`${MOD}+Slash`);
	await expect(page.locator(".fo-dialog")).toContainText("版本历史");
});

test("without room for two columns there is one, and asking for two says why", async ({
	page,
}) => {
	await page.setViewportSize({ width: 900, height: 700 });
	await freshEditor(page);
	await setDocument(page, BASE);
	await openHistory(page);
	await saveNamedVersion(page, "Base");
	const layout = (name: string) =>
		page.locator(".fo-versions-layout").getByRole("button", { name });
	const why = page.getByText("宽度不够两栏");
	await expect(layout("单栏")).toHaveAttribute("aria-pressed", "true");
	await expect(why).toHaveCount(0);

	await layout("双栏").click();
	await expect(why).toBeVisible();
	await expect(layout("单栏")).toHaveAttribute("aria-pressed", "true");
	await layout("单栏").click();
	await expect(why).toHaveCount(0);
});

/** Open a version's "more" menu and pick an item. */
async function versionMenu(page: Page, title: string, item: string) {
	const row = page.locator(".fo-versions-item", {
		has: page.locator(".fo-versions-item-title", { hasText: title }),
	});
	await row.hover();
	await row.getByRole("button", { name: "更多" }).click();
	await page.getByRole("menuitem", { name: item }).click();
}

function versionRow(page: Page, title: string) {
	return page.locator(".fo-versions-item", {
		has: page.locator(".fo-versions-item-title", { hasText: title }),
	});
}

test("shows changes side by side, aligned, with − and + marks", async ({
	page,
}) => {
	await freshEditor(page);
	await setDocument(page, BASE);
	await openHistory(page);
	await saveNamedVersion(page, "Base");
	await closeHistory(page);
	await editDocument(page);
	await openHistory(page);

	const view = page.locator(".fo-versions-view.is-split");
	await expect(view).toBeVisible();
	await expect(page.getByRole("button", { name: "双栏" })).toHaveAttribute(
		"aria-pressed",
		"true",
	);
	const columns = page.locator(".fo-versions-columns.is-split");
	await expect(columns.locator(".is-base")).toContainText("Base");
	await expect(columns.locator(".is-target")).toContainText("当前文档");

	// Removed: the old block on the left, nothing on the right.
	const removed = view.locator(".fo-versions-row.is-removed");
	await expect(removed.locator(".fo-versions-cell.is-base")).toHaveText(
		/−\s*Beta paragraph/,
	);
	await expect(removed.locator(".fo-versions-cell.is-empty")).toHaveCount(1);
	// Added: nothing on the left, the new block on the right.
	const added = view.locator(".fo-versions-row.is-added");
	await expect(added.locator(".fo-versions-cell.is-target")).toHaveText(
		/\+\s*A brand new closing line/,
	);
	await expect(added.locator(".fo-versions-cell.is-empty")).toHaveCount(1);
	// Modified: the old text on the left, the insertion marked on the right.
	const modified = view.locator(".fo-versions-row.is-modified");
	const left = modified.locator(".fo-versions-cell.is-base");
	const right = modified.locator(".fo-versions-cell.is-target");
	await expect(left.locator(".fo-versions-mark")).toHaveText("~");
	await expect(right.locator(".fo-versions-mark")).toHaveText("~");
	await expect(left).toContainText("Alpha paragraph");
	await expect(left).not.toContainText("changed");
	await expect(left.locator("ins")).toHaveCount(0);
	await expect(right.locator("ins.fo-versions-ins")).toHaveText(" changed");
	// Both sides of a row start on the same line.
	for (const row of [removed, added, modified]) {
		const [a, b] = await row
			.locator(".fo-versions-cell")
			.evaluateAll((cells) =>
				cells.map((cell) => Math.round(cell.getBoundingClientRect().top)),
			);
		expect(a).toBe(b);
	}
	await expect(view.locator(".fo-versions-row.is-unchanged")).toHaveCount(2);
	await expect(page.locator(".fo-versions-position")).toHaveText("1 / 3");
	// Per-block restore still works against the document.
	await removed.hover();
	await removed.locator(".fo-versions-row-restore").click();
	await expect(page.locator(".fo-versions-position")).toHaveText("1 / 2");
});

test("shows one column with + − ~ marks, remembered after reload", async ({
	page,
}) => {
	await freshEditor(page);
	await setDocument(page, BASE);
	await openHistory(page);
	await saveNamedVersion(page, "Base");
	await closeHistory(page);
	await editDocument(page);
	await openHistory(page);
	await page.getByRole("button", { name: "单栏" }).click();

	const view = page.locator(".fo-versions-view");
	await expect(view).not.toHaveClass(/is-split/);
	await expect(view.locator(".fo-versions-cell")).toHaveCount(0);
	const mark = (status: string) =>
		view.locator(`.fo-versions-row.is-${status} .fo-versions-mark`);
	await expect(mark("added")).toHaveText("+");
	await expect(mark("removed")).toHaveText("−");
	await expect(mark("modified")).toHaveText("~");
	await expect(
		view.locator(".fo-versions-row.is-removed .fo-versions-row-body"),
	).toHaveCSS("text-decoration-line", "line-through");
	await expect(
		view.locator(".fo-versions-row.is-modified ins.fo-versions-ins"),
	).toHaveText(" changed");
	await expect(page.locator(".fo-versions-position")).toHaveText("1 / 3");

	await closeHistory(page);
	await page.reload();
	await expect(page.locator(".fo-blocks .fo-blk").first()).toBeVisible();
	await openHistory(page);
	await expect(page.getByRole("button", { name: "单栏" })).toHaveAttribute(
		"aria-pressed",
		"true",
	);
	await expect(page.locator(".fo-versions-view")).not.toHaveClass(/is-split/);
});

test("hides unchanged blocks with only changes", async ({ page }) => {
	await freshEditor(page);
	const long = `${BASE}\n${Array.from({ length: 12 }, (_, i) => `Filler ${i + 1}`).join("\n\n")}\n`;
	await setDocument(page, long);
	await openHistory(page);
	await saveNamedVersion(page, "Base");
	await closeHistory(page);
	await editDocument(page);
	await openHistory(page);
	const view = page.locator(".fo-versions-view");
	await expect(view.locator(".fo-versions-fold")).toHaveCount(1);
	await expect(view.locator(".fo-versions-row.is-unchanged")).not.toHaveCount(
		0,
	);

	const toggle = page.getByRole("checkbox", { name: "仅看改动" });
	await toggle.check();
	await expect(view.locator(".fo-versions-fold")).toHaveCount(0);
	await expect(view.locator(".fo-versions-row.is-unchanged")).toHaveCount(0);
	await expect(view.locator(".fo-versions-row")).toHaveCount(3);
	await expect(page.locator(".fo-versions-position")).toHaveText("1 / 3");
	await page.getByRole("button", { name: "下一处改动" }).click();
	await expect(page.locator(".fo-versions-position")).toHaveText("2 / 3");

	await toggle.uncheck();
	await expect(view.locator(".fo-versions-fold")).toHaveCount(1);
});

test("compares two stored versions and swaps them", async ({ page }) => {
	await freshEditor(page);
	await setDocument(page, BASE);
	await openHistory(page);
	await saveNamedVersion(page, "First");
	await closeHistory(page);
	await editDocument(page);
	await openHistory(page);
	await saveNamedVersion(page, "Second");
	await closeHistory(page);
	// The document moves on: it must not take part.
	await block(page, "Gamma paragraph").locator("[data-rich]").click();
	await page.keyboard.press("End");
	await page.keyboard.type(" later");
	await openHistory(page);

	await page.locator(".fo-versions-pick", { hasText: "Second" }).click();
	await versionMenu(page, "First", "设为对比基准");
	await expect(
		versionRow(page, "First").locator(".fo-versions-tag"),
	).toHaveText("基准");
	await expect(page.getByRole("tab", { name: "对比基准" })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	const columns = page.locator(".fo-versions-columns");
	await expect(columns.locator(".is-base")).toContainText("First");
	await expect(columns.locator(".is-target")).toContainText("Second");
	await expect(page.locator(".fo-versions-position")).toHaveText("1 / 3");
	const view = page.locator(".fo-versions-view");
	await expect(view.locator(".fo-versions-row.is-removed")).toHaveText(
		/Beta paragraph/,
	);
	await expect(view.locator(".fo-versions-row.is-added")).toHaveText(
		/A brand new closing line/,
	);
	await expect(page.locator(".fo-versions-row-restore")).toHaveCount(0);

	// Escape closes an open item menu and leaves the history open.
	const first = versionRow(page, "First");
	await first.hover();
	await first.getByRole("button", { name: "更多" }).click();
	await expect(page.getByRole("menu")).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(page.getByRole("menu")).toHaveCount(0);
	await expect(page.locator(".fo-versions")).toBeVisible();

	await page.getByRole("button", { name: "交换左右" }).click();
	await expect(columns.locator(".is-base")).toContainText("Second");
	await expect(columns.locator(".is-target")).toContainText("First");
	await expect(view.locator(".fo-versions-row.is-added")).toHaveText(
		/Beta paragraph/,
	);
	await expect(view.locator(".fo-versions-row.is-removed")).toHaveText(
		/A brand new closing line/,
	);

	// Back to the document: the default comparison.
	await page.getByRole("button", { name: "取消对比基准" }).first().click();
	await expect(page.getByRole("tab", { name: "当前文档" })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	await expect(columns.locator(".is-base")).toContainText("Second");
	await expect(columns.locator(".is-target")).toContainText("当前文档");
	await expect(page.locator(".fo-versions-position")).toHaveText("1 / 1");
});

test("names, notes and pins any version, kept after reload", async ({
	page,
}) => {
	await page.clock.install();
	await freshEditor(page);
	await setDocument(page, BASE);
	await block(page, "Gamma paragraph").locator("[data-rich]").click();
	await page.keyboard.press("End");
	await page.keyboard.type(" and more");
	await page.clock.fastForward("05:30");
	await openHistory(page);
	await expect(page.locator(".fo-versions-item-title")).toHaveText("自动版本");

	await versionMenu(page, "自动版本", "命名和备注");
	const form = page.locator(".fo-versions-item .fo-versions-form");
	await form.locator("input").fill("Checkpoint");
	await form.locator("textarea").fill("Before the big rewrite");
	await form.getByRole("button", { name: "保存" }).click();
	const row = versionRow(page, "Checkpoint");
	await expect(row.locator(".fo-versions-item-note")).toHaveText(
		"Before the big rewrite",
	);
	await row.hover();
	await row.getByRole("button", { name: "保留此版本" }).click();
	await expect(row.locator(".fo-versions-pinned")).toBeVisible();

	await page.reload();
	await expect(page.locator(".fo-blocks .fo-blk").first()).toBeVisible();
	await openHistory(page);
	const after = versionRow(page, "Checkpoint");
	await expect(after.locator(".fo-versions-item-note")).toHaveText(
		"Before the big rewrite",
	);
	await expect(after.locator(".fo-versions-pinned")).toBeVisible();
	await after.hover();
	await expect(after.getByRole("button", { name: "取消保留" })).toHaveAttribute(
		"aria-pressed",
		"true",
	);
});

test("deletes one version, then several at once", async ({ page }) => {
	await freshEditor(page);
	await setDocument(page, BASE);
	await openHistory(page);
	for (const name of ["One", "Two", "Three"])
		await saveNamedVersion(page, name);
	await expect(page.locator(".fo-versions-item")).toHaveCount(3);

	page.once("dialog", (dialog) => dialog.accept());
	await versionMenu(page, "Two", "删除版本");
	await expect(versionRow(page, "Two")).toHaveCount(0);
	await expect(page.locator(".fo-versions-item")).toHaveCount(2);

	await page.getByRole("button", { name: "多选" }).click();
	await page.locator(".fo-versions-pick", { hasText: "One" }).click();
	await page.locator(".fo-versions-pick", { hasText: "Three" }).click();
	await expect(page.locator(".fo-versions-bulk")).toContainText("已选 2 个");
	page.once("dialog", (dialog) => {
		expect(dialog.message()).toContain("2");
		void dialog.accept();
	});
	await page.locator(".fo-versions-bulk-delete").click();
	await expect(page.locator(".fo-versions-item")).toHaveCount(0);
	await expect(page.locator(".fo-versions-empty")).toBeVisible();

	await page.reload();
	await expect(page.locator(".fo-blocks .fo-blk").first()).toBeVisible();
	await openHistory(page);
	await expect(page.locator(".fo-versions-item")).toHaveCount(0);
});

test("filters the list and searches names and notes", async ({ page }) => {
	await page.clock.install();
	await freshEditor(page);
	await setDocument(page, BASE);
	await block(page, "Gamma paragraph").locator("[data-rich]").click();
	await page.keyboard.press("End");
	await page.keyboard.type(" and more");
	await page.clock.fastForward("05:30");
	await openHistory(page);
	await saveNamedVersion(page, "Draft");
	await saveNamedVersion(page, "Final");
	await versionMenu(page, "Draft", "命名和备注");
	await page
		.locator(".fo-versions-item .fo-versions-form textarea")
		.fill("for review by Ana");
	await page.keyboard.press(`${MOD}+Enter`);
	const final = versionRow(page, "Final");
	await final.hover();
	await final.getByRole("button", { name: "保留此版本" }).click();

	const titles = page.locator(".fo-versions-item-title");
	const filter = (name: string) =>
		page.locator(".fo-versions-filters").getByRole("button", { name });
	await expect(titles).toHaveText(["Final", "Draft", "自动版本"]);
	await filter("已命名").click();
	await expect(titles).toHaveText(["Final", "Draft"]);
	await filter("自动").click();
	await expect(titles).toHaveText(["自动版本"]);
	await filter("已保留").click();
	await expect(titles).toHaveText(["Final"]);
	await filter("全部").click();
	const search = page.getByRole("searchbox", { name: "搜索名称和备注" });
	await search.fill("REVIEW");
	await expect(titles).toHaveText(["Draft"]);
	await search.fill("fin");
	await expect(titles).toHaveText(["Final"]);
	await search.fill("nothing like this");
	await expect(titles).toHaveCount(0);
	await expect(page.locator(".fo-versions-list")).toContainText(
		"没有符合条件的版本",
	);
	await search.fill("");
	await expect(titles).toHaveCount(3);
});

test("exports a version as Markdown", async ({ page }) => {
	await freshEditor(page);
	await setDocument(page, BASE);
	const original = await markdownOf(page);
	await openHistory(page);
	await saveNamedVersion(page, "Release");
	await closeHistory(page);
	await editDocument(page);
	await openHistory(page);

	const download = page.waitForEvent("download");
	await versionMenu(page, "Release", "导出为 Markdown");
	const file = await download;
	expect(file.suggestedFilename()).toMatch(
		/^Release \d{4}-\d\d-\d\d \d{4}\.md$/,
	);
	const path = await file.path();
	const { readFile } = await import("node:fs/promises");
	expect(await readFile(path, "utf8")).toBe(original);
});

test.describe("on a phone", () => {
	test.use({ hasTouch: true });
	const PHONE = { width: 390, height: 674 };
	const list = (page: Page) => page.locator(".fo-versions-page.is-list");
	const version = (page: Page) => page.locator(".fo-versions-page.is-version");
	const pick = (page: Page, name: string) =>
		list(page).locator(".fo-versions-pick", { hasText: name }).tap();

	/** "Base", then three changes, seen with little room. */
	async function phoneHistory(page: Page) {
		await freshEditor(page);
		await setDocument(page, BASE);
		await openHistory(page);
		await saveNamedVersion(page, "Base");
		await closeHistory(page);
		await editDocument(page);
		await page.setViewportSize(PHONE);
		await openHistory(page);
		await expect(list(page)).toBeVisible();
	}

	test("the list fills the page, a tap opens a version, and back leads to the list", async ({
		page,
	}) => {
		await phoneHistory(page);
		// Nothing is chosen, and nothing else is on the page.
		await expect(version(page)).toHaveCount(0);
		await expect(page.locator(".fo-versions-side")).toHaveCount(0);
		await expect(page.getByRole("searchbox")).toHaveCount(0);

		await pick(page, "Base");
		await expect(version(page).getByRole("heading").first()).toHaveText("Base");
		await expect(page.locator(".fo-versions-position")).toHaveText("1 / 3");
		await version(page).getByRole("button", { name: "下一处改动" }).tap();
		await expect(page.locator(".fo-versions-position")).toHaveText("2 / 3");
		// Past the last one it starts over.
		await version(page).getByRole("button", { name: "下一处改动" }).tap();
		await version(page).getByRole("button", { name: "下一处改动" }).tap();
		await expect(page.locator(".fo-versions-position")).toHaveText("1 / 3");
		await expect(
			version(page).locator(".fo-versions-row.is-removed"),
		).toHaveText(/Beta paragraph/);

		// The text has the page: only the islands' height is taken from it.
		const box = await version(page).locator(".fo-versions-view").boundingBox();
		expect(box?.height).toBeGreaterThan(PHONE.height - 130);

		await version(page).getByRole("button", { name: "版本历史" }).tap();
		await expect(version(page)).toHaveCount(0);
		await expect(list(page)).toBeVisible();
	});

	test("preview shows the version as it was, without marks", async ({
		page,
	}) => {
		await phoneHistory(page);
		await pick(page, "Base");
		await version(page).getByRole("button", { name: "预览" }).tap();
		const rows = version(page).locator(".fo-versions-row");
		await expect(rows).toHaveText([
			"Title",
			"Alpha paragraph",
			"Beta paragraph",
			"Gamma paragraph",
		]);
		await expect(
			version(page).locator(".fo-versions-mark, .fo-versions-row-restore"),
		).toHaveCount(0);
		await version(page).getByRole("button", { name: "对比" }).tap();
		await expect(page.locator(".fo-versions-position")).toHaveText("1 / 3");
	});

	test("one block or the whole version is restored", async ({ page }) => {
		await phoneHistory(page);
		await pick(page, "Base");
		const removed = version(page).locator(".fo-versions-row.is-removed");
		await removed.locator(".fo-versions-row-restore").tap();
		await expect(removed).toHaveCount(0);
		await expect(page.locator(".fo-versions-position")).toHaveText("1 / 2");

		page.once("dialog", (dialog) => dialog.accept());
		await version(page).getByRole("button", { name: "恢复" }).last().tap();
		await expect(page.locator(".fo-versions")).toHaveCount(0);
		await expect(page.locator(".fo-blocks .fo-blk")).toHaveText([
			"Title",
			"Alpha paragraph",
			"Beta paragraph",
			"Gamma paragraph",
		]);
	});

	test("saving, naming, keeping and filtering", async ({ page }) => {
		await phoneHistory(page);
		await page.getByRole("button", { name: "保存版本" }).tap();
		await page.locator(".fo-versions-sheet input").fill("Second");
		await page.getByRole("button", { name: "保存", exact: true }).tap();
		const titles = list(page).locator(".fo-versions-item-title");
		await expect(titles).toHaveText(["Second", "Base"]);
		// How much longer it is than the one before.
		await expect(
			list(page).locator(".fo-versions-item-meta").first(),
		).toHaveText(/手动保存 · [+−]\d+ 字$/);

		await pick(page, "Second");
		const menu = (name: string) =>
			version(page)
				.getByRole("button", { name: "更多" })
				.tap()
				.then(() => page.getByRole("menuitem", { name }).tap());
		await menu("命名和备注");
		await page.locator(".fo-versions-sheet textarea").fill("for Ana");
		await page.getByRole("button", { name: "保存", exact: true }).tap();
		await menu("保留此版本");
		await version(page).getByRole("button", { name: "版本历史" }).tap();
		await expect(titles.first().locator(".fo-versions-pinned")).toBeVisible();
		await expect(
			list(page).locator(".fo-versions-item-meta").first(),
		).toContainText("for Ana");

		await list(page).getByRole("button", { name: "更多" }).tap();
		const kept = page.getByRole("menuitemradio", { name: "已保留" });
		await expect(kept).toHaveAttribute("aria-checked", "false");
		await kept.tap();
		await expect(titles).toHaveText(["Second"]);
		await list(page).getByRole("button", { name: "只看已保留" }).tap();
		await expect(titles).toHaveCount(2);
	});

	test("compares with another version, chosen in a sheet", async ({ page }) => {
		await phoneHistory(page);
		await page.getByRole("button", { name: "保存版本" }).tap();
		await page.locator(".fo-versions-sheet input").fill("Second");
		await page.keyboard.press("Enter");
		await pick(page, "Second");
		await expect(page.locator(".fo-versions-position")).toHaveText("没有改动");
		await version(page).getByRole("button", { name: "更多" }).tap();
		await page.getByRole("menuitem", { name: "对比方式" }).tap();
		await page.getByRole("switch", { name: "仅看改动" }).tap();
		await page.getByRole("radio", { name: "Base" }).tap();
		await expect(version(page).locator(".fo-versions-heading")).toContainText(
			"对比Base",
		);
		await expect(page.locator(".fo-versions-position")).toHaveText("1 / 3");
		await expect(version(page).locator(".fo-versions-row")).toHaveCount(3);
		// Another version starts from the document again.
		await version(page).getByRole("button", { name: "版本历史" }).tap();
		await pick(page, "Base");
		await expect(version(page).locator(".fo-versions-heading")).toContainText(
			"对比当前文档",
		);
	});

	test("deletes one from its page, and several from the list", async ({
		page,
	}) => {
		await freshEditor(page);
		await openHistory(page);
		for (const name of ["One", "Two", "Three"])
			await saveNamedVersion(page, name);
		await closeHistory(page);
		await page.setViewportSize(PHONE);
		await openHistory(page);
		await pick(page, "Two");
		await version(page).getByRole("button", { name: "更多" }).tap();
		page.once("dialog", (dialog) => dialog.accept());
		await page.getByRole("menuitem", { name: "删除版本" }).tap();
		await expect(version(page)).toHaveCount(0);
		const items = list(page).locator(".fo-versions-item");
		await expect(items).toHaveCount(2);

		await list(page).getByRole("button", { name: "更多" }).tap();
		await page.getByRole("menuitem", { name: "多选" }).tap();
		await pick(page, "One");
		await expect(list(page).getByRole("heading").first()).toHaveText(
			"已选 1 个",
		);
		await page.getByRole("button", { name: "全选" }).tap();
		page.once("dialog", (dialog) => dialog.accept());
		await page.getByRole("button", { name: "删除", exact: true }).tap();
		await expect(items).toHaveCount(0);
		await expect(list(page)).toContainText("还没有版本");
	});

	test("Escape goes back step by step, and a wide window shows both side by side", async ({
		page,
	}) => {
		await phoneHistory(page);
		await pick(page, "Base");
		await expect(version(page)).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(version(page)).toHaveCount(0);
		await expect(list(page).locator(".fo-versions-pick")).toBeFocused();
		await pick(page, "Base");
		await page.setViewportSize({ width: 1280, height: 720 });
		await expect(page.locator(".fo-versions-side")).toBeVisible();
		await expect(page.locator(".fo-versions-item.on")).toContainText("Base");
		await expect(list(page)).toHaveCount(0);
	});
});

interface PerfResult {
	blocks: number;
	mode: string;
	layout: "split" | "unified";
	editor: "hidden" | "rendered";
	saveVersionMs: number;
	firstOpenMs: number;
	reopenMs: number;
	expandMs: number;
	scroll: {
		frames: number;
		p50: number;
		p95: number;
		max: number;
		longTasks: number;
		longestTask: number;
		scrolledPx: number;
		renderedRows: number;
	};
	oldestMs: number;
	coldOpenMs: number;
	coldSwitchMs: number;
}

/**
 * Save a version of a generated document, edit three blocks far apart, then
 * time opening the comparison, unfolding and scrolling it, comparing the
 * oldest version with nothing, and opening it again with no hash cached.
 */
async function measureVersions(
	page: Page,
	{
		mode,
		hideEditor,
		layout,
	}: { mode: string; hideEditor: boolean; layout: "split" | "unified" },
): Promise<PerfResult> {
	const size = Number(process.env.FOLIO_VERSIONS_PERF_BLOCKS ?? 100_000);
	await page.addInitScript((l) => {
		window.localStorage.setItem(
			"folio:versions:prefs",
			JSON.stringify({ layout: l, onlyChanges: false }),
		);
	}, layout);
	await page.goto(`/?bench=${size}&seed=1&load=manual`);
	await page.waitForFunction(
		() => window.__folioBench?.status === "generated",
		undefined,
		{ timeout: 180_000 },
	);
	if (hideEditor)
		await page.addStyleTag({
			content: ".folio :is(.fo-source-page, .fo-blocks) { display: none; }",
		});
	const blocks = await page.evaluate(async (m) => {
		const bench = window.__folioBench;
		if (!bench) throw new Error("no bench");
		bench.editor.setMode(m as "source");
		// Outside WYSIWYG mode the bench never sees its typing target render and
		// gives up waiting; the document is in the store either way.
		await bench.load().catch(() => null);
		return bench.editor.getBlocks().length;
	}, mode);
	expect(blocks).toBe(size);

	const saveMs = await page.evaluate(async () => {
		const bench = window.__folioBench;
		if (!bench) throw new Error("no bench");
		const start = performance.now();
		await bench.editor.saveVersion("base");
		return performance.now() - start;
	});
	await page.evaluate(async () => {
		const bench = window.__folioBench;
		if (!bench) throw new Error("no bench");
		const { editor } = bench;
		const blocks = editor.getBlocks();
		for (const at of [0.1, 0.5, 0.9]) {
			let i = Math.floor(blocks.length * at);
			while (!Array.isArray(blocks[i].content)) i++;
			editor.store.update(blocks[i].id, (b) => ({
				...b,
				content: [...(b.content ?? []), { text: " (edited)" }],
			}));
		}
		// Let the editor render its own edits first.
		for (let i = 0; i < 5; i++)
			await new Promise((r) => requestAnimationFrame(() => r(null)));
	});

	/** Run `action`, then wait for the frame that paints `position`. */
	const timed = (action: "open" | "base" | "previous", position: string) =>
		page.evaluate(
			async ({ action, position }) => {
				const bench = window.__folioBench;
				if (!bench) throw new Error("no bench");
				const start = performance.now();
				if (action === "open") bench.editor.openHistory();
				else if (action === "previous")
					document
						.querySelectorAll<HTMLButtonElement>(
							".fo-versions-compare-head [role='tab']",
						)[1]
						?.click();
				else
					Array.from(
						document.querySelectorAll<HTMLButtonElement>(".fo-versions-pick"),
					)
						.find((b) => b.textContent?.includes("base"))
						?.click();
				await new Promise<void>((resolve, reject) => {
					const check = () => {
						const shown =
							document.querySelector(".fo-versions-position")?.textContent ===
								position &&
							document.querySelector(".fo-versions-row, .fo-versions-fold");
						if (shown) requestAnimationFrame(() => resolve());
						else if (performance.now() - start > 60_000) {
							const at = document.querySelector(".fo-versions-position");
							reject(
								new Error(
									`${action}: waited for "${position}", shows "${at?.textContent}"`,
								),
							);
						} else requestAnimationFrame(check);
					};
					check();
				});
				return performance.now() - start;
			},
			{ action, position },
		);
	const close = () =>
		page.evaluate(async () => {
			document
				.querySelector<HTMLButtonElement>(".fo-versions-bar button")
				?.click();
			for (let i = 0; i < 3; i++)
				await new Promise((r) => requestAnimationFrame(() => r(null)));
		});

	const firstOpenMs = await timed("open", "1 / 3");
	await close();
	const reopenMs = await timed("open", "1 / 3");

	// Unfold the longest run of unchanged blocks and fling through it.
	const expandMs = await page.evaluate(async () => {
		const scroller = document.querySelector<HTMLElement>(
			".fo-versions-scroller",
		);
		if (!scroller) throw new Error("no scroller");
		const count = (b: HTMLButtonElement) =>
			Number(b.textContent?.replace(/\D/g, "") ?? 0);
		const [fold] = Array.from(
			document.querySelectorAll<HTMLButtonElement>(".fo-versions-fold-btn"),
		).sort((a, b) => count(b) - count(a));
		if (!fold) throw new Error("no fold");
		const top =
			fold.getBoundingClientRect().top -
			scroller.getBoundingClientRect().top +
			scroller.scrollTop;
		const start = performance.now();
		fold.click();
		await new Promise((r) => requestAnimationFrame(() => r(null)));
		await new Promise((r) => requestAnimationFrame(() => r(null)));
		const ms = performance.now() - start;
		scroller.scrollTop = top;
		await new Promise((r) => requestAnimationFrame(() => r(null)));
		return ms;
	});
	const scroll = await page.evaluate(async () => {
		const scroller = document.querySelector<HTMLElement>(
			".fo-versions-scroller",
		);
		if (!scroller) throw new Error("no scroller");
		const longTasks: number[] = [];
		const observer = new PerformanceObserver((list) => {
			for (const entry of list.getEntries()) longTasks.push(entry.duration);
		});
		try {
			observer.observe({ type: "longtask", buffered: false });
		} catch {}
		const from = scroller.scrollTop;
		const intervals: number[] = [];
		let last = performance.now();
		for (let i = 0; i < 240; i++) {
			scroller.scrollTop += 1200;
			await new Promise((r) => requestAnimationFrame(() => r(null)));
			const now = performance.now();
			intervals.push(now - last);
			last = now;
		}
		observer.disconnect();
		intervals.sort((a, b) => a - b);
		const at = (q: number) =>
			Math.round(intervals[Math.floor((intervals.length - 1) * q)] * 10) / 10;
		return {
			frames: intervals.length,
			p50: at(0.5),
			p95: at(0.95),
			max: at(1),
			longTasks: longTasks.length,
			longestTask: Math.round(Math.max(0, ...longTasks)),
			scrolledPx: Math.round(scroller.scrollTop - from),
			renderedRows: document.querySelectorAll(".fo-versions-row").length,
		};
	});

	// The oldest version against nothing: every block is new.
	const oldestMs = await timed("previous", `1 / ${size}`);
	await close();

	// After a reload nothing is hashed yet. Replace the document with equal
	// copies: a safe point saves the document first, and opening compares
	// that version with copies that were never hashed.
	await page.evaluate(() => {
		const bench = window.__folioBench;
		if (!bench) throw new Error("no bench");
		const { editor } = bench;
		editor.store.load(editor.getBlocks().map((b) => ({ ...b })));
	});
	await expect
		.poll(
			() =>
				page.evaluate(async () => {
					const versions = await window.__folioBench?.editor.listVersions();
					return versions?.length ?? 0;
				}),
			{ timeout: 120_000 },
		)
		.toBe(2);
	await page.evaluate(async () => {
		for (let i = 0; i < 5; i++)
			await new Promise((r) => requestAnimationFrame(() => r(null)));
	});
	const coldOpenMs = await timed("open", "没有改动");
	const coldSwitchMs = await timed("base", "1 / 3");

	const result: PerfResult = {
		blocks: size,
		mode,
		layout,
		editor: hideEditor ? "hidden" : "rendered",
		saveVersionMs: Math.round(saveMs),
		firstOpenMs: Math.round(firstOpenMs),
		reopenMs: Math.round(reopenMs),
		expandMs: Math.round(expandMs),
		scroll,
		oldestMs: Math.round(oldestMs),
		coldOpenMs: Math.round(coldOpenMs),
		coldSwitchMs: Math.round(coldSwitchMs),
	};
	console.log(`versions perf ${JSON.stringify(result)}`);
	test.info().annotations.push({
		type: "versions-perf",
		description: JSON.stringify(result),
	});
	return result;
}

test.describe("100k blocks", () => {
	test.skip(
		!process.env.FOLIO_VERSIONS_PERF,
		"set FOLIO_VERSIONS_PERF=1 to measure",
	);
	test.setTimeout(20 * 60_000);

	const mode = process.env.FOLIO_VERSIONS_PERF_MODE ?? "wysiwyg";
	for (const layout of ["split", "unified"] as const)
		test(`opens the ${layout} comparison over the editor in under a second and scrolls it smoothly`, async ({
			page,
		}) => {
			const result = await measureVersions(page, {
				mode,
				hideEditor: false,
				layout,
			});
			await expect(
				page.locator(
					`.fo-versions-view${layout === "split" ? ".is-split" : ":not(.is-split)"}`,
				),
			).toHaveCount(1);
			expect(result.firstOpenMs).toBeLessThan(1000);
			expect(result.reopenMs).toBeLessThan(1000);
			expect(result.scroll.p95).toBeLessThan(34);
		});
});
