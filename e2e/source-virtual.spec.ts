/**
 * The CodeMirror source editor (`virtualSource`), forced on with the demo
 * page's `?virtualSource=1`: editing and block sync, the store's undo,
 * toolbar commands, list and indent keys, the split view's scroll and caret
 * sync, outline jumps, IME composition and read-only.
 */
import { type CDPSession, expect, type Locator, type Page, test } from "@playwright/test";
import { clearStorage } from "./fixtures/storage";

const content = (page: Page) => page.locator(".fo-md-source .cm-content");

/**
 * The editor's whole text. CodeMirror renders only the lines near the
 * viewport, so this asks the view (through the DOM link CodeMirror keeps, as
 * `EditorView.findFromDOM` does).
 */
async function sourceText(page: Page): Promise<string> {
	return page.locator(".fo-md-source .cm-content").evaluate((el) => {
		type Tile = { root?: { view?: { state: { doc: { toString(): string } } } } };
		const view = (el as unknown as { cmTile?: Tile }).cmTile?.root?.view;
		if (!view) throw new Error("no CodeMirror view on .cm-content");
		return view.state.doc.toString();
	});
}

async function newDoc(page: Page, markdown: string) {
	await page.getByRole("tab", { name: /源码/ }).click();
	await expect(content(page)).toBeVisible();
	await content(page).click();
	await page.keyboard.press("ControlOrMeta+a");
	await page.keyboard.press("Backspace");
	await expect.poll(() => sourceText(page)).toBe("");
	if (markdown) await page.keyboard.insertText(markdown);
	await expect.poll(() => sourceText(page)).toBe(markdown);
}

/** Put the caret at the end of the line containing `text`. */
async function caretAfter(page: Page, text: string) {
	await page.locator(".fo-md-source .cm-line", { hasText: text }).first().click();
	await page.keyboard.press("End");
}

test.beforeEach(async ({ page }) => {
	await page.goto("/");
	await clearStorage(page);
	await page.goto("/?virtualSource=1");
	await expect(page.locator(".fo-blocks .fo-blk").first()).toBeVisible();
});

test("small documents keep the textarea unless forced, and never load CodeMirror", async ({
	page,
}) => {
	const requests: string[] = [];
	page.on("request", (request) => requests.push(request.url()));
	await page.goto("/");
	await page.getByRole("tab", { name: /源码/ }).click();
	await expect(page.locator(".fo-md-source textarea")).toBeVisible();
	await page.getByRole("tab", { name: /双栏/ }).click();
	await expect(page.locator(".fo-split .fo-md-source textarea")).toBeVisible();
	expect(requests.some((url) => url.includes("SourceViews-"))).toBe(true);
	expect(requests.some((url) => url.includes("CmSource-"))).toBe(false);
	await expect(page.locator(".cm-editor")).toHaveCount(0);
});

test("typing updates the blocks; the store's undo and redo come back into the editor", async ({
	page,
}) => {
	await newDoc(page, "# Title\n\nfirst paragraph");
	await expect(page.locator("[data-source-editor='codemirror']")).toBeVisible();
	// Separate undo steps: the store merges source edits made in quick succession.
	await page.waitForTimeout(1000);
	await caretAfter(page, "first paragraph");
	await page.keyboard.type(" more");
	await page.getByRole("tab", { name: "所见即所得" }).click();
	await expect(page.locator(".fo-blk-heading")).toHaveText("Title");
	await expect(page.locator(".fo-blk-paragraph").first()).toHaveText("first paragraph more");

	await page.getByRole("tab", { name: /源码/ }).click();
	await caretAfter(page, "first paragraph more");
	await page.waitForTimeout(1000);
	await page.keyboard.press("ControlOrMeta+z");
	// Undo restores the blocks, so the text is their Markdown (final newline).
	await expect.poll(() => sourceText(page)).toBe("# Title\n\nfirst paragraph\n");
	await page.keyboard.press("ControlOrMeta+Shift+z");
	await expect.poll(() => sourceText(page)).toBe("# Title\n\nfirst paragraph more\n");
	// The caret is where the redo happened, so typing continues there.
	await page.keyboard.type("!");
	await expect.poll(() => sourceText(page)).toBe("# Title\n\nfirst paragraph more!\n");
});

