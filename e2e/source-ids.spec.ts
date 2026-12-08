import { expect, type Locator, type Page, test } from "@playwright/test";

const blocks = (page: Page) => page.locator(".fo-blocks [data-block-id]");
const source = (page: Page) => page.locator(".fo-md-source textarea");
const blockIds = (page: Page) =>
	blocks(page).evaluateAll((nodes) =>
		nodes.map((node) => node.getAttribute("data-block-id")),
	);

async function loadDocument(page: Page, markdown: string, count: number) {
	await page.goto("/?bench=1&load=manual");
	await page.waitForFunction(() => window.__folioBench?.editor);
	await page.evaluate((value) => {
		window.__folioBench!.editor.setMarkdown(value, { history: false });
	}, markdown);
	await expect(blocks(page)).toHaveCount(count);
	return blockIds(page);
}

async function selectSource(input: Locator, from: number, to = from) {
	await input.evaluate(
		(element: HTMLTextAreaElement, [start, end]) => {
			element.focus();
			element.setSelectionRange(start, end);
		},
		[from, to] as const,
	);
}

test("source edits preserve neighboring block IDs", async ({ page }) => {
	const original = "# Existing heading\n\nAlpha\n\nBeta\n\nBeta\n\nGamma\n";
	const ids = await loadDocument(page, original, 5);
	await page.getByRole("tab", { name: /双栏/ }).click();
	const input = source(page);
	await expect(input).toHaveValue(original);

	const heading = "# Inserted heading\n\n";
	await selectSource(input, 0);
	await page.keyboard.insertText(heading);
	await expect(input).toHaveValue(heading + original);
	await expect(blocks(page).first()).toContainText("Inserted heading");
	await expect(blocks(page)).toHaveCount(6);
	const [headingId, ...remaining] = await blockIds(page);
	expect(ids).not.toContain(headingId);
	expect(remaining).toEqual(ids);

	const withHeading = heading + original;
	const middle = withHeading.indexOf("Beta");
	const insert = "New paragraph\n\n";
	await selectSource(input, middle);
	await page.keyboard.insertText(insert);
	await expect(blocks(page)).toHaveCount(7);
	const insertedIds = await blockIds(page);
	const paragraphId = insertedIds[3];
	expect([headingId, ...ids]).not.toContain(paragraphId);
	expect(insertedIds).toEqual([
		headingId,
		...ids.slice(0, 2),
		paragraphId,
		...ids.slice(2),
	]);

	const inserted = withHeading.slice(0, middle) + insert + withHeading.slice(middle);
	const revised = inserted.replace("New paragraph", "Revised paragraph");
	await selectSource(input, middle, middle + "New".length);
	await page.keyboard.insertText("Revised");
	await expect(input).toHaveValue(revised);
	await expect(blocks(page).nth(3)).toContainText("Revised paragraph");
	expect(await blockIds(page)).toEqual(insertedIds);

	// The second identical paragraph must keep its ID when the first is deleted.
	const firstBeta = revised.indexOf("Beta");
	const afterBeta = firstBeta + "Beta\n\n".length;
	await selectSource(input, firstBeta, afterBeta);
	await input.press("Backspace");
	await expect(input).toHaveValue(
		revised.slice(0, firstBeta) + revised.slice(afterBeta),
	);
	await expect(blocks(page)).toHaveCount(6);
	expect(await blockIds(page)).toEqual([
		headingId,
		ids[0],
		ids[1],
		paragraphId,
		ids[3],
		ids[4],
	]);
});

test("source stays editable after clearing the document", async ({ page }) => {
	await loadDocument(page, "# Original\n\nText\n", 2);
	await page.getByRole("tab", { name: /双栏/ }).click();
	const input = source(page);
	await input.fill("");
	await expect(blocks(page)).toHaveCount(1);
	await input.fill("\n\n");
	await expect(input).toHaveValue("\n\n");
	await input.fill("# New document\n");
	await expect(blocks(page)).toHaveCount(1);
	await expect(blocks(page).first()).toContainText("New document");
});

