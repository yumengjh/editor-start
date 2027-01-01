import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { devices, expect, type Page, test } from "@playwright/test";
import { build } from "vite";

/*
 * The `Menu` of @yumg/float-glass, which no page of the site shows: apps do.
 * A small page of its own (fixtures/glass-menu.tsx), built from the source.
 */

const packages = fileURLToPath(new URL("../packages/", import.meta.url));
let script = "";
let styles = "";

test.beforeAll(async () => {
	const src = `${packages}float-glass/src/`;
	const built = await build({
		configFile: false,
		logLevel: "error",
		define: { "process.env.NODE_ENV": '"production"' },
		resolve: {
			alias: [
				{ find: "@yumg/float-glass/react", replacement: `${src}react.tsx` },
				{ find: "@yumg/float-glass/glass", replacement: `${src}glass.ts` },
				{ find: "@yumg/float-glass/panels", replacement: `${src}panels.ts` },
				{ find: "@yumg/float-glass/bend", replacement: `${src}bend.ts` },
				{ find: "@yumg/float-glass/light", replacement: `${src}light.ts` },
			],
		},
		build: {
			write: false,
			lib: {
				entry: fileURLToPath(
					new URL("./fixtures/glass-menu.tsx", import.meta.url),
				),
				formats: ["iife"],
				name: "fixture",
			},
		},
	});
	const [first] = Array.isArray(built) ? built : [built];
	if (!("output" in first)) throw new Error("nothing was built");
	const [chunk] = first.output;
	script = chunk.type === "chunk" ? chunk.code : "";
	styles = ["tokens.css", "ui.css"]
		.map((name) => readFileSync(src + name, "utf8"))
		.join("\n");
});

const PAGE = `
	html, body, #root { height: 100%; margin: 0; overflow: hidden; background: var(--ui-paper); }
	main { height: 100%; overflow: auto; padding: 0 22px; font: 17px/1.5 system-ui; color: var(--ui-ink); }
	.picture { height: 300px; margin-top: 20px; border-radius: 18px;
		background: linear-gradient(160deg, #2f6fd6, #f9a36b 55%, #26386f 56%, #14204a); }`;

async function openPage(page: Page, hash = "", theme = "light") {
	await page.route("**/glass-menu", (route) =>
		route.fulfill({
			contentType: "text/html",
			body: `<!doctype html><html data-skin="float-glass" data-theme="${theme}"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>${styles}${PAGE}</style><div id="root"></div><script>${script.replaceAll("</script", "<\\/script")}</script></html>`,
		}),
	);
	await page.goto(`/glass-menu#${hash}`);
	await page.getByRole("button", { name: "More" }).waitFor();
}

