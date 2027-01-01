import { expect, type Page, test } from "@playwright/test";
import type {} from "../packages/folio/bench/types";

/*
 * Preview mode of long documents (packages/folio/src/ui/preview): only the
 * sections near the viewport are mounted. Run against the production build.
 */

const SCROLLER = ".fo-editor-scroller";
const ARTICLE = "article.fo-preview";
const SECTION = "article.fo-preview-virtual > .fo-preview-section";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test.describe.configure({ mode: "serial" });

async function openBench(page: Page, blocks: number) {
	await page.goto(`/?bench=${blocks}`);
	await page.waitForFunction(() => window.__folioBench?.status === "ready", null, {
		timeout: 240_000,
	});
}

/** Switch to preview; milliseconds until the first frame with sections is drawn. */
async function enterPreview(page: Page): Promise<number> {
	return page.evaluate(async () => {
		const bench = window.__folioBench;
		if (!bench) throw new Error("window.__folioBench is missing");
		const start = performance.now();
		bench.editor.setMode("preview");
		await new Promise<void>((resolve) => {
			const check = () => {
				if (document.querySelector(".fo-preview-section"))
					requestAnimationFrame(() => resolve());
				else requestAnimationFrame(check);
			};
			requestAnimationFrame(check);
		});
		return performance.now() - start;
	});
}

/** Wait until the main thread has been free for a few frames in a row. */
async function settle(page: Page) {
	await page.evaluate(() => window.__folioBench?.probes.settle(10, 10_000));
}

async function mountedNodes(page: Page) {
	return page.locator(ARTICLE).evaluate((article) => ({
		nodes: article.getElementsByTagName("*").length,
		sections: article.querySelectorAll(".fo-preview-section").length,
	}));
}

async function longTasksDuring(page: Page, action: () => Promise<void>) {
	const started = await page.evaluate(() => window.__folioBench?.probes.startScroll());
	// The probe returns the scroller's centre, or null when it has no box.
	expect(started).toBeTruthy();
	await action();
	await sleep(500);
	const sample = await page.evaluate(() => window.__folioBench?.probes.stopScroll());
	if (!sample) throw new Error("window.__folioBench is missing");
	return sample;
}

/** Top of the rendered heading with this text nearest the scroller's top, relative to it. */
async function headingTop(page: Page, text: string) {
	return page.evaluate(
		({ text, scroller }) => {
			const port = document.querySelector(scroller);
			if (!port) return null;
			const portTop = port.getBoundingClientRect().top;
			const found = [
				...document.querySelectorAll<HTMLElement>(
					".fo-preview-section :is(h1,h2,h3,h4,h5,h6)",
				),
			]
				.filter((h) => h.textContent === text)
				.map((h) => h.getBoundingClientRect().top - portTop)
				.sort((a, b) => Math.abs(a) - Math.abs(b));
			return found.length ? Math.round(found[0] * 10) / 10 : null;
		},
		{ text, scroller: SCROLLER },
	);
}

test("whole and sectioned preview consume safe HTML for untrusted block values", async ({ page }) => {
	await openBench(page, 1);
	for (const extra of [0, 400]) {
		await page.evaluate((count) => {
			const editor = window.__folioBench?.editor;
			if (!editor) throw new Error("The editor bench did not open");
			editor.setMode("preview");
			editor.setBlocks([
				{ id: "header", type: "heading", props: { level: '2"<>' }, content: [{ text: "Safe preview" }] },
				{ id: "link", type: "paragraph", props: {}, content: [{ text: "Link", marks: { link: "java\tscript:" } }] },
				{ id: "image", type: "image", props: { src: "da\tta:text/plain,review", alt: "Image" } },
				...Array.from({ length: count }, (_, index) => ({
					id: `rest-${index}`, type: "paragraph", props: {}, content: [{ text: "More content" }],
				})),
			], { history: false });
		}, extra);
		const article = page.locator(ARTICLE);
		if (extra) await expect(page.locator(SECTION).first()).toBeVisible();
		else await expect(page.locator(SECTION)).toHaveCount(0);
		await expect(article.locator("h1")).toHaveText("Safe preview");
		await expect(article.getByRole("link", { name: "Link" })).toHaveAttribute("href", "#");
		await expect(article.getByAltText("Image")).toHaveAttribute("src", "#");
	}
});

