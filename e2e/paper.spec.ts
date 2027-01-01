import { readFileSync } from "node:fs";
import { devices, expect, type Page, test } from "@playwright/test";

/*
 * What is behind the text (packages/paper): chosen in the settings, kept in the
 * document, and the same in the editor, the preview and the renderer.
 */

const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];
const dists: Record<string, URL> = {
	paper: new URL("../packages/paper/dist/", import.meta.url),
	glass: new URL("../packages/float-glass/dist/", import.meta.url),
	"": new URL("../packages/folio/dist/", import.meta.url),
};
const glass = process.env.E2E_SKIN === "float-glass";
const PATTERNS = ["dots", "grid", "lines"] as const;

async function open(page: Page, note = "", options = "{}") {
	await page.route("http://folio.test/**", (route) => {
		const [, dir, file] =
			new URL(route.request().url()).pathname.match(
				/^\/(?:(paper|glass)\/)?(.*)$/,
			) ?? [];
		if (file)
			return route.fulfill({
				contentType: file.endsWith(".css") ? "text/css" : "text/javascript",
				body: readFileSync(new URL(file, dists[dir ?? ""])),
			});
		// The plugin's stylesheet comes first: the order must not matter.
		return route.fulfill({
			contentType: "text/html",
			body: `<!doctype html><html lang="zh"${glass ? ' data-skin="float-glass"' : ""}><head><meta charset="utf-8"><link rel="icon" href="data:,"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/paper/style.css"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/glass/style.css"><style>body{margin:0}</style></head><body><div id="a" style="height:100vh"></div><div id="b" style="height:300px"></div><script type="module">
import { createEditor } from "/folio.standalone.js";
import { installPlugin } from "/core.js";
import { renderDocument } from "/render.js";
${glass ? 'import { floatGlass } from "/glass/index.js";' : ""}
import { paperPlugin, setPaper } from "/paper/index.js";
import { paperReader } from "/paper/reader.js";
// As a page does that has only the renderer.
installPlugin(paperReader);
window.renderDocument = renderDocument;
window.setPaper = setPaper;
window.a = createEditor("#a", { locale: "zh", header: ["settings"], ${glass ? "skin: floatGlass," : ""} plugins: [paperPlugin()], defaultValue: ${JSON.stringify(note)}, ...(${options}) });
</script></body></html>`,
		});
	});
	await page.goto("http://folio.test/");
	await page.locator(".fo-scroller").first().waitFor();
}

// biome-ignore lint/suspicious/noExplicitAny: the page's globals
type Globals = any;
const run = <T>(page: Page, what: (w: Globals, arg: string) => T, arg = "") =>
	page.evaluate(
		([source, arg]) => new Function("w", "arg", `return (${source})(w, arg)`)(window, arg),
		[what.toString(), arg],
	) as Promise<Awaited<T>>;
const set = (page: Page, pattern: string) =>
	run(page, (w, arg) => w.setPaper(w.a, arg), pattern);
const types = (page: Page) =>
	run(page, (w) => w.a.getBlocks().map((b: { type: string }) => b.type));
const scroller = (page: Page) => page.locator("#a .fo-scroller").last();
const image = (page: Page, selector: string) =>
	page
		.locator(selector)
		.last()
		.evaluate((el) => {
			const style = getComputedStyle(el);
			return [
				style.backgroundImage,
				style.backgroundSize,
				style.backgroundPosition,
				style.backgroundAttachment,
			].join(" | ");
		});
const settings = async (page: Page) => {
	await page.locator('[aria-label="显示设置"]').first().click();
	return page.getByRole("group", { name: "页面背景" });
};

test("is blank until one is chosen, in the settings", async ({ page }) => {
	await open(page, "# 题\n\n字");
	expect(await image(page, "#a .fo-scroller")).toContain("none");
	const row = await settings(page);
	await expect(row.getByRole("button")).toHaveText([
		"空白",
		"点阵",
		"方格",
		"横线",
	]);
	await expect(row.getByText("空白")).toHaveAttribute("aria-pressed", "true");
	// Below its name it is as wide as the panel, and the four are alike.
	// Not by what is on the screen: the panel is still growing.
	const wide = (el: Element) => (el as HTMLElement).offsetWidth;
	const outer = await row.evaluate((el) => {
		const style = getComputedStyle(el.parentElement as Element);
		return (
			(el.parentElement as Element).clientWidth -
			Number.parseFloat(style.paddingLeft) -
			Number.parseFloat(style.paddingRight)
		);
	});
	expect(Math.abs((await row.evaluate(wide)) - outer)).toBeLessThan(1);
	const each = await row
		.getByRole("button")
		.evaluateAll((all) => all.map((el) => (el as HTMLElement).offsetWidth));
	expect(Math.max(...each) - Math.min(...each)).toBeLessThan(2);
	for (const [label, name] of [
		["点阵", "dots"],
		["方格", "grid"],
		["横线", "lines"],
	]) {
		await row.getByText(label).click();
		await expect(row.getByText(label)).toHaveAttribute("aria-pressed", "true");
		await expect(scroller(page)).toHaveClass(new RegExp(`yp-${name}`));
		expect(await image(page, "#a .fo-scroller")).toContain("gradient");
	}
	await row.getByText("空白").click();
	await expect(scroller(page)).not.toHaveClass(/yp-/);
	expect(await types(page)).toEqual(["heading", "paragraph"]);
});