const menu = (page: Page) => page.locator(".ui-popover-menu");
const seen = (page: Page) => page.evaluate(() => window.seen);
const middle = async (page: Page, name: string) => {
	const box = await page
		.locator(".ui-popover-menu")
		.getByRole("menuitem", { name })
		.boundingBox();
	if (!box) throw new Error(`${name} is not there`);
	return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
const lit = (page: Page) =>
	page.evaluate(
		() => document.querySelector("[data-lit]")?.textContent ?? null,
	);
/** Its way in is over. */
const settled = (page: Page) =>
	page.waitForFunction(() => {
		const el = document.querySelector(".ui-popover-menu[data-open]");
		return el && !el.getAnimations({ subtree: true }).length;
	});

/** A finger, as Playwright only has taps: through the browser itself. */
async function finger(page: Page) {
	const client = await page.context().newCDPSession(page);
	const send = (type: string, at?: { x: number; y: number }) =>
		client.send("Input.dispatchTouchEvent", {
			type: type as "touchStart",
			touchPoints: at ? [at] : [],
		});
	return {
		down: (at: { x: number; y: number }) => send("touchStart", at),
		move: (at: { x: number; y: number }) => send("touchMove", at),
		up: () => send("touchEnd"),
	};
}
const buttonAt = async (page: Page) => {
	const box = await page.getByRole("button", { name: "More" }).boundingBox();
	if (!box) throw new Error("no button");
	return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

test.describe("with a finger", () => {
	const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];
	test.use(phone);
	test.skip(({ browserName }) => browserName !== "chromium", "touches need CDP");

	test("the menu takes the place of its button, which comes back", async ({
		page,
	}) => {
		await openPage(page);
		const island = page.locator(".ui-top-right");
		const before = await island.boundingBox();
		await page.getByRole("button", { name: "More" }).tap();
		await settled(page);
		const box = await menu(page).boundingBox();
		expect(box?.y).toBeCloseTo(before?.y ?? 0, 0);
		expect((box?.x ?? 0) + (box?.width ?? 0)).toBeCloseTo(
			(before?.x ?? 0) + (before?.width ?? 0),
			0,
		);
		await expect(island).toHaveCSS("opacity", "0");
		await page.touchscreen.tap(30, 640);
		await expect(menu(page)).toHaveCount(0);
		await expect(island).toHaveCSS("opacity", "1");
		await expect(island).not.toHaveAttribute("data-menu");
		expect(await island.boundingBox()).toEqual(before);
	});

	test("held, it opens, and the same finger goes on to an item", async ({
		page,
	}) => {
		await openPage(page);
		const touch = await finger(page);
		await touch.down(await buttonAt(page));
		await settled(page);
		await touch.move(await middle(page, "Lines"));
		await expect.poll(() => lit(page)).toBe("Lines");
		await touch.move(await middle(page, "Remind me"));
		await expect.poll(() => lit(page)).toBe("Remind me");
		await touch.up();
		await expect(menu(page)).toHaveCount(0);
		expect(await seen(page)).toEqual({ ran: ["Remind me"], steps: 2 });
	});

	test("held and let go where it is, it stays open", async ({ page }) => {
		await openPage(page);
		const touch = await finger(page);
		await touch.down(await buttonAt(page));
		await settled(page);
		await touch.up();
		await page.waitForTimeout(500);
		await expect(menu(page)).toHaveCount(1);
		expect((await seen(page)).ran).toEqual([]);
		// The next tap is meant.
		await menu(page).getByRole("menuitem", { name: "Lines" }).tap();
		await expect(menu(page)).toHaveCount(0);
		expect((await seen(page)).ran).toEqual(["Lines"]);
	});

	test("the light stays on the last item over a line and over a grey one, and goes out outside", async ({
		page,
	}) => {
		await openPage(page);
		await page.getByRole("button", { name: "More" }).tap();
		await settled(page);
		const touch = await finger(page);
		const lines = await middle(page, "Lines");
		const line = await menu(page).locator("hr").nth(1).boundingBox();
		await touch.down(await middle(page, "Export…"));
		await touch.move(lines);
		await touch.move({ x: lines.x, y: line?.y ?? 0 });
		await expect.poll(() => lit(page)).toBe("Lines");
		await touch.move(await middle(page, "Grey"));
		await expect.poll(() => lit(page)).toBe("Lines");
		await touch.move({ x: lines.x, y: 655 });
		await expect.poll(() => lit(page)).toBeNull();
		await expect(menu(page)).toHaveAttribute("data-held");
		// Back in one go: read off the menu in its own shape.
		await touch.move(lines);
		await expect.poll(() => lit(page)).toBe("Lines");
		await touch.move({ x: lines.x, y: 655 });
		await touch.up();
		await expect(menu(page)).not.toHaveAttribute("data-held");
		await expect(menu(page)).toHaveCount(1);
		expect((await seen(page)).ran).toEqual([]);
	});

	test("an item that opens another menu does so in place", async ({ page }) => {
		await openPage(page);
		const touch = await finger(page);
		await touch.down(await buttonAt(page));
		await settled(page);
		const first = await menu(page).boundingBox();
		await touch.move(await middle(page, "Export…"));
		await touch.up();
		await menu(page).getByRole("menuitem", { name: "PDF" }).waitFor();
		await settled(page);
		const second = await menu(page).boundingBox();
		expect(second?.x).toBeCloseTo(first?.x ?? 0, 0);
		expect(second?.y).toBeCloseTo(first?.y ?? 0, 0);
		await expect(page.locator(".ui-top-right")).toHaveCSS("opacity", "0");
	});

	test("one that is too long is scrolled by a finger in it", async ({
		page,
	}) => {
		await openPage(page, "long");
		await page.getByRole("button", { name: "More" }).tap();
		await settled(page);
		const scroller = menu(page).locator(".ui-popover-scroll");
		await expect(scroller).not.toHaveAttribute("data-still");
		const touch = await finger(page);
		const from = await middle(page, "Row 5");
		await touch.down(from);
		for (let i = 1; i <= 8; i++)
			await touch.move({ x: from.x, y: from.y - i * 25 });
		await touch.up();
		await expect
			.poll(() => scroller.evaluate((el) => el.scrollTop))
			.toBeGreaterThan(80);
		expect((await seen(page)).ran).toEqual([]);
		await expect(menu(page)).toHaveCount(1);
	});
});

test.describe("with a mouse", () => {
	test("it opens below its button, and lights what is under it", async ({
		page,
	}) => {
		await openPage(page);
		const button = page.getByRole("button", { name: "More" });
		const island = await page.locator(".ui-top-right").boundingBox();
		await button.click();
		await settled(page);
		const box = await menu(page).boundingBox();
		expect(box?.y).toBeGreaterThan((island?.y ?? 0) + (island?.height ?? 0));
		await menu(page).getByRole("menuitem", { name: "Lines" }).hover();
		await expect.poll(() => lit(page)).toBe("Lines");
		await menu(page).getByRole("menuitem", { name: "Lines" }).click();
		await expect(menu(page)).toHaveCount(0);
		expect(await seen(page)).toEqual({ ran: ["Lines"], steps: 0 });
	});

	test("the keyboard works as before", async ({ page }) => {
		await openPage(page);
		await page.getByRole("button", { name: "More" }).focus();
		await page.keyboard.press("Enter");
		await settled(page);
		await page.keyboard.press("ArrowUp");
		await page.keyboard.press("Enter");
		await expect(menu(page)).toHaveCount(0);
		expect((await seen(page)).ran).toEqual(["Delete"]);
	});
});

test.describe("liquid glass", () => {
	const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];
	test.use(phone);

	const withPictures = async (page: Page, wait = 0) => {
		await page.exposeFunction("shot", async () => {
			const shot = await page.screenshot({ type: "jpeg", scale: "css" });
			await new Promise((done) => setTimeout(done, wait));
			return shot.toString("base64");
		});
	};

	test("bends a picture of the page, taken as the finger came down", async ({
		page,
	}) => {
		await withPictures(page);
		await openPage(page, "liquid");
		await page.getByRole("button", { name: "More" }).tap();
		await expect(menu(page)).toHaveAttribute("data-lens");
		const inked = await menu(page)
			.locator("canvas")
			.evaluate((canvas: HTMLCanvasElement) => {
				const { width, height } = canvas;
				const pen = canvas.getContext("2d");
				const at = (x: number, y: number) => [
					...(pen?.getImageData(x * width, y * height, 1, 1).data ?? []),
				];
				return { corner: at(0, 0)[3], middle: at(0.5, 0.5) };
			});
		expect(inked.corner).toBe(0);
		expect(inked.middle[3]).toBe(255);
	});

	test("is behind the panel of + too, and is drawn again as that grows", async ({
		page,
	}) => {
		await withPictures(page);
		await openPage(page, "liquid");
		await page.addStyleTag({
			content: readFileSync(
				`${packages}float-glass/src/editor.css`,
				"utf8",
			).replace(/@import[^;]+;/, ""),
		});
		const look = (name: string) =>
			page.evaluate(async (name) => {
				document.querySelector(".folio-layer")?.remove();
				const layer = document.createElement("div");
				layer.className = "folio-layer";
				layer.dataset.skin = "float-glass";
				layer.innerHTML = `<div class="fo-dock" data-open style="position:fixed;top:600px;left:0;width:100%"><div class="fo-dock-popover" data-panel="${name}" data-open style="position:absolute;bottom:100%;left:12px;height:200px"><div class="fo-dock-grid"><button>One</button></div></div></div>`;
				document.body.append(layer);
				const panel = layer.querySelector<HTMLElement>(".fo-dock-popover");
				if (!panel) return;
				window.panels.press(name);
				window.panels.open(panel);
			}, name);
		const panel = page.locator(".fo-dock-popover");
		const lens = panel.locator("canvas");
		await look("insert");
		await expect(panel).toHaveAttribute("data-lens");
		const heightOf = () =>
			lens.evaluate(
				(el: HTMLCanvasElement) => el.height / window.devicePixelRatio,
			);
		expect(await heightOf()).toBeCloseTo(200, 0);
		await panel.evaluate((el) => {
			el.style.height = "260px";
		});
		await expect.poll(heightOf).toBeCloseTo(260, 0);
		// That one changes the text behind it: a picture would soon be wrong.
		await look("format");
		await page.waitForTimeout(300);
		await expect(lens).toHaveCount(0);
		await expect(panel).not.toHaveCSS("backdrop-filter", "none");
	});

	test("the page says how clear it is: buttons, menus, and the picture bent in them", async ({
		page,
	}) => {
		// Black behind it: what comes through makes the milk darker.
		await page.exposeFunction("shot", () =>
			page.evaluate(() => {
				const black = document.createElement("canvas");
				[black.width, black.height] = [innerWidth, innerHeight];
				black.getContext("2d")?.fillRect(0, 0, innerWidth, innerHeight);
				return black.toDataURL().split(",")[1];
			}),
		);
		await openPage(page, "liquid");
		const look = async (level: string) => {
			await page.evaluate((to) => {
				const { dataset, style } = document.documentElement;
				dataset.liquid = "on";
				if (to) style.setProperty("--ui-clear-level", to);
			}, level);
			const glass = (selector: string) =>
				page.locator(selector).evaluate((el) => {
					const { backgroundColor, backdropFilter } = getComputedStyle(el);
					return {
						milk: Number(/([\d.]+)\)$/.exec(backgroundColor)?.[1]),
						blur: Number.parseFloat(backdropFilter.slice(5)),
					};
				});
			const island = await glass(".ui-top-right");
			await page.getByRole("button", { name: "More" }).tap();
			await expect(menu(page)).toHaveAttribute("data-lens");
			const own = await glass(".ui-popover-menu");
			const drawn = await menu(page)
				.locator("canvas")
				.evaluate((canvas: HTMLCanvasElement) => {
					const pen = canvas.getContext("2d");
					const [x, y] = [canvas.width / 2, canvas.height / 2];
					return (pen?.getImageData(x, y, 1, 1).data[0] ?? 0) / 255;
				});
			await page.touchscreen.tap(30, 640);
			await expect(menu(page)).toHaveCount(0);
			return { island, own, drawn };
		};
		const agreed = await look("");
		expect(agreed.island.milk).toBeCloseTo(0.56);
		expect(agreed.island.blur).toBe(4);
		expect(agreed.own.milk).toBeCloseTo(0.56);
		expect(agreed.own.blur).toBe(13);
		expect(agreed.drawn).toBeCloseTo(0.7, 1);
		const most = await look("2");
		expect(most.island.milk).toBeCloseTo(0.12);
		// A tool over words can still be read.
		expect(most.island.blur).toBe(3);
		expect(most.own.milk).toBeCloseTo(0.36);
		expect(most.drawn).toBeCloseTo(0.5, 1);
		const least = await look("0.5");
		expect(least.island.milk).toBeCloseTo(0.78);
		expect(least.drawn).toBeCloseTo(0.8, 1);
	});

	test("is frosted glass without a picture, and also after the page moved on", async ({
		page,
	}) => {
		await openPage(page, "liquid");
		await page.getByRole("button", { name: "More" }).tap();
		await settled(page);
		await expect(menu(page)).not.toHaveAttribute("data-lens");
		await expect(menu(page)).not.toHaveCSS("backdrop-filter", "none");
	});
});