test("a 100,000-block document previews in sections", async ({ page, browserName }) => {
	test.skip(browserName !== "chromium", "the wheel gesture needs CDP");
	test.setTimeout(480_000);
	await openBench(page, 100_000);
	await settle(page);

	const firstScreenMs = await enterPreview(page);
	console.log(`[preview-virtual] first screen: ${firstScreenMs.toFixed(1)} ms`);
	expect(firstScreenMs).toBeLessThan(1_000);
	await expect(page.locator(SECTION).first()).toBeInViewport();
	await settle(page);

	const atTop = await mountedNodes(page);
	console.log(`[preview-virtual] mounted at top: ${JSON.stringify(atTop)}`);
	expect(atTop.sections).toBeLessThan(40);
	expect(atTop.nodes).toBeLessThan(8_000);

	// A continuous wheel gesture.
	const box = await page.locator(SCROLLER).boundingBox();
	if (!box) throw new Error("The preview scroller is missing");
	const x = box.x + box.width / 2;
	const y = box.y + box.height / 2;
	const cdp = await page.context().newCDPSession(page);
	const gesture = await longTasksDuring(page, async () => {
		await cdp.send("Input.synthesizeScrollGesture", {
			x,
			y,
			yDistance: -20_000,
			speed: 4_000,
			gestureSourceType: "mouse",
		});
	});
	console.log(
		`[preview-virtual] wheel: ${gesture.scrolledPx}px in ${gesture.durationMs}ms, long tasks ${JSON.stringify(gesture.longTasks)}, max frame gap ${Math.max(...gesture.frameIntervals)}ms`,
	);
	expect(gesture.scrolledPx).toBeGreaterThan(10_000);
	expect(gesture.longTasks.filter((ms) => ms > 50)).toEqual([]);

	// Jumps across the document, as when dragging the scrollbar.
	const jumps = await longTasksDuring(page, async () => {
		for (const fraction of [0.5, 0.9, 0.2, 0.7, 0.999, 0.35]) {
			await page.locator(SCROLLER).evaluate((element, fraction) => {
				element.scrollTop = (element.scrollHeight - element.clientHeight) * fraction;
			}, fraction);
			await sleep(150);
		}
	});
	console.log(`[preview-virtual] scrollbar jumps: long tasks ${JSON.stringify(jumps.longTasks)}`);
	expect(jumps.longTasks.filter((ms) => ms > 50)).toEqual([]);
	await settle(page);

	const inMiddle = await mountedNodes(page);
	console.log(`[preview-virtual] mounted after jumps: ${JSON.stringify(inMiddle)}`);
	expect(inMiddle.sections).toBeLessThan(40);
	expect(inMiddle.nodes).toBeLessThan(8_000);

	// Content above the viewport is measured as it mounts: nothing on screen jumps.
	const drift = await page.locator(SCROLLER).evaluate(async (scroller) => {
		const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
		const probe = () => {
			const port = scroller.getBoundingClientRect();
			// The first rendered block below the viewport top.
			const sections = [...scroller.querySelectorAll(".fo-preview-section")];
			for (const section of sections) {
				for (const target of section.children) {
					const top = target.getBoundingClientRect().top;
					if (top >= port.top) return { target, top };
				}
			}
			return null;
		};
		let worst = 0;
		for (let step = 0; step < 30; step++) {
			scroller.scrollBy({ top: -400, behavior: "instant" });
			const before = probe();
			await frame();
			await frame();
			if (before?.target.isConnected)
				worst = Math.max(worst, Math.abs(before.target.getBoundingClientRect().top - before.top));
		}
		return worst;
	});
	console.log(`[preview-virtual] largest on-screen shift while scrolling up: ${drift}px`);
	expect(drift).toBeLessThan(2);

	// Outline jump to a far heading.
	const outline = await page.evaluate(() => window.__folioBench?.editor.store.getOutline() ?? []);
	const targets = [Math.floor(outline.length * 0.85), Math.floor(outline.length * 0.1), outline.length - 1];
	for (const index of targets) {
		const heading = outline[index];
		await page.locator(".fo-outline .fo-heading").nth(index).click();
		// The target, wherever its section was, ends up at the top and stays there.
		const last = index === outline.length - 1;
		await expect
			.poll(async () => {
				const top = await headingTop(page, heading.text);
				// The last heading may be too close to the end to reach the top.
				return top !== null && top >= -4 && (last || top < 32);
			})
			.toBe(true);
		await settle(page);
		await sleep(500);
		const top = await headingTop(page, heading.text);
		console.log(`[preview-virtual] outline jump to heading #${index}: ${top}px from the top`);
		expect(top).not.toBeNull();
		expect(top as number).toBeGreaterThanOrEqual(-4);
		if (!last) expect(top as number).toBeLessThan(32);
	}
});