test("moves nothing of the text", async ({ page }) => {
	await open(page, "# 题\n\n字\n\n1. 一\n2. 二");
	const tops = () =>
		page
			.locator("#a [data-rich]")
			.evaluateAll((all) => all.map((el) => el.getBoundingClientRect().top));
	const before = await tops();
	await set(page, "grid");
	await expect(scroller(page)).toHaveClass(/yp-grid/);
	expect(await tops()).toEqual(before);
});

test("is one step to undo", async ({ page }) => {
	await open(page, "字");
	await set(page, "dots");
	await set(page, "lines");
	await run(page, (w) => w.a.undo());
	await expect(scroller(page)).toHaveClass(/yp-dots/);
	await run(page, (w) => w.a.undo());
	await expect(scroller(page)).not.toHaveClass(/yp-/);
	await run(page, (w) => w.a.redo());
	await expect(scroller(page)).toHaveClass(/yp-dots/);
	expect(await types(page)).toEqual(["paragraph", "paper"]);
});

for (const pattern of PATTERNS)
	test(`${pattern}: the same in the preview and the renderer`, async ({
		page,
	}) => {
		await open(page, "字");
		await set(page, pattern);
		const own = await image(page, "#a .fo-scroller");
		expect(own).toContain("gradient");
		for (const mode of ["preview", "split"]) {
			await run(page, (w, arg) => w.a.setMode(arg), mode);
			await expect(scroller(page)).toHaveClass(new RegExp(`yp-${pattern}`));
			expect(await image(page, "#a .fo-editor-scroller")).toBe(own);
		}
		for (const virtualize of ["", "1"]) {
			await run(
				page,
				(w, arg) => {
					w.view?.destroy();
					w.view = w.renderDocument(w.document.querySelector("#b"), {
						markdown: w.a.getMarkdown(),
						className: "own",
						virtualize: Boolean(arg),
					});
				},
				virtualize,
			);
			await expect(page.locator("#b .folio-view")).toHaveClass(
				`folio-view own yp-${pattern}`,
			);
			expect(await image(page, "#b .folio-view")).toBe(own);
		}
		// And it goes when the document has none any more.
		await run(page, (w) => w.view.update({ markdown: "字" }));
		await expect(page.locator("#b .folio-view")).toHaveClass("folio-view own");
	});

test("stays when all of the text is deleted, and when it is undone", async ({
	page,
}) => {
	await open(page, "一\n\n二");
	await set(page, "dots");
	await run(page, (w) => w.a.selectAll());
	await page.locator("#a .fo-block-list").focus();
	await run(page, (w) => {
		const { store } = w.a;
		const all = w.a.getBlocks();
		store.selectBlocks(all[0].id, all[all.length - 1].id);
	});
	await page.keyboard.press("Backspace");
	await expect.poll(() => types(page)).toEqual(["paragraph", "paper"]);
	await expect(scroller(page)).toHaveClass(/yp-dots/);
	await run(page, (w) => w.a.undo());
	expect(await types(page)).toEqual(["paragraph", "paragraph", "paper"]);
});

test("an empty page is still one, with its hint", async ({ page }) => {
	await open(page);
	const hint = () =>
		page
			.locator("#a [data-rich]")
			.first()
			.evaluate((el) => getComputedStyle(el, "::before").content);
	const before = await hint();
	expect(before).not.toBe("none");
	await set(page, "lines");
	await expect(scroller(page)).toHaveClass(/yp-lines/);
	expect(await hint()).toBe(before);
	// A click far below goes on in it, and makes no line behind.
	const box = await scroller(page).boundingBox();
	if (!box) throw new Error("no page");
	await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.7);
	await page.keyboard.type("字");
	expect(await types(page)).toEqual(["paragraph", "paper"]);
	expect(await run(page, (w) => w.a.getBlocks()[0].content[0].text)).toBe("字");
});

test("one who only reads sees it, and cannot change it", async ({ page }) => {
	await open(
		page,
		'字\n\n```block:paper\n{"props":{"pattern":"grid"}}\n```',
		"{ readOnly: true }",
	);
	await expect(scroller(page)).toHaveClass(/yp-grid/);
	await expect(await settings(page)).toHaveCount(0);
});

/**
 * Where the lines are, from the upper edge of the first words and as on a page
 * that is not larger: read off the screen, at its left edge.
 */
