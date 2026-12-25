import { expect, type Page, test } from "@playwright/test";
import type {} from "../src/routes/render";

/*
 * The read-only renderer (@yumg/yueditor/render, /render-react, /render-vue)
 * on the demo page src/routes/render.tsx. Run against the production build.
 */

const ROOT = ".folio-view";
const ARTICLE = ".folio-view > article.fo-preview";
const SECTION = `${ARTICLE} > .fo-preview-section`;
/** Strings only the lazily loaded parts contain. */
const HIGHLIGHTER = "abstract as async await";
const SECTIONED = "fo-preview-spacer";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test.describe.configure({ mode: "serial" });

/** Record the JavaScript the page downloads. */
function collectScripts(page: Page) {
	const bodies: Promise<string>[] = [];
	page.on("response", (response) => {
		if (/\.m?js(\?|$)/.test(response.url()))
			bodies.push(response.text().catch(() => ""));
	});
	return {
		async contains(marker: string) {
			return (await Promise.all(bodies)).some((body) => body.includes(marker));
		},
	};
}

async function open(page: Page, query: string, timeout = 30_000) {
	await page.goto(`/render?${query}`);
	await page.waitForFunction(() => window.__folioView?.status === "ready", null, {
		timeout,
	});
}

async function mounted(page: Page) {
	return page.locator(ARTICLE).evaluate((article) => ({
		nodes: article.getElementsByTagName("*").length,
		sections: article.querySelectorAll(".fo-preview-section").length,
	}));
}

/** Long tasks (> 50 ms) while `action` runs. */
async function longTasksDuring(page: Page, action: () => Promise<void>) {
	await page.evaluate(() => {
		const tasks: number[] = [];
		const observer = new PerformanceObserver((list) => {
			for (const entry of list.getEntries()) tasks.push(entry.duration);
		});
		observer.observe({ type: "longtask" });
		(window as unknown as { __tasks: { tasks: number[]; observer: PerformanceObserver } }).__tasks =
			{ tasks, observer };
	});
	await action();
	await sleep(500);
	return page.evaluate(() => {
		const state = (window as unknown as { __tasks: { tasks: number[]; observer: PerformanceObserver } })
			.__tasks;
		state.observer.disconnect();
		return state.tasks;
	});
}