test.describe("glass that bends the page itself", () => {
	test.skip(({ browserName }) => browserName !== "chromium", "only Chrome can");
	const filterOf = (page: Page, selector: string) =>
		page
			.locator(selector)
			.last()
			.evaluate((el: HTMLElement) => el.style.backdropFilter);

	test("what matches is bent, a menu that opens later too, until it ends", async ({
		page,
	}) => {
		await openPage(page);
		await page.evaluate(() => {
			const stop = window.bendGlass(".ui-glass");
			window.addEventListener("stop", () => stop?.());
		});
		await expect
			.poll(() => filterOf(page, ".ui-top-right"))
			.toContain("url(");
		await page.getByRole("button", { name: "More" }).click();
		await expect
			.poll(() => filterOf(page, ".ui-popover-menu"))
			.toContain("url(");
		await settled(page);

		// The same without the map is another picture: the filter does draw.
		const box = await menu(page).boundingBox();
		if (!box) throw new Error("no menu");
		const clip = { ...box, width: 24 };
		const bent = await page.screenshot({ clip });
		await menu(page).evaluate((el: HTMLElement) => {
			el.style.backdropFilter = el.style.backdropFilter.replace(
				/url\([^)]*\)/,
				"",
			);
		});
		expect(bent.equals(await page.screenshot({ clip }))).toBe(false);

		await page.evaluate(() => window.dispatchEvent(new Event("stop")));
		expect(await filterOf(page, ".ui-top-right")).toBe("");
		expect(await page.locator("filter").count()).toBe(0);
	});

	test("without glass nothing is bent", async ({ page }) => {
		await openPage(page);
		await page.evaluate(() => {
			document.documentElement.dataset.glass = "off";
			window.bendGlass(".ui-glass");
		});
		await page.waitForTimeout(200);
		expect(await filterOf(page, ".ui-top-right")).toBe("");
	});

	test("a browser that only takes the filter is left alone", async ({
		page,
	}) => {
		await page.addInitScript(() =>
			Object.defineProperty(navigator, "userAgent", {
				value: "Mozilla/5.0 (Macintosh) AppleWebKit/605 Version/26 Safari/605",
			}),
		);
		await openPage(page);
		expect(await page.evaluate(() => window.bendGlass(".ui-glass"))).toBeNull();
	});
});