test("toolbar commands edit the source and can be undone", async ({ page }) => {
	await newDoc(page, "plain words");
	await page.waitForTimeout(1000);
	await caretAfter(page, "plain words");
	await page.keyboard.press("Shift+Home");
	await page.getByRole("button", { name: /^粗体/ }).click();
	await expect.poll(() => sourceText(page)).toBe("**plain words**");
	await page.getByRole("button", { name: /^粗体/ }).click();
	await expect.poll(() => sourceText(page)).toBe("plain words");

	// Block type of the caret line, then undo restores it.
	await page.waitForTimeout(1000);
	await caretAfter(page, "plain words");
	await page.locator(".fo-format-toolbar .fo-type-select:visible").first().click();
	await page.locator(".fo-type-menu").getByText("一级标题").click();
	await expect.poll(() => sourceText(page)).toBe("# plain words");
	await content(page).focus();
	await page.keyboard.press("ControlOrMeta+z");
	// Undo restores the blocks, so the text is their Markdown (final newline).
	await expect.poll(() => sourceText(page)).toBe("plain words\n");
});

test("Enter continues lists and quotes, Tab indents and Shift+Tab outdents", async ({
	page,
}) => {
	await newDoc(page, "- one");
	await caretAfter(page, "- one");
	await page.keyboard.press("Enter");
	await page.keyboard.type("two");
	await expect.poll(() => sourceText(page)).toBe("- one\n- two");
	await page.keyboard.press("Enter");
	await page.keyboard.press("Enter"); // an empty item ends the list
	await page.keyboard.type("after");
	await expect.poll(() => sourceText(page)).toBe("- one\n- two\nafter");

	await page.keyboard.press("Enter");
	await page.keyboard.type("1. a");
	await page.keyboard.press("Enter");
	await page.keyboard.type("b");
	await expect.poll(() => sourceText(page)).toBe("- one\n- two\nafter\n1. a\n2. b");

	await page.keyboard.press("Home");
	await page.keyboard.press("Tab");
	await expect.poll(() => sourceText(page)).toBe("- one\n- two\nafter\n1. a\n  2. b");
	await page.keyboard.press("Shift+Tab");
	await expect.poll(() => sourceText(page)).toBe("- one\n- two\nafter\n1. a\n2. b");
	// Tab with a multi-line selection indents every line.
	await page.keyboard.press("ControlOrMeta+a");
	await page.keyboard.press("Tab");
	await expect.poll(() => sourceText(page)).toBe("  - one\n  - two\n  after\n  1. a\n  2. b");
	await expect(page.locator(".fo-md-source .cm-content")).toBeFocused();
});

test("highlighting uses the textarea's token classes", async ({ page }) => {
	await newDoc(page, "# Head **b**\n\n```js\nconst x = 1;\n```\n\n- [ ] task\n\nend");
	const source = page.locator(".fo-md-source");
	await expect(source.locator(".fo-tk-heading .fo-tk-punct").first()).toHaveText("#");
	await expect(source.locator(".fo-tk-heading .fo-tk-bold")).toHaveText("**b**");
	await expect(source.locator(".fo-tk-codeblock .fo-tk-keyword")).toHaveText("const");
	await expect(source.locator(".fo-tk-fence")).toHaveCount(2);
	await expect(source.locator(".fo-tk-task")).toHaveText("[ ] ");
	// Opening a fence turns the following lines into code as you type.
	await caretAfter(page, "- [ ] task");
	await page.keyboard.press("Enter");
	await page.keyboard.press("Backspace");
	await page.keyboard.press("Shift+Home");
	await page.keyboard.type("```");
	await expect(source.locator(".fo-tk-fence")).toHaveCount(3);
	await expect(source.locator(".fo-tk-codeblock", { hasText: "end" })).toHaveCount(1);
	await expect(source.locator(".fo-tk-list")).toHaveCount(1);
});

/** Composition over CDP, as e2e/ime-spike.spec.ts does it. */
async function compose(cdp: CDPSession, steps: string[], commit: string) {
	for (const text of steps) {
		await cdp.send("Input.imeSetComposition", {
			text,
			selectionStart: text.length,
			selectionEnd: text.length,
		});
	}
	await cdp.send("Input.insertText", { text: commit });
}

test("IME composition commits into the source and the blocks", async ({ page }) => {
	await newDoc(page, "# 标题\n\n段落");
	await caretAfter(page, "段落");
	const cdp = await page.context().newCDPSession(page);
	await compose(cdp, ["n", "ni", "ni h", "ni ha", "ni hao"], "你好");
	await expect.poll(() => sourceText(page)).toBe("# 标题\n\n段落你好");
	await page.keyboard.type("!");
	await expect.poll(() => sourceText(page)).toBe("# 标题\n\n段落你好!");
	await page.getByRole("tab", { name: "所见即所得" }).click();
	await expect(page.locator(".fo-blk-paragraph").first()).toHaveText("段落你好!");
});