/** Top of the heading with this text nearest the viewport top, relative to the scroll port's top. */
async function headingTop(page: Page, text: string, scroller: "self" | "window") {
	return page.evaluate(
		({ text, scroller }) => {
			const root = document.querySelector(".folio-view");
			if (!root) return null;
			const portTop = scroller === "self" ? root.getBoundingClientRect().top : 0;
			const found = [...root.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6")]
				.filter((h) => h.textContent === text)
				.map((h) => h.getBoundingClientRect().top - portTop)
				.sort((a, b) => Math.abs(a) - Math.abs(b));
			return found.length ? Math.round(found[0] * 10) / 10 : null;
		},
		{ text, scroller },
	);
}

test("a short document renders whole, highlighted, with link attributes, without the sectioned code", async ({
	page,
}) => {
	const scripts = collectScripts(page);
	await open(page, "mode=vanilla&repeat=3");
	const article = page.locator(ARTICLE);
	await expect(article.locator("h1")).toHaveText("Renderer sample");
	await expect(article.locator(":scope > h2")).toHaveCount(3);
	await expect(page.locator(SECTION)).toHaveCount(0);
	await expect(article).not.toHaveClass(/fo-preview-virtual/);
	const link = article.locator("a").first();
	await expect(link).toHaveAttribute("target", "_blank");
	await expect(link).toHaveAttribute("rel", "noreferrer noopener");
	await expect(article.locator("pre code .fo-tk-keyword").first()).toBeVisible();
	await page.waitForLoadState("networkidle");
	expect(await scripts.contains(HIGHLIGHTER), "highlighter downloaded for code").toBe(true);
	expect(await scripts.contains(SECTIONED), "sectioned renderer downloaded").toBe(false);
});

test("highlight: false does not download the highlighter", async ({ page }) => {
	const scripts = collectScripts(page);
	await open(page, "mode=vanilla&repeat=3&highlight=0");
	await expect(page.locator(`${ARTICLE} pre code`).first()).toBeVisible();
	await expect(page.locator(`${ARTICLE} pre code span`)).toHaveCount(0);
	await page.waitForLoadState("networkidle");
	await sleep(300);
	expect(await scripts.contains(HIGHLIGHTER)).toBe(false);
});

test("a document without code does not download the highlighter", async ({ page }) => {
	const scripts = collectScripts(page);
	await open(page, "mode=vanilla&doc=nocode&repeat=3");
	await page.waitForLoadState("networkidle");
	await sleep(300);
	expect(await scripts.contains(HIGHLIGHTER)).toBe(false);
});

test("scrollToHeading in a whole document", async ({ page }) => {
	await page.setViewportSize({ width: 1000, height: 600 });
	await open(page, "mode=vanilla&repeat=20");
	const outline = await page.evaluate(() => window.__folioView?.handle?.getOutline() ?? []);
	expect(outline.length).toBe(41);
	expect(outline[0]).toMatchObject({ level: 1, text: "Renderer sample" });
	const index = outline.findIndex((item) => item.text === "Section 15");
	expect(await page.evaluate((i) => window.__folioView?.handle?.scrollToHeading(i), index)).toBe(true);
	const top = await headingTop(page, "Section 15", "self");
	expect(top).not.toBeNull();
	expect(Math.abs((top as number) - 8)).toBeLessThan(2);
	expect(await page.evaluate(() => window.__folioView?.handle?.scrollToHeading("nope"))).toBe(false);
});

for (const scroller of ["self", "window"] as const) {
	test(`a 100,000-block document renders in sections (scroller: ${scroller})`, async ({ page }) => {
		test.setTimeout(300_000);
		await open(page, `mode=vanilla&doc=bench&blocks=100000&scroller=${scroller}`, 240_000);
		const firstScreenMs = await page.evaluate(() => window.__folioView?.firstScreenMs ?? null);
		console.log(`[render ${scroller}] first screen: ${firstScreenMs?.toFixed(1)} ms`);
		expect(firstScreenMs).not.toBeNull();
		expect(firstScreenMs as number).toBeLessThan(1_000);
		await expect(page.locator(SECTION).first()).toBeVisible();
		await sleep(500);

		const atTop = await mounted(page);
		console.log(`[render ${scroller}] mounted at top: ${JSON.stringify(atTop)}`);
		expect(atTop.sections).toBeLessThan(40);
		expect(atTop.nodes).toBeLessThan(8_000);

		const box =
			scroller === "self"
				? await page.locator(ROOT).boundingBox()
				: { x: 0, y: 0, ...(page.viewportSize() ?? { width: 1280, height: 720 }) };
		if (!box) throw new Error("No scroll port");
		const cdp = await page.context().newCDPSession(page);
		const scrollTop = () =>
			page.evaluate(
				(scroller) =>
					scroller === "self"
						? (document.querySelector(".folio-view")?.scrollTop ?? 0)
						: window.scrollY,
				scroller,
			);
		const before = await scrollTop();
		const wheel = await longTasksDuring(page, async () => {
			await cdp.send("Input.synthesizeScrollGesture", {
				x: box.x + box.width / 2,
				y: box.y + box.height / 2,
				yDistance: -20_000,
				speed: 4_000,
				gestureSourceType: "mouse",
			});
		});
		const scrolled = (await scrollTop()) - before;
		console.log(`[render ${scroller}] wheel: ${scrolled}px, long tasks ${JSON.stringify(wheel)}`);
		expect(scrolled).toBeGreaterThan(10_000);
		expect(wheel.filter((ms) => ms > 50)).toEqual([]);

		const jumps = await longTasksDuring(page, async () => {
			for (const fraction of [0.5, 0.9, 0.2, 0.7, 0.999, 0.35]) {
				await page.evaluate(
					({ fraction, scroller }) => {
						if (scroller === "self") {
							const root = document.querySelector<HTMLElement>(".folio-view");
							if (root) root.scrollTop = (root.scrollHeight - root.clientHeight) * fraction;
						} else {
							const root = document.documentElement;
							window.scrollTo(0, (root.scrollHeight - root.clientHeight) * fraction);
						}
					},
					{ fraction, scroller },
				);
				await sleep(150);
			}
		});
		console.log(`[render ${scroller}] scrollbar jumps: long tasks ${JSON.stringify(jumps)}`);
		expect(jumps.filter((ms) => ms > 50)).toEqual([]);
		await sleep(300);
		const inMiddle = await mounted(page);
		console.log(`[render ${scroller}] mounted after jumps: ${JSON.stringify(inMiddle)}`);
		expect(inMiddle.sections).toBeLessThan(40);
		expect(inMiddle.nodes).toBeLessThan(8_000);
		// Some mounted section covers the viewport (no blank screen).
		const covered = await page.evaluate(() => {
			const height = window.innerHeight;
			return [...document.querySelectorAll(".fo-preview-section")].some((section) => {
				const rect = section.getBoundingClientRect();
				return rect.top < height && rect.bottom > 0;
			});
		});
		expect(covered).toBe(true);

		// Headings far down and back up land at the top and stay there.
		const outline = await page.evaluate(() => window.__folioView?.handle?.getOutline() ?? []);
		for (const index of [Math.floor(outline.length * 0.8), Math.floor(outline.length * 0.1)]) {
			const heading = outline[index];
			await page.evaluate((i) => window.__folioView?.handle?.scrollToHeading(i), index);
			await expect
				.poll(async () => {
					const top = await headingTop(page, heading.text, scroller);
					return top !== null && top >= -4 && top < 32;
				})
				.toBe(true);
			await sleep(500);
			const top = await headingTop(page, heading.text, scroller);
			console.log(`[render ${scroller}] scrollToHeading #${index}: ${top}px from the top`);
			expect(top as number).toBeGreaterThanOrEqual(-4);
			expect(top as number).toBeLessThan(32);
		}
	});
}

test("the mounted DOM does not grow with the document", async ({ page }) => {
	test.setTimeout(120_000);
	const sizes: Record<number, { nodes: number; sections: number }> = {};
	for (const blocks of [5_000, 50_000]) {
		await open(page, `mode=vanilla&doc=bench&blocks=${blocks}&scroller=window`, 90_000);
		await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight / 2));
		await sleep(500);
		sizes[blocks] = await mounted(page);
	}
	console.log(`[render] mounted in the middle: ${JSON.stringify(sizes)}`);
	expect(sizes[50_000].nodes).toBeLessThan(8_000);
	expect(sizes[50_000].nodes).toBeLessThan(Math.max(2_000, sizes[5_000].nodes * 3));
});