test.describe("the light under a finger", () => {
	const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];
	test.use(phone);
	test.skip(({ browserName }) => browserName !== "chromium", "touches need CDP");
	const seenLight = (page: Page) =>
		page.evaluate(() => {
			const el = document.querySelector("[data-light] > i[aria-hidden]");
			return el ? Number(getComputedStyle(el).opacity) : 0;
		});
	const at = async (page: Page, name: string) => {
		const box = await page.getByRole("button", { name }).boundingBox();
		if (!box) throw new Error(`${name} is not there`);
		return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
	};

	test("it is there while the finger is on the bar", async ({ page }) => {
		await openPage(page);
		await page.evaluate(() => void window.lightGlass(".ui-layer .ui-glass"));
		const hand = await finger(page);
		const share = await at(page, "Share");
		await hand.down(share);
		await expect.poll(() => seenLight(page)).toBe(1);
		await hand.move({ x: share.x, y: share.y + 120 });
		await expect.poll(() => seenLight(page)).toBe(0);
		await hand.up();
		await hand.down(share);
		await expect.poll(() => seenLight(page)).toBe(1);
		await hand.up();
		await expect.poll(() => seenLight(page)).toBe(0);
	});

	test("a short tap is seen, and dies away after it", async ({ page }) => {
		await openPage(page);
		await page.evaluate(() => void window.lightGlass(".ui-layer .ui-glass"));
		const share = await at(page, "Share");
		const hand = await finger(page);
		// The most that is seen of it, counted from when the finger is lifted.
		await page.evaluate(() => {
			const film: number[][] = [];
			Object.assign(window, { film });
			document.addEventListener("pointerup", () => {
				const from = performance.now();
				const look = () => {
					const el = document.querySelector("[data-light] > i[aria-hidden]");
					film.push([
						performance.now() - from,
						el ? Number(getComputedStyle(el).opacity) : 0,
					]);
					if (performance.now() - from < 1200) requestAnimationFrame(look);
				};
				look();
			});
		});
		await hand.down(share);
		await hand.up();
		await page.waitForTimeout(1400);
		const film = await page.evaluate(
			() => (window as unknown as { film: number[][] }).film,
		);
		expect(Math.max(...film.map(([, seen]) => seen))).toBeGreaterThan(0.95);
		// Still there a good while after, and gone at the end.
		expect(film.some(([time, seen]) => time > 250 && seen > 0.2)).toBe(true);
		expect(film.at(-1)?.[1]).toBe(0);
		await expect(page.locator("[data-light]")).toHaveCount(0);
	});

	test("the bar gives way to the finger, and bounces when let go", async ({
		page,
	}) => {
		await openPage(page);
		await page.evaluate(() => {
			window.lightGlass(".ui-layer .ui-glass");
			const film: number[] = [];
			Object.assign(window, { film });
			document.addEventListener("pointerup", () => {
				const look = () => {
					const bar = document.querySelector(".ui-top-right");
					if (bar)
						film.push(
							Number.parseFloat(getComputedStyle(bar).scale) || 1,
						);
					if (film.length < 70) requestAnimationFrame(look);
				};
				look();
			});
		});
		const bar = page.locator(".ui-top-right");
		const look = (of: "scale" | "translate") =>
			bar.evaluate((el, name) => {
				const [x, y = x] = getComputedStyle(el)
					[name].split(" ")
					.map((part) => Number.parseFloat(part) || 0);
				return { x, y };
			}, of);
		const share = await at(page, "Share");
		const hand = await finger(page);
		await hand.down(share);
		await page.waitForTimeout(400);
		expect((await look("scale")).x).toBeGreaterThan(1.05);
		const tool = page.getByRole("button", { name: "Share" });
		// The color under it is as large as the button: a ring showed around it.
		const rims = await tool.evaluate((el) => {
			const color = document.querySelector(
				'[data-light] i[style*="--ui-light-tone"]',
			);
			if (!color) return [99];
			const [a, b] = [el, color].map((each) => each.getBoundingClientRect());
			return [a.x - b.x, a.y - b.y, a.width - b.width, a.height - b.height];
		});
		for (const rim of rims) expect(Math.abs(rim)).toBeLessThan(0.5);
		await hand.move({ x: share.x, y: share.y + 14 });
		await page.waitForTimeout(250);
		const pulled = await look("translate");
		expect(pulled.y).toBeGreaterThan(1);
		expect(pulled.y).toBeLessThan(7);
		await hand.up();
		await page.waitForTimeout(1300);
		const film = await page.evaluate(
			() => (window as unknown as { film: number[] }).film,
		);
		// Smaller than itself for a moment, and nothing of it stays.
		expect(Math.min(...film)).toBeLessThan(0.98);
		await expect(bar).toHaveCSS("scale", "none");
		await expect(bar).toHaveCSS("translate", "none");
	});

	test("it stays with a finger that scrolls the bar", async ({ page }) => {
		await openPage(page);
		await page.evaluate(() => void window.lightGlass(".ui-layer .ui-glass"));
		await page.locator(".ui-top-right").evaluate((bar) => {
			(bar as HTMLElement).style.width = "60px";
			(bar as HTMLElement).style.overflowX = "auto";
			(bar as HTMLElement).style.touchAction = "pan-x";
			(bar as HTMLElement).style.justifyContent = "flex-start";
			for (const el of bar.children) (el as HTMLElement).style.flex = "none";
		});
		await page.evaluate(() =>
			document.addEventListener("pointercancel", () => {
				document.body.dataset.scrolls = "";
			}),
		);
		const share = await at(page, "Share");
		const hand = await finger(page);
		await hand.down(share);
		for (const by of [6, 12, 18, 24, 30]) {
			await hand.move({ x: share.x - by, y: share.y });
			await page.waitForTimeout(30);
		}
		await expect(page.locator("body")).toHaveAttribute("data-scrolls", "");
		await page.waitForTimeout(300);
		expect(await seenLight(page)).toBe(1);
		await hand.up();
		await expect.poll(() => seenLight(page)).toBe(0);
		await expect(page.locator("[data-light]")).toHaveCount(0);
	});

	test("a menu that opens under the finger puts it out", async ({ page }) => {
		await openPage(page);
		await page.evaluate(() => void window.lightGlass(".ui-layer .ui-glass"));
		const hand = await finger(page);
		await hand.down(await at(page, "More"));
		await expect(menu(page)).toBeVisible();
		await settled(page);
		await hand.move(await middle(page, "Lines"));
		await expect.poll(() => seenLight(page)).toBe(0);
		expect(await lit(page)).toBe("Lines");
		await hand.up();
		await expect.poll(() => seen(page)).toMatchObject({ ran: ["Lines"] });
	});


});

