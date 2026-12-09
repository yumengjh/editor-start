import { expect, test } from "@playwright/test";
import type {} from "../packages/folio/bench/types";

const term = "Zebraquartz731";

test("finds text across marks in an unmounted block and reveals it", async ({
	page,
}) => {
	await page.goto("/?bench=10000");
	await page.waitForFunction(
		() => window.__folioBench?.editor.getBlocks().length === 10_000,
	);
	const id = await page.evaluate((query) => {
		const editor = window.__folioBench?.editor;
		if (!editor) throw new Error("Missing benchmark editor");
		const blocks = editor.getBlocks().slice();
		const index = blocks.length - 30;
		const id = blocks[index].id;
		blocks[index] = {
			id,
			type: "paragraph",
			props: {},
			content: [
				{ text: query.slice(0, 5), marks: { bold: true } },
				{ text: query.slice(5) },
			],
		};
		editor.setBlocks(blocks, { history: false });
		return id;
	}, term);
	const match = page.locator(`[data-block-id="${id}"] [data-rich]`);
	await expect(match).toHaveCount(0);

	await page
		.locator(".fo-editor-scroller [data-rich][contenteditable='true']")
		.first()
		.focus();
	await page.keyboard.press("ControlOrMeta+f");
	const find = page.locator(".fo-find");
	const input = find.getByRole("searchbox");
	await expect(input).toBeFocused();
	await expect(match).toHaveCount(0);
	await input.fill(term.toLowerCase());
	await expect(find.getByRole("status")).toHaveText("1 / 1");
	await expect(match).toHaveText(term);
	await expect(match).toBeInViewport();
	await expect
		.poll(() =>
			page.evaluate(() => {
				const highlight = CSS.highlights.get("fo-find-current");
				return Array.from(highlight ?? [], (range) => range.toString());
			}),
		)
		.toEqual([term]);

	await page.keyboard.press("Escape");
	await expect(find).toHaveCount(0);
	expect(await page.evaluate(() => CSS.highlights.has("fo-find-current"))).toBe(false);
});

test("keeps a revealed match visible after an earlier image loads", async ({ page }) => {
	let releaseImage = () => {};
	const imageReady = new Promise<void>((resolve) => {
		releaseImage = resolve;
	});
	await page.route("**/find-delayed-image.svg", async (route) => {
		await imageReady;
		await route.fulfill({
			contentType: "image/svg+xml",
			body: '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="1000"/>',
		});
	});
	const match = page.locator('[data-block-id="late-match"] [data-rich]');
	const image = page.locator('[data-block-id="late-image"] img');
	try {
		await page.goto("/?bench=100&load=manual&virtualize=1");
		await page.waitForFunction(() => Boolean(window.__folioBench));
		await page.evaluate((query) => {
			const blocks = Array.from({ length: 100 }, (_, index) => ({
				id: `before-image-${index}`,
				type: "paragraph",
				props: {},
				content: [{ text: `Paragraph ${index}` }],
			}));
			blocks[70] = {
				id: "late-image",
				type: "image",
				props: { src: "/find-delayed-image.svg" },
				content: [],
			};
			blocks[72] = {
				id: "late-match",
				type: "paragraph",
				props: {},
				content: [{ text: query }],
			};
			window.__folioBench!.editor.setBlocks(blocks, { history: false });
		}, term);
		await expect(match).toHaveCount(0);
		await page.locator('[data-block-id="before-image-0"] [data-rich]').focus();
		await page.keyboard.press("ControlOrMeta+f");
		await page.locator(".fo-find").getByRole("searchbox").fill(term);
		await expect(match).toBeInViewport();
		await expect(image).toHaveJSProperty("complete", false);
	} finally {
		releaseImage();
	}
	await expect
		.poll(() => image.evaluate((element) => element.getBoundingClientRect().height))
		.toBeGreaterThan(600);
	await expect(match).toBeInViewport();
});

test("reveals a match at the end of a tall virtual row", async ({ page }) => {
	await page.goto("/?bench=80&load=manual&virtualize=1");
	await page.waitForFunction(() => Boolean(window.__folioBench));
	await page.evaluate((query) => {
		const blocks = Array.from({ length: 79 }, (_, index) => ({
			id: `filler-${index}`,
			type: "paragraph",
			props: {},
			content: [{ text: `Paragraph ${index}` }],
		}));
		blocks.push({
			id: "tall-match",
			type: "paragraph",
			props: {},
			content: [{ text: `${"A line of text\n".repeat(80)}${query}` }],
		});
		window.__folioBench!.editor.setBlocks(blocks, { history: false });
	}, term);
	await expect(page.locator('[data-block-id="tall-match"]')).toHaveCount(0);
	await page.locator('[data-block-id="filler-0"] [data-rich]').focus();
	await page.keyboard.press("ControlOrMeta+f");
	await page.locator(".fo-find").getByRole("searchbox").fill(term);
	await expect
		.poll(() =>
			page.evaluate(() => {
				const range = Array.from(CSS.highlights.get("fo-find-current") ?? [])[0];
				if (!(range instanceof Range)) return null;
				const rect = range.getBoundingClientRect();
				const viewport = document
					.querySelector(".fo-editor-scroller")!
					.getBoundingClientRect();
				return rect.top >= viewport.top && rect.bottom <= viewport.bottom
					? range.toString()
					: null;
			}),
		)
		.toBe(term);
});

test("cycles through schema text and refreshes matches after an edit", async ({
	page,
}) => {
	await page.goto("/?bench=10&load=manual");
	await page.waitForFunction(() => Boolean(window.__folioBench));
	await page.evaluate((query) => {
		const editor = window.__folioBench?.editor;
		if (!editor) throw new Error("Missing benchmark editor");
		editor.setBlocks(
			[
				{
					id: "find-heading",
					type: "heading",
					props: { level: 1 },
					content: [{ text: query }],
				},
				{
					id: "find-code",
					type: "code",
					props: { language: "", code: `// comment\n${query}` },
				},
				{
					id: "find-table",
					type: "table",
					props: { rows: [[[{ text: query }]]], align: [null] },
				},
			],
			{ history: false },
		);
	}, term);

	const heading = page.locator('[data-block-id="find-heading"] [data-rich]');
	await heading.focus();
	await page.keyboard.press("ControlOrMeta+f");
	const find = page.locator(".fo-find");
	const input = find.getByRole("searchbox");
	const count = find.getByRole("status");
	await input.fill(term);
	await expect(count).toHaveText("1 / 3");
	await page.keyboard.press("Shift+Enter");
	await expect(count).toHaveText("3 / 3");
	await page.keyboard.press("Enter");
	await page.keyboard.press("Enter");
	await expect(count).toHaveText("2 / 3");

	await heading.fill("Updated heading");
	await expect(count).toHaveText("1 / 2");
	await expect(heading).toBeFocused();
	await expect
		.poll(() =>
			page.evaluate(() => {
				const highlight = CSS.highlights.get("fo-find-current");
				const range = Array.from(highlight ?? [])[0];
				return range?.startContainer.parentElement
					?.closest("[data-block-id]")
					?.getAttribute("data-block-id");
			}),
		)
		.toBe("find-code");
});