test("vanilla adopts the server's sections and replaces its placeholder", async ({
	page,
}) => {
	await page.setViewportSize({ width: 1200, height: 1000 });
	const query = "mode=vanilla&ssr=1&repeat=60";
	const response = await page.request.get(`/render?${query}`);
	expect(response.ok()).toBe(true);
	const html = await response.text();
	expect(html).toContain('<article class="fo-preview fo-preview-virtual">');
	expect(html).toMatch(
		/<div class="fo-preview-section fo-preview-first" data-key="m0">\s*<h1>Renderer sample<\/h1>/,
	);
	expect(html).toContain('<div class="fo-view-placeholder"');
	expect(html).toContain('<span class="fo-tk-keyword">');

	type ProbeWindow = Window & { __ssrSections?: Map<string, HTMLElement> };
	await page.addInitScript(
		({ article, section }) => {
			const observer = new MutationObserver(() => {
				// The parser adds the placeholder after all the server sections.
				if (!document.querySelector(`${article} > .fo-view-placeholder`)) return;
				const sections = new Map<string, HTMLElement>();
				for (const element of document.querySelectorAll<HTMLElement>(section)) {
					const key = element.dataset.key;
					if (key) sections.set(key, element);
				}
				(window as ProbeWindow).__ssrSections = sections;
				observer.disconnect();
			});
			observer.observe(document, { childList: true, subtree: true });
		},
		{ article: ARTICLE, section: SECTION },
	);

	await open(page, query);
	await expect(page.locator(`${ARTICLE} > .fo-view-placeholder`)).toHaveCount(0);
	await expect(
		page.locator(`${ARTICLE} > .fo-preview-spacer[data-from][data-to]`).first(),
	).toBeAttached();
	const retained = await page.locator(SECTION).evaluateAll((sections) => {
		const server = (window as ProbeWindow).__ssrSections;
		return sections.flatMap((section) => {
			const key = section.getAttribute("data-key");
			return key && server?.has(key)
				? [{ key, sameNode: server.get(key) === section }]
				: [];
		});
	});
	expect(retained.length).toBeGreaterThanOrEqual(2);
	expect(retained).toContainEqual({ key: "m0", sameNode: true });
	expect(retained.filter(({ sameNode }) => !sameNode)).toEqual([]);
});

test("vanilla SSR is opt-in for sample and nocode documents", async ({ page }) => {
	const nocode = await page.request.get(
		"/render?mode=vanilla&ssr=1&doc=nocode&scroller=window",
	);
	expect(nocode.ok()).toBe(true);
	const html = await nocode.text();
	expect(html).toContain('data-scroller="window" data-folio-ssr=""');
	expect(html).toContain('<article class="fo-preview"><h1>Renderer sample</h1>');
	expect(html).not.toContain("<pre><code");
	for (const query of ["mode=vanilla", "mode=vanilla&ssr=1&doc=bench"]) {
		const response = await page.request.get(`/render?${query}`);
		expect(response.ok()).toBe(true);
		expect(await response.text()).not.toContain('<article class="fo-preview');
	}
});