const anchor = "# Before the fence\n\n";
const tail = `${Array.from({ length: 220 }, (_, i) => `Paragraph ${i + 1}`).join(
	"\n\n",
)}\n`;
const longDocument = anchor + tail;
const opening = "```text\nexample\n";
const openDraft = anchor + opening + tail;

test("closing a deferred fence keeps the blocks below it", async ({ page }) => {
	const ids = await loadDocument(page, longDocument, 221);
	await page.getByRole("tab", { name: /双栏/ }).click();
	const input = source(page);
	await selectSource(input, anchor.length);
	await page.keyboard.insertText(opening);
	await expect(input).toHaveValue(openDraft);
	expect(await blockIds(page)).toEqual(ids);
	await expect(page.locator(".fo-blk-code")).toHaveCount(0);

	await page.getByRole("tab", { name: /源码/ }).click();
	await expect(input).toHaveValue(openDraft);
	await page.getByRole("tab", { name: /双栏/ }).click();
	await selectSource(input, anchor.length + opening.length);
	const closing = "```\n\n";
	await page.keyboard.insertText(closing);
	await expect(input).toHaveValue(anchor + opening + closing + tail);
	await expect(page.locator(".fo-blk-code textarea")).toHaveValue("example");
	await expect(blocks(page)).toHaveCount(222);
	const [first, code, ...rest] = await blockIds(page);
	expect(ids).not.toContain(code);
	expect([first, ...rest]).toEqual(ids);
});

for (const exit of ["API", "keyboard"] as const) {
	test(`leaving a deferred fence via ${exit} commits it in one undo step`, async ({
		page,
	}) => {
		const ids = await loadDocument(page, longDocument, 221);
		await page
			.getByRole("tab", { name: exit === "API" ? /源码/ : /双栏/ })
			.click();
		const input = source(page);
		await selectSource(input, anchor.length);
		await page.keyboard.insertText(opening);
		await expect(input).toHaveValue(openDraft);
		expect(
			await page.evaluate(() => window.__folioBench!.editor.getMarkdown()),
		).toBe(longDocument);

		if (exit === "API") {
			await page.evaluate(() => window.__folioBench!.editor.setMode("wysiwyg"));
		} else {
			await input.press("Control+Shift+Digit1");
		}
		await expect(input).toHaveCount(0);
		await expect(page.locator(".fo-blk-code textarea")).toHaveValue(
			`example\n${tail}`,
		);
		await expect(blocks(page)).toHaveCount(2);
		expect((await blockIds(page))[0]).toBe(ids[0]);
		expect(
			await page.evaluate(() => window.__folioBench!.editor.getMarkdown()),
		).toBe(openDraft);

		await page.evaluate(() => window.__folioBench!.editor.undo());
		await expect(blocks(page)).toHaveCount(221);
		expect(await blockIds(page)).toEqual(ids);
		await page.evaluate(() => window.__folioBench!.editor.redo());
		await expect(blocks(page)).toHaveCount(2);
		await expect(page.locator(".fo-blk-code textarea")).toHaveValue(
			`example\n${tail}`,
		);
	});
}

test("a source load supersedes a deferred textarea draft", async ({ page }) => {
	const ids = await loadDocument(page, longDocument, 221);
	await page.getByRole("tab", { name: /双栏/ }).click();
	const input = source(page);
	await selectSource(input, anchor.length);
	await page.keyboard.insertText(opening);
	await expect(input).toHaveValue(openDraft);

	const replacement = `${anchor}~~~text\nreplacement\n${tail}`;
	await page.evaluate((markdown) => {
		window.__folioBench!.editor.store.setFromSource(markdown, "load");
	}, replacement);
	await expect(input).toHaveValue(replacement);
	await expect(page.locator(".fo-blk-code textarea")).toHaveValue(
		`replacement\n${tail}`,
	);
	await page.getByRole("tab", { name: /所见即所得/ }).click();
	await expect(blocks(page)).toHaveCount(2);
	expect((await blockIds(page))[0]).toBe(ids[0]);
	expect(
		await page.evaluate(() => window.__folioBench!.editor.getMarkdown()),
	).toBe(replacement);

	await page.evaluate(() => window.__folioBench!.editor.undo());
	await expect(blocks(page)).toHaveCount(221);
	expect(await blockIds(page)).toEqual(ids);
});