test("the mounted DOM does not grow with the document", async ({ page }) => {
	test.setTimeout(120_000);
	await openBench(page, 5_000);
	await enterPreview(page);
	await settle(page);
	const small = await mountedNodes(page);
	await page.locator(SCROLLER).evaluate((element) => {
		element.scrollTop = element.scrollHeight / 2;
	});
	await settle(page);
	const middle = await mountedNodes(page);
	console.log(`[preview-virtual] 5,000 blocks: top ${JSON.stringify(small)}, middle ${JSON.stringify(middle)}`);
	expect(small.sections).toBeLessThan(40);
	expect(middle.nodes).toBeLessThan(8_000);
});

for (const blocks of [50, 300]) {
	test(`a ${blocks}-block document keeps the single-piece preview`, async ({ page }) => {
		await openBench(page, blocks);
		await page.evaluate(() => window.__folioBench?.editor.setMode("preview"));
		const article = page.locator(ARTICLE);
		await expect(article).toBeVisible();
		await expect(page.locator(".fo-preview-section")).toHaveCount(0);
		await expect(page.locator(".fo-preview-virtual")).toHaveCount(0);
		// The article holds the exported HTML itself, element for element.
		const compared = await article.evaluate((element) => {
			const bench = window.__folioBench;
			if (!bench) throw new Error("window.__folioBench is missing");
			const expected = document.createElement("template");
			expected.innerHTML = bench.editor.getHTML();
			// How many steps of a to-do are done is only said where it is shown.
			const shown = element.cloneNode(true) as Element;
			for (const steps of shown.querySelectorAll(".yt-steps")) steps.remove();
			const tags = (root: ParentNode) => [...root.children].map((child) => child.tagName);
			return {
				actual: tags(element),
				expected: tags(expected.content),
				sameText: shown.textContent === expected.content.textContent,
			};
		});
		expect(compared.actual).toEqual(compared.expected);
		expect(compared.sameText).toBe(true);
	});
}

test("a 301-block document previews in sections", async ({ page }) => {
	await openBench(page, 301);
	await enterPreview(page);
	await expect(page.locator(SECTION).first()).toBeVisible();
	const text = await page.locator(ARTICLE).evaluate((element) => {
		const sections = [...element.querySelectorAll(".fo-preview-section")];
		return sections.length;
	});
	expect(text).toBeGreaterThan(0);
});

test("virtualPreview true sections a short document, false renders a long one whole", async ({
	page,
}) => {
	await page.goto("/?bench=40&virtualPreview=1");
	await page.waitForFunction(() => window.__folioBench?.status === "ready");
	await page.evaluate(() => window.__folioBench?.editor.setMode("preview"));
	await expect(page.locator(SECTION).first()).toBeVisible();

	await page.goto("/?bench=1000&virtualPreview=0");
	await page.waitForFunction(() => window.__folioBench?.status === "ready", null, {
		timeout: 60_000,
	});
	await page.evaluate(() => window.__folioBench?.editor.setMode("preview"));
	await expect(page.locator(ARTICLE)).toBeVisible();
	await expect(page.locator(".fo-preview-section")).toHaveCount(0);
});

test("a long document downloads the sectioned preview ahead, so the first switch does not wait", async ({
	page,
}) => {
	const preloaded = page.waitForResponse((response) => /VirtualPreview-[\w-]+\.js/.test(response.url()));
	await openBench(page, 1000);
	await preloaded;
	await settle(page);
	// A lazy component that suspends is committed about 300 ms after its fallback.
	expect(await enterPreview(page)).toBeLessThan(150);
});