test("<FolioView> renders on the server and hydrates without re-rendering", async ({ page }) => {
	// A long document: the server writes its first sections and a placeholder.
	const response = await page.request.get("/render?repeat=60");
	const html = await response.text();
	expect(html).toContain('class="folio-view"');
	expect(html).toContain("fo-preview-virtual");
	expect(html).toMatch(/class="fo-preview-section fo-preview-first" data-key="m0"/);
	expect(html).toContain("fo-view-placeholder");
	expect(html).toContain('target="_blank"');

	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	page.on("console", (message) => {
		if (message.type() === "error" || /hydrat/i.test(message.text())) errors.push(message.text());
	});
	await page.addInitScript(() => {
		// Remember the first server-rendered section as the parser adds it.
		const observer = new MutationObserver(() => {
			const first = document.querySelector(".fo-preview-section");
			if (first) {
				(window as unknown as { __ssrFirst: Element }).__ssrFirst = first;
				observer.disconnect();
			}
		});
		observer.observe(document, { childList: true, subtree: true });
	});
	await open(page, "repeat=60");
	await expect(page.locator(`${ARTICLE} > .fo-view-placeholder`)).toHaveCount(0);
	await expect(page.locator(`${ARTICLE} > .fo-preview-spacer`)).not.toHaveCount(0);
	const kept = await page.evaluate(() => {
		const first = (window as unknown as { __ssrFirst?: Element }).__ssrFirst;
		return Boolean(first?.isConnected) && first === document.querySelector(".fo-preview-section");
	});
	expect(kept, "the server's first section is still the one on screen").toBe(true);
	await expect(page.locator(`${SECTION} pre code .fo-tk-keyword`).first()).toBeVisible();
	expect(errors).toEqual([]);

	// A short document: the server writes it whole.
	const short = await (await page.request.get("/render?repeat=2")).text();
	expect(short).toContain("<h2>Section 2</h2>");
	expect(short).not.toContain("fo-preview-section");
	await open(page, "repeat=2");
	await expect(page.locator(`${ARTICLE} > h2`)).toHaveCount(2);
	expect(errors).toEqual([]);
});

test("the React component mounts a generated benchmark document", async ({ page }) => {
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	await open(page, "mode=react&doc=bench&blocks=5000");
	await expect(page.locator(SECTION).first()).toBeVisible();
	const result = await page.evaluate(() => ({
		blocks: window.__folioView?.blocks,
		outline: window.__folioView?.handle?.getOutline().length ?? 0,
	}));
	expect(result.blocks).toBe(5000);
	expect(result.outline).toBeGreaterThan(0);
	expect(errors).toEqual([]);
});

test("the Vue component renders and exposes the renderer", async ({ page }) => {
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	await open(page, "mode=vue&repeat=3");
	await expect(page.locator(`${ARTICLE} > h2`)).toHaveCount(3);
	await expect(page.locator(`${ARTICLE} a`).first()).toHaveAttribute("target", "_blank");
	const outline = await page.evaluate(() => window.__folioView?.handle?.getOutline().length);
	expect(outline).toBe(7);
	expect(errors).toEqual([]);

	await open(page, "mode=vue&doc=bench&blocks=2000&scroller=window", 60_000);
	await expect(page.locator(SECTION).first()).toBeVisible();
	expect((await mounted(page)).sections).toBeLessThan(40);
});

/* -------------------------------- images ------------------------------- */

const VIEWER = ".folio-view > .fo-lightbox";
/** Only the viewer contains it. */
const VIEWER_CODE = "fo-lightbox";

