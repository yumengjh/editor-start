import { expect, type Page, test } from "@playwright/test";
import type { Block } from "../packages/folio/src/model/types";
import type { FolioAPI } from "../packages/folio/src/options";

const count = 100_000;
const editedText = "One block changed";
const draftDatabase = "folio:doc:v1";

declare global {
	interface Window {
		__persistEditor: FolioAPI;
		__draftWrites: {
			count: number;
			first?: { method: string; store: string; key: unknown };
		};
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

async function openLargeDraft(page: Page) {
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
	return saveState;
}

function inspectDraft(page: Page, secondBlockText: string) {
	return page.evaluate(({ secondBlockText, draftDatabase }) => {
		const blocks = window.__persistEditor.getBlocks();
		return {
			length: blocks.length,
			firstMismatch: blocks.findIndex((block, index) =>
				block.id !== `persist-${index}` ||
				block.type !== (index === 0 ? "heading" : "paragraph") ||
				block.content?.[0]?.text !== (index === 1 ? secondBlockText : `Block ${index}`),
			),
			mode: window.__persistEditor.getMode(),
			legacy: localStorage.getItem(draftDatabase),
		};
	}, { secondBlockText, draftDatabase });
}

function editOneBlock(page: Page) {
	return page.evaluate((text) => {
		window.__persistEditor.store.update("persist-1", (block) => ({
			...block,
			content: [{ text }],
		}));
	}, editedText);
}

test("restores 100,000 blocks and writes only the edited block on autosave", async ({ page }) => {
	test.setTimeout(120_000);
	const saveState = await openLargeDraft(page);
	const restored = { length: count, firstMismatch: -1, mode: "wysiwyg", legacy: null };
	expect(await inspectDraft(page, "Block 1")).toEqual(restored);

	await page.evaluate((database) => {
		const writes: Window["__draftWrites"] = { count: 0 };
		window.__draftWrites = writes;
		const prototype = IDBObjectStore.prototype;
		for (const method of ["put", "add", "delete", "clear"] as const) {
			Object.defineProperty(prototype, method, {
				value: new Proxy(prototype[method], {
					apply(original, store: IDBObjectStore, args) {
						if (store.transaction.db.name === database) {
							writes.count++;
							writes.first ??= {
								method,
								store: store.name,
								key: method === "put" || method === "add" ? args[1] : args[0],
							};
						}
						return Reflect.apply(original, store, args);
					},
				}),
			});
		}
	}, draftDatabase);
	await editOneBlock(page);
	await expect(saveState).toHaveClass(/\bsaving\b/);
	await expect(saveState).toHaveClass(/\bsaved\b/, { timeout: 60_000 });
	expect(await page.evaluate(() => window.__draftWrites)).toEqual({
		count: 1,
		first: { method: "put", store: "blocks", key: "persist-1" },
	});

	await page.reload();
	await readDemoApi(page);
	expect(await inspectDraft(page, editedText)).toEqual(restored);
});

test("saves one edited block in under 10 ms of main-thread CPU time", async ({ page }) => {
	test.skip(!process.env.FOLIO_PERSIST_PERF, "set FOLIO_PERSIST_PERF=1 to measure");
	test.setTimeout(120_000);
	const saveState = await openLargeDraft(page);

	const cdp = await page.context().newCDPSession(page);
	async function mainThreadMetrics() {
		const { metrics } = await cdp.send("Performance.getMetrics");
		return new Map(metrics.map(({ name, value }) => [name, value]));
	}
	try {
		await cdp.send("Performance.enable", { timeDomain: "threadTicks" });
		await editOneBlock(page);
		await expect(saveState).toHaveClass(/\bsaving\b/);
		// Begin after the edit and measure CPU work through the committed save.
		// Thread ticks exclude the debounce and time waiting on IndexedDB.
		const before = await mainThreadMetrics();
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
		const after = await mainThreadMetrics();
		const elapsedMs = (name: string) => {
			const start = before.get(name);
			const end = after.get(name);
			if (start === undefined || end === undefined) {
				throw new Error(`Chromium did not report ${name}`);
			}
			return (end - start) * 1000;
		};
		const task = elapsedMs("TaskDuration");
		const script = elapsedMs("ScriptDuration");
		const style = elapsedMs("RecalcStyleDuration");
		const layout = elapsedMs("LayoutDuration");
		console.log(
			`One-block autosave CPU: ${task.toFixed(2)} ms ` +
				`(script ${script.toFixed(2)}, style ${style.toFixed(2)}, layout ${layout.toFixed(2)})`,
		);
		expect(completed).toMatch(/\bsaved\b/);
		expect(task, "main-thread CPU time during autosave").toBeLessThan(10);
	} finally {
		await cdp.detach();
	}
});
