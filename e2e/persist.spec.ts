import { expect, type Page, test } from "@playwright/test";
import type { Block } from "../packages/folio/src/model/types";
import type { FolioAPI } from "../packages/folio/src/options";

declare global {
	interface Window {
		__persistEditor: FolioAPI;
	}
}

async function readDemoApi(page: Page) {
	await expect(page.locator(".app-editor .fo-save-state")).toBeVisible({
		timeout: 60_000,
	});
	await page.evaluate(() => {
		// The normal demo keeps its onReady handle private. Find its existing
		// runtime provider so the test can use the real editor with autosave on.
		type Fiber = {
			return: Fiber | null;
			memoizedProps?: { value?: { api?: FolioAPI } };
		};
		const root = document.querySelector(".app-editor");
		const fiberKey = Object.keys(root ?? {}).find((key) =>
			key.startsWith("__reactFiber$"),
		);
		if (root && fiberKey) {
			let fiber = (root as unknown as Record<string, Fiber>)[fiberKey];
			while (fiber) {
				const api = fiber.memoizedProps?.value?.api;
				if (api?.root === root && typeof api.setBlocks === "function") {
					window.__persistEditor = api;
					return;
				}
				if (!fiber.return) break;
				fiber = fiber.return;
			}
		}
		throw new Error("Could not find the demo editor's Folio runtime provider");
	});
}

test("restores 100,000 blocks and autosaves a one-block edit within 10 ms of main-thread CPU time", async ({ page }) => {
	test.setTimeout(120_000);
	const count = 100_000;
	const editedText = "One block changed";
	const saveState = page.locator(".app-editor .fo-save-state");

	await page.goto("/");
	await readDemoApi(page);
	await page.evaluate((size) => {
		const blocks = Array.from({ length: size }, (_, index): Block => ({
			id: `persist-${index}`,
			type: index === 0 ? "heading" : "paragraph",
			props: index === 0 ? { level: 1 } : {},
			content: [{ text: `Block ${index}` }],
		}));
		window.__persistEditor.setBlocks(blocks, { history: false });
	}, count);
	await expect(saveState).toHaveClass(/\bsaving\b/);
	await expect(saveState).toHaveClass(/\bsaved\b/, { timeout: 60_000 });

	await page.reload();
	await readDemoApi(page);
	const restored = await page.evaluate(() => {
		const blocks = window.__persistEditor.getBlocks();
		return {
			length: blocks.length,
			firstMismatch: blocks.findIndex((block, index) =>
				block.id !== `persist-${index}` ||
				block.type !== (index === 0 ? "heading" : "paragraph") ||
				block.content?.[0]?.text !== `Block ${index}`,
			),
			mode: window.__persistEditor.getMode(),
			legacy: localStorage.getItem("folio:doc:v1"),
		};
	});
	expect(restored).toEqual({
		length: count,
		firstMismatch: -1,
		mode: "wysiwyg",
		legacy: null,
	});

	const cdp = await page.context().newCDPSession(page);
	await cdp.send("Performance.enable", { timeDomain: "threadTicks" });
	async function mainThreadSeconds() {
		const { metrics } = await cdp.send("Performance.getMetrics");
		const taskDuration = metrics.find(({ name }) => name === "TaskDuration");
		if (!taskDuration) throw new Error("Chromium did not report TaskDuration");
		return taskDuration.value;
	}
	try {
		await page.evaluate((text) => {
			window.__persistEditor.store.update("persist-1", (block) => ({
				...block,
				content: [{ text }],
			}));
		}, editedText);
		await expect(saveState).toHaveClass(/\bsaving\b/);
		// Begin after the edit and measure CPU work through the committed save.
		// Thread ticks exclude the debounce and time waiting on IndexedDB.
		const before = await mainThreadSeconds();
		const completed = await saveState.evaluate((element) => {
			if (!element.classList.contains("saving")) {
				throw new Error("Autosave completed before timing could start");
			}
			return new Promise<string>((resolve) => {
				const observer = new MutationObserver(() => {
					if (element.classList.contains("saving")) return;
					observer.disconnect();
					resolve(element.className);
				});
				observer.observe(element, {
					attributes: true,
					attributeFilter: ["class"],
				});
			});
		});
		const durationMs = (await mainThreadSeconds() - before) * 1000;
		expect(completed).toMatch(/\bsaved\b/);
		expect(durationMs, "main-thread CPU time during autosave").toBeLessThan(10);
		console.log(`One-block autosave main-thread CPU time: ${durationMs.toFixed(2)} ms`);
	} finally {
		await cdp.detach();
	}

	await page.reload();
	await readDemoApi(page);
	expect(
		await page.evaluate(() => {
			const blocks = window.__persistEditor.getBlocks();
			return {
				length: blocks.length,
				text: blocks[1]?.content?.[0]?.text,
				legacy: localStorage.getItem("folio:doc:v1"),
			};
		}),
	).toEqual({ length: count, text: editedText, legacy: null });
});