for (const mode of ["vanilla", "react", "vue"]) {
	test(`${mode}: an image opens large, with the others beside it`, async ({ page }) => {
		const scripts = collectScripts(page);
		await open(page, `mode=${mode}&doc=images&scroller=window`);
		const images = page.locator(`${ARTICLE} > figure > img`);
		await expect(images).toHaveCount(2);
		expect(await scripts.contains(VIEWER_CODE)).toBe(false);

		await images.first().click();
		const viewer = page.locator(VIEWER);
		const shown = viewer.locator("[data-current] img");
		await expect(shown).toHaveAttribute("src", "/og-default.png");
		await expect(viewer.locator(".fo-lightbox-count")).toHaveText("1 / 2");
		await expect(viewer.locator(".fo-lightbox-caption")).toHaveText("Cover 1");
		// Nothing can be changed here.
		await expect(viewer.locator(".fo-lightbox-edit")).toHaveCount(0);
		await expect(viewer).toHaveCSS("color", "rgb(255, 255, 255)");
		const box = await viewer.boundingBox();
		const size = page.viewportSize();
		expect(box).toEqual({ x: 0, y: 0, ...size });

		await page.keyboard.press("ArrowRight");
		await expect(shown).toHaveAttribute("src", "/icon-512.png");
		await page.keyboard.press("+");
		await expect(viewer).toHaveAttribute("data-zoomed", "");
		await page.keyboard.press("Escape");
		await expect(viewer).toHaveCount(0);
		// The page went along to the one that was looked at last.
		await expect(images.nth(1)).toBeInViewport();
		for (const image of await images.all()) await expect(image).toBeVisible();
	});
}

test("images open by the keyboard, and the focus comes back", async ({ page }) => {
	await open(page, "mode=vanilla&doc=images&scroller=window");
	const image = page.locator(ARTICLE).getByRole("button", { name: /Cover 1/ });
	await image.focus();
	await page.keyboard.press("Enter");
	await expect(page.locator(VIEWER)).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(page.locator(VIEWER)).toHaveCount(0);
	await expect(image).toBeFocused();
});

test("a long document: the viewer has the images of sections that are not there", async ({ page }) => {
	await open(page, "mode=vanilla&doc=images&repeat=60&virtualize=on&scroller=self");
	const images = page.locator(`${SECTION} > figure > img`);
	expect(await images.count()).toBeLessThan(60);
	await images.nth(1).click();
	const viewer = page.locator(VIEWER);
	await expect(viewer.locator(".fo-lightbox-count")).toHaveText("2 / 120");
	await expect(viewer.locator(".fo-lightbox-caption")).toHaveText("Icon 1");
	for (let i = 0; i < 40; i++) await page.keyboard.press("ArrowRight");
	await expect(viewer.locator(".fo-lightbox-count")).toHaveText("42 / 120");
	await page.keyboard.press("Escape");
	await expect(viewer).toHaveCount(0);
	await expect(page.locator(`${SECTION} img[alt="Icon 21"]`)).toBeInViewport();
});

test("server markup taken over: its images open too", async ({ page }) => {
	await open(page, "mode=vanilla&ssr=1&doc=images&repeat=60&virtualize=on&scroller=window");
	await page.locator(`${SECTION} > figure > img`).first().click();
	await expect(page.locator(`${VIEWER} .fo-lightbox-count`)).toHaveText("1 / 120");
});

test("images: off, saved by the host, and a back button", async ({ page }) => {
	await open(page, "mode=vanilla&doc=images&images=0&scroller=window");
	const image = page.locator(`${ARTICLE} > figure > img`).first();
	await expect(image).not.toHaveAttribute("role", "button");
	await image.click();
	await sleep(300);
	await expect(page.locator(VIEWER)).toHaveCount(0);

	await page.evaluate(() => {
		const seen = { saved: "", opened: 0, closed: 0, back: async () => false };
		Object.assign(window, { seen });
		window.__folioView?.handle?.update({
			images: {
				saveFile: (file) => {
					seen.saved = `${file.name} ${file.type}`;
				},
				onOpen: (close) => {
					seen.opened++;
					seen.back = close;
				},
				onClose: () => {
					seen.closed++;
				},
			},
		});
	});
	type Seen = { saved: string; opened: number; closed: number; back(): Promise<boolean> };
	const seen = <T>(read: (seen: Seen) => T) =>
		page.evaluate(`(${read})(window.seen)`) as Promise<Awaited<T>>;
	await image.click();
	await page.locator(`${VIEWER} .fo-lightbox-save`).click();
	await expect.poll(() => seen((s) => s.saved)).toBe("Cover 1.png image/png");
	expect(await seen((s) => s.back())).toBe(true);
	await expect(page.locator(VIEWER)).toHaveCount(0);
	expect(await seen((s) => [s.opened, s.closed])).toEqual([1, 1]);

	// Taken away with the document, nothing of it stays.
	await image.click();
	await expect(page.locator(VIEWER)).toBeVisible();
	await page.evaluate(() => window.__folioView?.handle?.destroy());
	await expect(page.locator(".fo-lightbox")).toHaveCount(0);
	expect(await seen((s) => [s.opened, s.closed])).toEqual([2, 2]);
});