test.describe("the light on a bar of buttons", () => {
	const lightOn = (page: Page) =>
		page.evaluate(() => {
			const stop = window.lightGlass(".ui-layer .ui-glass");
			window.addEventListener("stop", stop);
		});
	/** Where the color of the tool is now, and how much of it is seen. */
	const pill = (page: Page) =>
		page.evaluate(() => {
			const el = document.querySelector(
				'[aria-hidden="true"] > i[style*="--ui-light-tone"]',
			);
			if (!el) return null;
			const { left, top, width } = el.getBoundingClientRect();
			const seen =
				Number(getComputedStyle(el).opacity) *
				Number(getComputedStyle(el.parentElement as Element).opacity);
			return [left, top, width, seen].map(Math.round);
		});
	const over = async (page: Page, name: string) => {
		const box = await page.getByRole("button", { name }).boundingBox();
		if (!box) throw new Error(`${name} is not there`);
		return [box.x, box.y, box.width, 1].map(Math.round);
	};

	test("it goes along with the mouse, and leaves nothing behind", async ({
		page,
	}) => {
		await openPage(page);
		await lightOn(page);
		const before = await page.locator(".ui-top-right").innerHTML();
		for (const name of ["Share", "More"]) {
			await page.getByRole("button", { name }).hover();
			await expect.poll(() => pill(page)).toEqual(await over(page, name));
		}
		// The button's own grey would be a second one.
		await expect(page.getByRole("button", { name: "More" })).toHaveCSS(
			"background-color",
			"rgba(0, 0, 0, 0)",
		);
		await page.mouse.move(300, 400);
		await expect
			.poll(() => page.locator(".ui-top-right").innerHTML())
			.toBe(before);
		await expect(page.locator("[data-light]")).toHaveCount(0);
		await page.evaluate(() => window.dispatchEvent(new Event("stop")));
		await page.getByRole("button", { name: "Share" }).hover();
		expect(await pill(page)).toBeNull();
	});

	test("the icons on it are as clear as without it", async ({ page }) => {
		await openPage(page);
		const darkest = async () => {
			const box = await page
				.getByRole("button", { name: "Share" })
				.boundingBox();
			if (!box) throw new Error("no button");
			const shot = await page.screenshot({ clip: box });
			return page.evaluate(async (data) => {
				const image = new Image();
				image.src = `data:image/png;base64,${data}`;
				await image.decode();
				const canvas = document.createElement("canvas");
				[canvas.width, canvas.height] = [image.width, image.height];
				const pen = canvas.getContext("2d");
				if (!pen) return [];
				pen.drawImage(image, 0, 0);
				const { data: all } = pen.getImageData(0, 0, image.width, image.height);
				const greens = [];
				for (let i = 1; i < all.length; i += 4) greens.push(all[i]);
				return greens.sort((a, b) => a - b).slice(0, 60);
			}, shot.toString("base64"));
		};
		const plain = await darkest();
		await lightOn(page);
		await page.evaluate(() =>
			document.documentElement.style.setProperty("--ui-light-level", "2"),
		);
		await page.getByRole("button", { name: "Share" }).hover();
		await page.waitForTimeout(400);
		const lighted = await darkest();
		for (const [i, value] of plain.entries())
			expect(Math.abs(value - lighted[i])).toBeLessThan(12);
	});

	test("the color of a button goes with it, and out with it", async ({
		page,
	}) => {
		await openPage(page);
		await lightOn(page);
		const share = page.getByRole("button", { name: "Share" });
		await share.hover();
		await expect.poll(() => pill(page)).toEqual(await over(page, "Share"));
		await share.evaluate((el) => {
			el.style.transform = "translateX(-24px)";
		});
		await expect.poll(() => pill(page)).toEqual(await over(page, "Share"));
		await share.evaluate((el) => el.remove());
		await expect.poll(async () => (await pill(page))?.[3] ?? 0).toBe(0);
	});

	test("it goes where the bar goes, swollen or away", async ({ page }) => {
		await openPage(page);
		await lightOn(page);
		const share = page.getByRole("button", { name: "Share" });
		const apart = () =>
			page.evaluate(() => {
				const bar = document.querySelector(".ui-top-right");
				const box = bar?.getBoundingClientRect();
				const light = bar
					?.querySelector(":scope > i[aria-hidden]")
					?.getBoundingClientRect();
				if (!box || !light) return 99;
				return Math.max(
					Math.abs(box.x - light.x),
					Math.abs(box.y - light.y),
					Math.abs(box.width - light.width),
				);
			});
		await share.hover();
		await page.mouse.down();
		await page.waitForTimeout(350);
		expect(await apart()).toBeLessThan(1);
		await page.mouse.up();
		await page.evaluate(() => {
			const bar = document.querySelector<HTMLElement>(".ui-top-right");
			if (bar) bar.style.top = "560px";
		});
		expect(await apart()).toBeLessThan(1);
		await page.evaluate(() => document.querySelector(".ui-top-right")?.remove());
		expect(await pill(page)).toBeNull();
	});

	test("in a bar that scrolls it stays where the bar is seen", async ({
		page,
	}) => {
		await openPage(page);
		await lightOn(page);
		await page.locator(".ui-top-right").evaluate((bar) => {
			(bar as HTMLElement).style.width = "50px";
			(bar as HTMLElement).style.overflowX = "auto";
			(bar as HTMLElement).style.justifyContent = "flex-start";
			for (const el of bar.children) (el as HTMLElement).style.flex = "none";
		});
		const apart = () =>
			page.locator(".ui-top-right").evaluate((bar) => {
				const light = bar.querySelector(":scope > i[aria-hidden]");
				if (!light) return 99;
				const inner = bar.getBoundingClientRect().left + bar.clientLeft;
				return Math.abs(light.getBoundingClientRect().left - inner);
			});
		await page.getByRole("button", { name: "Share" }).hover();
		expect(await apart()).toBeLessThan(1);
		const far = await page.locator(".ui-top-right").evaluate((bar) => {
			bar.scrollLeft = 30;
			return bar.scrollLeft;
		});
		expect(far).toBeGreaterThan(10);
		await expect.poll(apart).toBeLessThan(1);
	});

	test("a pressed bar swells and comes back; one with a menu stays", async ({
		page,
	}) => {
		await openPage(page);
		await lightOn(page);
		const scale = () =>
			page
				.locator(".ui-top-right")
				.evaluate((el) => Number(getComputedStyle(el).scale) || 1);
		await page.getByRole("button", { name: "Share" }).hover();
		await page.mouse.down();
		await expect.poll(scale).toBeGreaterThan(1.05);
		await page.mouse.up();
		await expect.poll(scale).toBe(1);
		await page.getByRole("button", { name: "More" }).click();
		expect(await scale()).toBe(1);
		await expect(menu(page)).toBeVisible();
	});

	test("the page says how strong it is", async ({ page }) => {
		await openPage(page);
		const color = () =>
			page.evaluate(() => {
				const el = document.createElement("i");
				el.style.background = "var(--ui-light-halo)";
				document.body.append(el);
				const { backgroundColor } = getComputedStyle(el);
				el.remove();
				return backgroundColor;
			});
		expect(await color()).toBe("rgba(255, 255, 255, 0.45)");
		await page.evaluate(() =>
			document.documentElement.style.setProperty("--ui-light-level", "2"),
		);
		expect(await color()).toBe("rgba(255, 255, 255, 0.9)");
	});
});