/** A document long enough to scroll: `count` sections of a heading and paragraphs. */
function longDoc(count: number) {
	const parts: string[] = [];
	for (let i = 1; i <= count; i++) {
		parts.push(`## Section ${i}`);
		for (let p = 0; p < 3; p++)
			parts.push(`Paragraph ${i}.${p} with enough words to take a line or two of room in the pane.`);
	}
	return parts.join("\n\n");
}

async function scrollTop(locator: Locator) {
	return locator.evaluate((el) => el.scrollTop);
}

test("split view: scrolling and the caret stay in sync on both sides", async ({ page }) => {
	await newDoc(page, longDoc(60));
	await page.getByRole("tab", { name: /双栏/ }).click();
	const left = page.locator(".fo-split .fo-source-scroller");
	const right = page.locator(".fo-split .fo-editor-scroller");
	await expect(left.locator(".cm-content")).toBeVisible();
	await expect(left.locator(".cm-lineNumbers")).toHaveCount(0);

	// It opens where the source was: at the end of what was put in.
	const sectionAtTop = async (scroller: Locator, selector: string) =>
		scroller.evaluate((el, sel) => {
			const top = el.getBoundingClientRect().top;
			const items = Array.from(el.querySelectorAll(sel));
			const below = items.find(
				(e) => e.getBoundingClientRect().bottom > top + 8 && e.textContent?.trim(),
			);
			return Number(below?.textContent?.match(/(?:Section |Paragraph )(\d+)/)?.[1] ?? -1);
		}, selector);
	await expect.poll(() => sectionAtTop(right, ".fo-blk")).toBeGreaterThan(54);
	// Heights are measured as lines come into view: the sides settle after that.
	const apart = async () =>
		Math.abs((await sectionAtTop(left, ".cm-line")) - (await sectionAtTop(right, ".fo-blk")));
	await expect.poll(apart).toBeLessThanOrEqual(1);
	await left.hover();
	await page.mouse.wheel(0, -100_000);
	await expect.poll(() => scrollTop(left)).toBe(0);
	await expect.poll(() => scrollTop(right)).toBe(0);

	// Source caret → the matching block is marked on the right.
	await left.locator(".cm-line", { hasText: "## Section 2" }).first().click();
	await expect(right.locator(".fo-blk.fo-source-cursor")).toContainText("Section 2");

	// Caret in a block on the right → its lines are highlighted on the left.
	await right.locator(".fo-blk-heading", { hasText: /^Section 3$/ }).click();
	await expect(left.locator(".cm-line.fo-ln-active").first()).toContainText("Section 3");

	// Scroll the source: the blocks follow to the same section.
	await left.hover();
	await page.mouse.wheel(0, 4000);
	await expect.poll(() => scrollTop(right)).toBeGreaterThan(1500);
	await page.waitForTimeout(300);
	const leftSection = await sectionAtTop(left, ".cm-line");
	const rightSection = await sectionAtTop(right, ".fo-blk");
	expect(leftSection).toBeGreaterThan(5);
	expect(Math.abs(leftSection - rightSection)).toBeLessThanOrEqual(1);

	// Scroll the right side back to the top: the source follows.
	await right.hover();
	await page.mouse.wheel(0, -100_000);
	await expect.poll(() => scrollTop(left)).toBe(0);
});

test("outline jumps scroll the source to the heading", async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 800 });
	await newDoc(page, longDoc(60));
	const outline = page.locator(".fo-outline");
	await expect(outline).toBeVisible();
	await outline.getByRole("button", { name: "Section 50", exact: true }).click();
	const line = page.locator(".fo-source-scroller .cm-line", { hasText: "## Section 50" });
	await expect(line).toBeInViewport();
});

test("read-only: the source can be selected but not changed", async ({ page }) => {
	await page.goto("/?virtualSource=1&readOnly=1");
	await page.getByRole("tab", { name: /源码/ }).click();
	await expect(content(page)).toBeVisible();
	const before = await sourceText(page);
	expect(before.length).toBeGreaterThan(0);
	await page.locator(".fo-md-source .cm-line").first().click();
	await page.keyboard.type("xyz");
	await page.keyboard.press("Enter");
	await page.keyboard.press("Tab");
	await page.keyboard.press("ControlOrMeta+z");
	expect(await sourceText(page)).toBe(before);
	await expect(content(page)).toHaveAttribute("aria-label", "源码");
	await expect(content(page)).toHaveAttribute("aria-readonly", "true");
});