async function linesOnScreen(page: Page) {
	const shot = (await page.screenshot()).toString("base64");
	return page.evaluate(async (shot) => {
		const picture = new Image();
		picture.src = `data:image/png;base64,${shot}`;
		await picture.decode();
		const canvas = document.createElement("canvas");
		canvas.width = 1;
		canvas.height = picture.height;
		const ctx = canvas.getContext("2d");
		if (!ctx) throw new Error("no canvas");
		ctx.drawImage(picture, -3, 0);
		const { data } = ctx.getImageData(0, 0, 1, picture.height);
		const words = document.querySelector("#a [data-rich]") as HTMLElement;
		const box = words.getBoundingClientRect();
		const zoom = box.width / words.offsetWidth;
		const lines: number[] = [];
		// Below the bar at the top; the lower edge of each line.
		for (let y = 140; y < picture.height - 80; y++)
			if (data[y * 4] < 240 && data[(y + 1) * 4] >= 240)
				lines.push((y + 1 - box.top) / zoom);
		return { zoom, lines };
	}, shot);
}

for (const width of [1100, 390])
	test(`${width}px: is drawn larger with the text while one draws`, async ({
		page,
	}) => {
		await page.setViewportSize({ width, height: 760 });
		await open(
			page,
			Array.from({ length: 60 }, (_, i) => `第 ${i} 段`).join("\n\n"),
		);
		await set(page, "lines");
		await expect(scroller(page)).toHaveClass(/yp-lines/);
		const phase = ({ lines }: { lines: number[] }) => ((lines[0] % 28) + 28) % 28;
		const apart = (a: number, b: number) =>
			Math.min(Math.abs(a - b), 28 - Math.abs(a - b));
		const writing = await linesOnScreen(page);
		expect(writing.lines.length).toBeGreaterThan(5);

		await run(page, (w) => {
			w.cover = w.a.openCover({ name: "test", title: "", render() {} });
		});
		const drawing = await linesOnScreen(page);
		expect(apart(phase(drawing), phase(writing))).toBeLessThan(0.6);

		// From the left edge: the words do not come to where the lines are read.
		for (const zoom of ["1.01", "1.5", "2", "4"]) {
			await run(page, (w, arg) => w.cover.magnify(Number(arg), { x: 0, y: 380 }), zoom);
			const larger = await linesOnScreen(page);
			expect(larger.zoom).toBeCloseTo(Number(zoom), 1);
			// As far from each other as the words are, and at the same words.
			for (let i = 1; i < larger.lines.length; i++)
				expect(
					Math.abs(larger.lines[i] - larger.lines[i - 1] - 28),
				).toBeLessThan(1.1);
			expect(apart(phase(larger), phase(writing))).toBeLessThan(1.1);
			// One picture, not two over each other.
			expect(await image(page, "#a .fo-scroller")).toContain("none");
		}
		await run(page, (w) => w.cover.close());
		const after = await linesOnScreen(page);
		expect(after.zoom).toBeCloseTo(1, 2);
		expect(apart(phase(after), phase(writing))).toBeLessThan(0.6);
		expect(await image(page, "#a .fo-scroller")).toContain("gradient");
		expect(
			await page.locator("#a .fo-page").evaluate((el) => el.getAttribute("style")),
		).toBeFalsy();
	});

test("is told in the history", async ({ page }) => {
	await open(page, "字", "{ storageKey: 'paper' }");
	await run(page, (w) => w.a.saveVersion("一"));
	await set(page, "dots");
	await run(page, (w) => w.a.openHistory());
	const note = page.locator(".yp-note:visible");
	await expect(note.first()).toHaveText("页面背景：点阵");
});

test.describe("on a phone", () => {
	test.use(phone);
	test("chosen with a finger", async ({ page }) => {
		await open(page, "字");
		await page.locator('[aria-label="显示设置"]').first().tap();
		const row = page.getByRole("group", { name: "页面背景" });
		await row.getByText("方格").tap();
		await expect(scroller(page)).toHaveClass(/yp-grid/);
		// All four are on the screen; the panel scrolls, so to a part of a pixel.
		for (const button of await row.getByRole("button").all())
			await expect(button).toBeInViewport({ ratio: 0.95 });
	});
});

test("goes with its lines in the source, and can be chosen there", async ({
	page,
}) => {
	await open(page, "字");
	await run(page, (w) => w.a.setMode("source"));
	await set(page, "grid");
	const source = page.locator("#a .cm-content, #a textarea").first();
	await expect(source).toContainText("block:paper");
	await source.click();
	await page.keyboard.press("ControlOrMeta+a");
	await page.keyboard.type("新的");
	await expect.poll(() => types(page)).toEqual(["paragraph"]);
	await run(page, (w) => w.a.setMode("wysiwyg"));
	await expect(scroller(page)).not.toHaveClass(/yp-/);
});
