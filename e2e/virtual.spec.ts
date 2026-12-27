import { expect, type Page, test } from "@playwright/test";
import type {} from "../packages/folio/bench/types";

const SIZE = 10_000;
const SCROLLER = ".fo-editor-scroller";
const ROW = ".fo-blocks-virtual [data-virtual-index]";

const rows = (page: Page) => page.locator(ROW);
const row = (page: Page, index: number) => page.locator(`${ROW}[data-virtual-index="${index}"]`);
const block = (page: Page, id: string) => page.locator(`[data-block-id="${id}"]`);

async function openBench(page: Page) {
	await page.goto(`/?bench=${SIZE}`);
	await page.waitForFunction(() => window.__folioBench?.status === "ready");
	await expect(row(page, 0)).toHaveAttribute("aria-setsize", String(SIZE));
}

async function scrollBox(page: Page) {
	const box = await page.locator(SCROLLER).boundingBox();
	if (!box) throw new Error("The editor scroller is missing");
	return box;
}

async function wheel(page: Page, delta: number) {
	const box = await scrollBox(page);
	await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
	await page.mouse.wheel(0, delta);
}

async function scrollTop(page: Page) {
	return page.locator(SCROLLER).evaluate((element) => element.scrollTop);
}

test("windows a 10,000-block document at both scroll extremes", async ({ page }) => {
	await openBench(page);
	await expect(row(page, 0)).toBeInViewport();
	await expect(row(page, SIZE - 1)).toHaveCount(0);
	await wheel(page, 2_500_000);
	await expect(row(page, SIZE - 1)).toBeInViewport();
	await expect(row(page, SIZE - 1)).toHaveAttribute("aria-posinset", String(SIZE));
	await expect(row(page, 0)).toHaveCount(0);
	expect(await rows(page).count()).toBeLessThan(200);

	await wheel(page, -2_500_000);
	await expect(row(page, 0)).toBeInViewport();
	await expect(row(page, SIZE - 1)).toHaveCount(0);
	expect(await rows(page).count()).toBeLessThan(200);
});


test("a jump far away stays where it went", async ({ page }) => {
	await openBench(page);
	// No row is kept from one place to the next. Safari went to the top.
	for (const share of [0.5, 0.2, 0.8]) {
		const { asked, got } = await page.locator(SCROLLER).evaluate(async (element, part) => {
			const asked = Math.round(element.scrollHeight * part);
			element.scrollTo({ top: asked, behavior: "instant" });
			for (let i = 0; i < 20; i++) await new Promise(requestAnimationFrame);
			return { asked, got: element.scrollTop };
		}, share);
		expect(Math.abs(got - asked)).toBeLessThan(asked * 0.1);
	}
	// What held the height meanwhile is gone again.
	await expect(page.locator(".fo-blocks-virtual > ul")).toHaveCSS("min-height", /^(0px|auto)$/);
});

test("explicitly disabling virtualization renders all rows above the auto threshold", async ({ page }) => {
	await page.goto("/?bench=301&virtualize=0");
	await expect(page.locator(".fo-blocks > .fo-blk")).toHaveCount(301);
	await expect(rows(page)).toHaveCount(0);
});

test("ArrowDown mounts the unrendered sibling and moves its caret", async ({ page }) => {
	await openBench(page);
	const ids = await page.evaluate(() => {
		const editor = window.__folioBench!.editor;
		const blocks = editor.getBlocks();
		const index = blocks.findIndex((block, i) => block.content?.length && blocks[i + 1]?.content?.length);
		const from = blocks[index].id;
		editor.store.focus(from, "end");
		return { from, to: blocks[index + 1].id };
	});
	const source = block(page, ids.from).locator("[data-rich]");
	const target = block(page, ids.to).locator("[data-rich]");
	await expect(source).toBeFocused();
	await wheel(page, 2_500_000);
	await expect(row(page, SIZE - 1)).toBeInViewport();
	await expect(source).toBeFocused();
	await expect(target).toHaveCount(0);

	await page.keyboard.press("ArrowDown");
	await expect(target).toBeFocused();
	await expect(target).toBeInViewport();
});

test("drag selection crosses a spacer and keeps both endpoints mounted", async ({ page }) => {
	await openBench(page);
	const first = row(page, 0).locator("[data-rich]");
	const box = await first.boundingBox();
	if (!box) throw new Error("The first block is missing");
	const x = box.x + 10;
	const y = box.y + box.height / 2;
	// A drag from text is a cross-block text selection (e2e/selection.spec.ts).
	const end = () => page.evaluate(() => window.__folioBench!.editor.store.textRange()?.endIndex ?? 0);
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x, y + 150, { steps: 6 });
	await expect.poll(end).toBeGreaterThan(0);
	await page.mouse.wheel(0, 100_000);
	await expect.poll(end).toBeGreaterThan(500);
	await page.mouse.up();

	const selected = await page.evaluate(() => {
		const { store } = window.__folioBench!.editor;
		const range = store.textRange()!;
		return {
			first: range.start.blockId,
			last: range.end.blockId,
			documentStart: store.state.blocks[0].id,
		};
	});
	expect(selected.first).toBe(selected.documentStart);
	await expect(block(page, selected.first)).toHaveCount(1);
	await expect(block(page, selected.last)).toHaveCount(1);
	expect(await rows(page).count()).toBeLessThan(200);
});