test("a picture that loads above the viewport does not move the text, while scrolling too", async ({
	page,
}) => {
	let answer = () => {};
	const asked = new Promise<void>((resolve) => {
		answer = resolve;
	});
	await page.route("**/slow.svg", async (route) => {
		await asked;
		await route.fulfill({
			contentType: "image/svg+xml",
			body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"/>',
		});
	});
	await page.goto("/?bench=40&virtualPreview=1");
	await page.waitForFunction(() => window.__folioBench?.status === "ready");
	await page.evaluate(() => {
		const lines = Array.from({ length: 400 }, (_, i) =>
			i % 12 === 0 ? "![](/slow.svg)" : `Line ${i} of the document.`,
		);
		window.__folioBench!.editor.setMarkdown(lines.join("\n\n"));
		window.__folioBench!.editor.setMode("preview");
	});
	await expect(page.locator(SECTION).first()).toBeVisible();
	await settle(page);

	const measure = page.evaluate(async (selector) => {
		const scroller = document.querySelector(selector)!;
		const port = scroller.getBoundingClientRect();
		const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
		// A picture in the middle, and a line well after it in the same section.
		scroller.scrollTop = scroller.scrollHeight / 2;
		for (let i = 0; i < 10; i++) await frame();
		const pairs = [...scroller.querySelectorAll(".fo-preview-section")].flatMap((section) =>
			[...section.children].map((el, i) => ({
				img: el.querySelector("img"),
				line: section.children[i + 7],
			})),
		);
		const { img, line } = pairs.find((pair) => pair.img && pair.line) ?? {};
		if (!img || !line) throw new Error("no section with a picture and lines after it");
		scroller.scrollTop += line.getBoundingClientRect().top - port.top - 30;
		for (let i = 0; i < 10; i++) await frame();
		const small = img.getBoundingClientRect().height;
		const { top } = line.getBoundingClientRect();
		for (let step = 0; step < 90; step++) {
			scroller.scrollBy({ top: -1, behavior: "instant" });
			await frame();
			await frame();
		}
		for (let i = 0; i < 5; i++) await frame();
		return {
			// Not at every step: within a frame, the text is read before it is put right.
			moved: line.getBoundingClientRect().top - top - 90,
			grown: img.getBoundingClientRect().height - small,
			connected: line.isConnected,
		};
	}, SCROLLER);
	await sleep(1000);
	answer();
	const { moved, grown, connected } = await measure;
	expect(connected).toBe(true);
	expect(grown).toBeGreaterThan(200);
	expect(Math.abs(moved)).toBeLessThan(2);
});

test("the outline and the other views know where a long preview is", async ({ page }) => {
	await openBench(page, 1);
	await page.evaluate(() => {
		const editor = window.__folioBench?.editor;
		if (!editor) throw new Error("The editor bench did not open");
		const text = (id: string, type: string, text: string, props = {}) => ({
			id, type, props, content: [{ text }],
		});
		// Parts of very different heights, so that going by share would be far off.
		editor.setBlocks(
			Array.from({ length: 300 }, (_, i) => [
				text(`h${i}`, "heading", `Part ${i}`, { level: 2 }),
				text(`p${i}`, "paragraph", "Words that take up some room. ".repeat(i < 150 ? 60 : 1)),
				...[1, 2, 3].map((n) => text(`l${i}-${n}`, "bulleted", `Item ${n}`)),
			]).flat(),
			{ history: false },
		);
		editor.setMode("preview");
	});
	await expect(page.locator(SECTION).first()).toBeVisible();
	/** The last heading that begins at most so far below the top edge. */
	const above = (selector: string, below: number) =>
		page.evaluate(
			({ scroller, selector, below }) => {
				const port = document.querySelector(scroller);
				const top = port?.getBoundingClientRect().top ?? 0;
				return [...document.querySelectorAll(selector)]
					.filter((h) => h.getBoundingClientRect().top - top <= below)
					.at(-1)?.textContent;
			},
			{ scroller: SCROLLER, selector, below },
		);
	const current = () =>
		page.evaluate(
			() =>
				new Promise<string | null>((resolve) => {
					const off = window.__folioBench?.editor.subscribeOutline(({ headings, current }) =>
						resolve(headings.find(({ id }) => id === current)?.text ?? null),
					);
					off?.();
				}),
		);
	for (const share of [0.3, 0.8, 0.55]) {
		await page.evaluate(
			({ scroller, share }) => {
				const port = document.querySelector(scroller);
				if (port) port.scrollTop = port.scrollHeight * share;
			},
			{ scroller: SCROLLER, share },
		);
		await settle(page);
		const room = await page
			.locator(SCROLLER)
			.evaluate((port) => Number.parseFloat(getComputedStyle(port).scrollPaddingTop) || 0);
		const read = await above(".fo-preview-section h2", Math.max(80, room + 32));
		expect(read).toMatch(/^Part \d+$/);
		expect(await current()).toBe(read);
	}
	const part = await current();
	for (const mode of ["wysiwyg", "preview"] as const) {
		await page.evaluate((mode) => window.__folioBench?.editor.setMode(mode), mode);
		await settle(page);
		expect(await current(), mode).toBe(part);
	}
});
