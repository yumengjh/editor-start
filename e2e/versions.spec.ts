/**
 * Version history: automatic and named versions, the comparison view,
 * restoring a whole version or one block, and versions kept in IndexedDB.
 *
 * The 100k-block measurements at the end are opt-in:
 *   FOLIO_VERSIONS_PERF=1 E2E_PORT=4183 playwright test e2e/versions.spec.ts -g "100k"
 * One measures the comparison alone (the editor's page is not rendered under
 * the overlay) and asserts the targets; the other measures it over the
 * editor's own rendering of the document, in FOLIO_VERSIONS_PERF_MODE
 * (default "source"), and only reports. FOLIO_VERSIONS_PERF_BLOCKS sets the
 * size.
 */
import { expect, type Page, test } from "@playwright/test";

const BASE =
	"# Title\n\nAlpha paragraph\n\nBeta paragraph\n\nGamma paragraph\n";
const MOD = process.platform === "darwin" ? "Meta" : "Control";

/** The demo page with no saved document and no versions. */
async function freshEditor(page: Page) {
	await page.goto("/");
	await page.evaluate(async () => {
		window.localStorage.clear();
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

interface PerfResult {
	blocks: number;
	mode: string;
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
	{ mode, hideEditor }: { mode: string; hideEditor: boolean },
): Promise<PerfResult> {
	const size = Number(process.env.FOLIO_VERSIONS_PERF_BLOCKS ?? 100_000);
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

	test("opens the comparison in under a second and scrolls it smoothly", async ({
		page,
	}) => {
		const result = await measureVersions(page, {
			mode: "source",
			hideEditor: true,
		});
		expect(result.firstOpenMs).toBeLessThan(1000);
		expect(result.reopenMs).toBeLessThan(1000);
		expect(result.scroll.p95).toBeLessThan(34);
	});

	test("reports the comparison over the editor's own rendering", async ({
		page,
	}) => {
		await measureVersions(page, {
			mode: process.env.FOLIO_VERSIONS_PERF_MODE ?? "source",
			hideEditor: false,
		});
	});
});