test("drag reorder autoscrolls past the original mounted window", async ({ page }) => {
	await openBench(page);
	const first = row(page, 0).locator(".fo-blk");
	const id = await first.getAttribute("data-block-id");
	const initialEnd = Number(await rows(page).last().getAttribute("data-virtual-index"));
	await first.hover();
	const grip = await first.locator(".fo-grip").boundingBox();
	if (!id || !grip) throw new Error("The first drag handle is missing");
	const port = await scrollBox(page);
	const x = grip.x + grip.width / 2;
	await page.mouse.move(x, grip.y + grip.height / 2);
	await page.mouse.down();
	await page.mouse.move(x, port.y + port.height - 2, { steps: 8 });
	await expect.poll(() => scrollTop(page), { timeout: 10_000 }).toBeGreaterThan(port.height * 3);
	await expect(block(page, id)).toHaveAttribute("data-drag-lift", "");
	await page.mouse.up();

	await expect.poll(() => page.evaluate((id) => window.__folioBench!.editor.store.indexOf(id), id)).toBeGreaterThan(initialEnd);
	await expect(page.locator(".fo-blocks[data-sorting]")).toHaveCount(0);
});

test("a jump into a long numbered list restores and updates nested ordinals", async ({ page }) => {
	await page.goto(`/?bench=${SIZE}&load=manual`);
	await page.waitForFunction(() => Boolean(window.__folioBench));
	await page.evaluate((count) => {
		window.__folioBench!.editor.setBlocks(Array.from({ length: count }, (_, index) => ({
			id: `numbered-${index}`,
			type: index % 4 === 3 ? "bulleted" : "numbered",
			props: { indent: [0, 1, 1, 2][index % 4], start: index === 0 ? 7 : index % 4 === 1 ? 3 : undefined },
			content: [{ text: `List item ${index}` }],
		})), { history: false });
	}, SIZE);
	await expect(row(page, 0)).toHaveAttribute("aria-posinset", "1");
	const middle = block(page, "numbered-8000");
	await expect(middle).toHaveCount(0);
	await page.evaluate(() => window.__folioBench!.editor.store.scrollToBlock("numbered-8000", "center"));
	await expect(middle).toBeInViewport();
	await expect(middle.locator(".fo-marker.num")).toHaveText("2007.");
	await expect(block(page, "numbered-8001").locator(".fo-marker.num")).toHaveText("3.");
	await expect(block(page, "numbered-8002").locator(".fo-marker.num")).toHaveText("4.");

	await page.evaluate(() => window.__folioBench!.editor.store.updateProps("numbered-0", { start: 10 }));
	await expect(middle.locator(".fo-marker.num")).toHaveText("2010.");
	await expect(block(page, "numbered-8002").locator(".fo-marker.num")).toHaveText("4.");

	await page.evaluate(() => window.__folioBench!.editor.store.splice(7997, 0, [{
		id: "list-break",
		type: "paragraph",
		props: {},
		content: [{ text: "Break the numbering sequence" }],
	}]));
	await expect(middle.locator(".fo-marker.num")).toHaveText("1.");
	await expect(block(page, "numbered-8002").locator(".fo-marker.num")).toHaveText("4.");
});

test("a live IME composition survives scrolling its block offscreen", async ({ page, browserName }) => {
	test.skip(browserName !== "chromium", "typing with an IME needs CDP");
	await openBench(page);
	const first = row(page, 0).locator("[data-rich]");
	// Place the caret without starting Chromium's native End-key scroll.
	await page.evaluate(() => {
		const { store } = window.__folioBench!.editor;
		store.focus(store.blockTree.idAt(0), "end");
	});
	await expect(first).toBeFocused();
	const cdp = await page.context().newCDPSession(page);
	await cdp.send("Input.imeSetComposition", { text: "ni", selectionStart: 2, selectionEnd: 2 });
	await expect(first).toContainText("ni");
	await page.evaluate(() => {
		const { store } = window.__folioBench!.editor;
		const tree = store.blockTree;
		store.scrollToBlock(tree.idAt(tree.size - 1), "end");
	});
	await expect(row(page, SIZE - 1)).toBeInViewport();
	await expect(first).not.toBeInViewport();
	await expect(first).toBeFocused();
	await expect(first).toContainText("ni");

	await cdp.send("Input.insertText", { text: "你" });
	await expect(first).toContainText("你");
	await expect.poll(() => page.evaluate(() => window.__folioBench!.editor.getBlocks()[0].content?.map((run) => run.text).join(""))).toContain("你");
	await page.locator(".fo-block-list").focus();
	await wheel(page, 2_500_000);
	await expect(first).toHaveCount(0);
});

test("forced virtualization keeps Markdown editing and the block menu working", async ({ page }) => {
	await page.goto("/?bench=4&load=manual&virtualize=1");
	await row(page, 0).locator("[data-rich]").click();
	await page.keyboard.type("# Title");
	await page.keyboard.press("Enter");
	await page.keyboard.type("- item **bold** ");
	await expect(page.locator(".fo-blk-bulleted strong")).toHaveText("bold");
	const item = row(page, 1).locator(".fo-blk");
	await item.hover();
	await item.locator(".fo-grip").click();
	await page.getByRole("menuitem", { name: "在下方添加" }).click();
	await page.getByRole("menuitem", { name: "二级标题" }).click();
	await page.keyboard.type("Next section");
	await expect(row(page, 2).locator(".fo-blk-heading")).toHaveText("Next section");
	await page.getByRole("tab", { name: /双栏/ }).click();
	const source = page.locator(".fo-split .fo-md-source textarea");
	await expect(source).toHaveValue(/# Title\n\n- item \*\*bold\*\*\s*\n\n## Next section/);
});

test("forced virtualization moves a list item together with its child", async ({ page }) => {
	await page.goto("/?bench=4&load=manual&virtualize=1");
	await page.getByRole("tab", { name: /源码/ }).click();
	const source = page.locator(".fo-md-source textarea");
	await source.fill("- a\n  - a1\n- b\n\nend\n");
	await page.getByRole("tab", { name: /所见即所得/ }).click();
	const first = row(page, 0).locator(".fo-blk");
	await expect(first).toContainText("a");
	await first.hover();
	const grip = await first.locator(".fo-grip").boundingBox();
	const target = await row(page, 2).boundingBox();
	if (!grip || !target) throw new Error("The list drag source or target is missing");
	const x = grip.x + grip.width / 2;
	await page.mouse.move(x, grip.y + grip.height / 2);
	await page.mouse.down();
	await page.mouse.move(x, target.y + target.height - 2, { steps: 8 });
	await page.mouse.up();
	await page.getByRole("tab", { name: /源码/ }).click();
	await expect(source).toHaveValue("- b\n- a\n  - a1\n\nend\n");
});

test("forced virtualization handles Page keys and modified Home and End", async ({ page }) => {
	await page.goto("/?bench=400&load=manual&virtualize=1");
	await page.waitForFunction(() => Boolean(window.__folioBench));
	await page.evaluate(() => {
		window.__folioBench!.editor.setBlocks(Array.from({ length: 400 }, (_, index) => ({
			id: `line-${index}`,
			type: "paragraph",
			props: {},
			content: [{ text: `Line ${index}` }],
		})), { history: false });
	});
	await row(page, 0).locator("[data-rich]").click();
	await page.keyboard.press("PageDown");
	const focused = page.locator(`${ROW} [data-rich]:focus`);
	await expect(focused).toBeInViewport();
	const afterDown = await focused.evaluate((element) => Number(element.closest("[data-virtual-index]")?.getAttribute("data-virtual-index")));
	expect(afterDown).toBeGreaterThan(0);
	await page.keyboard.press("PageUp");
	await expect.poll(() => focused.evaluate((element) => Number(element.closest("[data-virtual-index]")?.getAttribute("data-virtual-index")))).toBeLessThan(afterDown);
	await page.keyboard.press("ControlOrMeta+End");
	await expect(row(page, 399).locator("[data-rich]")).toBeFocused();
	await expect(row(page, 399)).toBeInViewport();
	await page.keyboard.press("ControlOrMeta+Home");
	await expect(row(page, 0).locator("[data-rich]")).toBeFocused();
	await expect(row(page, 0)).toBeInViewport();
});

test("an outline jump mounts and highlights a distant heading", async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 800 });
	await openBench(page);
	const target = await page.evaluate(() => {
		const headings = window.__folioBench!.editor.store.getOutline();
		const index = headings.length - 4;
		return { index, id: headings[index].id };
	});
	const button = page.locator(".fo-outline .fo-heading").nth(target.index);
	const heading = block(page, target.id);
	await expect(heading).toHaveCount(0);
	await button.click();
	await expect(heading).toBeInViewport();
	await expect(button).toHaveClass(/\bon\b/);
	await expect(heading.locator("[data-rich]")).toBeFocused();
});
