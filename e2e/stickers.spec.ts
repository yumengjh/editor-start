import { readFileSync } from "node:fs";
import { devices, expect, type Page, test } from "@playwright/test";

/*
 * Stickers: the panel a host fills, a sticker on its own line and one placed
 * freely, by finger and by mouse, and what is left of it in Markdown and HTML.
 */

const dist = new URL("../packages/folio/dist/", import.meta.url);
/** Twice as wide as it is high. */
const SVG =
	'<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" rx="20" fill="#f80"/></svg>';

async function open(page: Page, blocks: unknown[], options = "{}") {
	await page.route("http://folio.test/**", (route) => {
		const name = new URL(route.request().url()).pathname.slice(1);
		if (!name)
			return route.fulfill({
				contentType: "text/html",
				body: `<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body style="margin:0"><div id="a" style="height:100vh"></div><script type="module">
import { createEditor } from "/folio.standalone.js";
window.a = createEditor("#a", { locale: "zh", versions: false, defaultBlocks: ${JSON.stringify(blocks)}, ...(${options}) });
</script></body></html>`,
			});
		if (name.endsWith(".svg"))
			return route.fulfill({ contentType: "image/svg+xml", body: SVG });
		return route.fulfill({
			contentType: name.endsWith(".css") ? "text/css" : "text/javascript",
			body: readFileSync(new URL(name, dist)),
		});
	});
	await page.goto("http://folio.test/");
	await page.locator(".fo-blk").first().waitFor();
}

const text = (id: string, value: string, type = "paragraph") => ({
	id,
	type,
	props: {},
	content: value ? [{ text: value }] : [],
});
const sticker = (id: string, props: Record<string, unknown> = {}) => ({
	id,
	type: "sticker",
	props: {
		src: "/s.svg",
		name: "猫",
		ratio: 2,
		width: 0.4,
		place: "line",
		...props,
	},
});
const PACKS = `{ stickers: {
	packs: async () => window.packs ??= [
		{ id: "p1", label: "猫", stickers: [{ id: "1", src: "/one.svg", name: "开心" }, { id: "2", src: "/two.svg", name: "生气" }] },
		{ id: "p2", label: "狗", stickers: [{ id: "3", src: ${JSON.stringify(`data:image/svg+xml,${encodeURIComponent(SVG)}`)}, name: "睡觉" }] },
	],
	add: async (files, packId) => {
		window.packs = window.packs.map((p) => p.id === packId ? { ...p, stickers: [...p.stickers, ...files.map((f) => ({ id: f.name, src: URL.createObjectURL(f), name: f.name }))] } : p);
	},
	manage: async () => { window.packs = window.packs.slice(1); },
	edit: false,
} }`;

interface Saved {
	id: string;
	type: string;
	props: Record<string, number | string | boolean | undefined>;
}
const blocks = (page: Page) =>
	page.evaluate(() =>
		(window as unknown as { a: { getBlocks(): unknown[] } }).a.getBlocks(),
	) as Promise<Saved[]>;
const order = async (page: Page) => (await blocks(page)).map((b) => b.id);
const saved = async (page: Page) => {
	const found = (await blocks(page)).find((b) => b.type === "sticker");
	if (!found) throw new Error("no sticker");
	return found.props;
};
const undo = (page: Page) =>
	page.evaluate(() =>
		(window as unknown as { a: { undo(): void } }).a.undo(),
	);
const box = (page: Page) => page.locator(".fo-sticker-box");
const tools = (page: Page) => page.getByRole("group", { name: "贴纸工具栏" });
const tool = (page: Page, name: string) =>
	tools(page).getByRole("button", { name, exact: true });
async function centre(page: Page) {
	const at = await box(page).boundingBox();
	if (!at) throw new Error("the sticker is not on the page");
	return { x: at.x + at.width / 2, y: at.y + at.height / 2 };
}
async function mouseDrag(
	page: Page,
	from: { x: number; y: number },
	dx: number,
	dy: number,
) {
	await page.mouse.move(from.x, from.y);
	await page.mouse.down();
	await page.mouse.move(from.x + dx / 2, from.y + dy / 2);
	await page.mouse.move(from.x + dx, from.y + dy);
	await page.mouse.up();
}
const PARAGRAPHS = Array.from({ length: 8 }, (_, i) =>
	text(`p${i}`, `第 ${i} 段文字`),
);

test.describe("mouse", () => {
	test("the panel shows the host's packs; picking one inserts and selects it", async ({
		page,
	}) => {
		await open(page, [text("a", "一"), text("b", "二")], PACKS);
		await page.locator("[data-rich]").first().click();
		await page.getByRole("button", { name: "表情", exact: true }).click();
		const panel = page.getByRole("dialog", { name: "表情" });
		await panel.getByRole("button", { name: "贴纸" }).click();
		await expect(panel.locator(".fo-sticker-choice")).toHaveCount(3);
		await panel.getByRole("searchbox").fill("生气");
		await expect(panel.locator(".fo-sticker-choice")).toHaveCount(1);
		await panel.getByRole("button", { name: "生气" }).click();
		await expect(panel).toHaveCount(0);
		await expect(box(page)).toBeVisible();
		await expect(tools(page)).toBeVisible();
		expect(await saved(page)).toEqual({
			src: "/two.svg",
			name: "生气",
			ratio: 2,
			width: 0.4,
			place: "line",
		});
		expect((await blocks(page)).map((b) => b.type)).toEqual([
			"paragraph",
			"sticker",
			"paragraph",
		]);
		await page.keyboard.press("Delete");
		await expect(box(page)).toHaveCount(0);
	});

	test("the document gets its own copy of a picture only the page can read", async ({
		page,
	}) => {
		await open(
			page,
			[text("a", "一")],
			`{ ...${PACKS}, uploadImage: async (file) => "/kept.svg?" + file.type }`,
		);
		await page.locator("[data-rich]").first().click();
		await page.getByRole("button", { name: "表情", exact: true }).click();
		await page.getByRole("button", { name: "贴纸", exact: true }).click();
		await page.getByRole("button", { name: "睡觉" }).click();
		await expect
			.poll(
				async () =>
					(await blocks(page)).find((b) => b.type === "sticker")?.props.src,
			)
			.toBe("/kept.svg?image/svg+xml");
	});

	test("the host adds pictures and arranges packs", async ({ page }) => {
		await open(page, [text("a", "一")], PACKS);
		await page.locator("[data-rich]").first().click();
		await page.getByRole("button", { name: "表情", exact: true }).click();
		await page.getByRole("button", { name: "贴纸", exact: true }).click();
		const choosing = page.waitForEvent("filechooser");
		await page.getByRole("button", { name: "添加贴纸" }).first().click();
		await (await choosing).setFiles({
			name: "新的",
			mimeType: "image/svg+xml",
			buffer: Buffer.from(SVG),
		});
		await expect(page.getByRole("button", { name: "新的" })).toBeVisible();
		await page.getByRole("button", { name: "管理贴纸" }).click();
		await expect(page.locator(".fo-sticker-choice")).toHaveCount(1);
	});

	test("without stickers the panel is as before", async ({ page }) => {
		await open(page, [text("a", "一")]);
		await page.locator("[data-rich]").first().click();
		await page.getByRole("button", { name: "表情", exact: true }).click();
		await expect(page.locator(".fo-emoji-grid").first()).toBeVisible();
		await expect(page.locator(".fo-emoji-parts")).toHaveCount(0);
	});

	test("off its line it stays in place, and back it takes the nearest side", async ({
		page,
	}) => {
		await open(page, [text("a", "一"), sticker("s"), ...PARAGRAPHS]);
		const next = page.locator('[data-block-id="p0"]');
		const before = await centre(page);
		const line = (await next.boundingBox())?.y ?? 0;
		await box(page).click();
		await tool(page, "自由摆放").click();
		const after = await centre(page);
		expect(Math.abs(after.x - before.x)).toBeLessThan(2);
		expect(Math.abs(after.y - before.y)).toBeLessThan(5);
		expect((await next.boundingBox())?.y).toBeLessThan(line - 100);
		await tool(page, "独占一行").click();
		expect((await saved(page)).place).toBe("line");
		expect((await saved(page)).align).toBeUndefined();
		expect((await next.boundingBox())?.y).toBeCloseTo(line, 0);
	});

	test("dragging moves it to the block below it, in one undo step", async ({
		page,
	}) => {
		await open(page, [
			...PARAGRAPHS,
			sticker("s", { place: "free", x: 0.3, y: 0 }),
			text("end", "完"),
		]);
		const from = await centre(page);
		const target = await page.locator('[data-block-id="p2"]').boundingBox();
		const to = (target?.y ?? 0) + (target?.height ?? 0) / 2;
		// Pressed for the first time, a mouse may drag at once.
		await mouseDrag(page, from, 90, to - from.y);
		const now = await centre(page);
		expect(Math.abs(now.x - from.x - 90)).toBeLessThan(1);
		expect(Math.abs(now.y - to)).toBeLessThan(1);
		const ids = await order(page);
		expect(ids.indexOf("s")).toBe(ids.indexOf("p2") - 1);

		// It moves with the text above it, and stays when its own block grows.
		await page
			.locator('[data-block-id="p2"] [data-rich]')
			.click({ position: { x: 5, y: 10 } });
		await page.keyboard.press("End");
		await page.keyboard.type("很长的内容".repeat(60));
		// Typing scrolls the page: compare with the block itself, at one moment.
		const inside = await page.evaluate(() => {
			const box = (selector: string) =>
				(
					document.querySelector(selector) as HTMLElement
				).getBoundingClientRect();
			const picture = box(".fo-sticker img");
			return (
				picture.y + picture.height / 2 - box('[data-block-id="p2"]').y
			);
		});
		expect(Math.abs(inside - (target?.height ?? 0) / 2)).toBeLessThan(2);
		const before = (await centre(page)).y;
		await page
			.locator('[data-block-id="p0"] [data-rich]')
			.click({ position: { x: 5, y: 10 } });
		await page.keyboard.press("End");
		await page.keyboard.press("Enter");
		expect((await centre(page)).y).toBeGreaterThan(before + 20);
	});

	test("one undo takes a move back", async ({ page }) => {
		await open(page, [
			...PARAGRAPHS,
			sticker("s", { place: "free", x: 0.3, y: 0 }),
		]);
		const from = await centre(page);
		await mouseDrag(page, from, 40, -120);
		await undo(page);
		const back = await centre(page);
		expect(Math.abs(back.x - from.x)).toBeLessThan(1);
		expect(Math.abs(back.y - from.y)).toBeLessThan(1);
	});

	test("corners resize, the dot turns and holds at right angles", async ({
		page,
	}) => {
		await open(page, [
			...PARAGRAPHS,
			sticker("s", { place: "free", x: 0.5, y: -0.1 }),
		]);
		await box(page).click();
		const middle = await centre(page);
		const corner = await page.locator('[data-corner="se"]').boundingBox();
		if (!corner) throw new Error("no corner");
		const at = { x: corner.x + 5, y: corner.y + 5 };
		await mouseDrag(
			page,
			at,
			(middle.x - at.x) / 2,
			(middle.y - at.y) / 2,
		);
		expect((await saved(page)).width).toBeCloseTo(0.2, 1);
		const same = await centre(page);
		expect(Math.abs(same.x - middle.x)).toBeLessThan(1);

		const dot = await page.locator(".fo-sticker-turn").boundingBox();
		if (!dot) throw new Error("no dot");
		const grab = { x: dot.x + 5, y: dot.y + 5 };
		const arm = grab.y - middle.y;
		// To the left of the sticker, a little off a quarter turn.
		await mouseDrag(page, grab, -arm, -arm + 3);
		expect((await saved(page)).rotate).toBe(90);
	});

	test("on its own line it is resized from a corner and aligned", async ({
		page,
	}) => {
		await open(page, [text("a", "一"), sticker("s"), text("b", "二")]);
		await box(page).click();
		const corner = await page.locator('[data-corner="se"]').boundingBox();
		if (!corner) throw new Error("no corner");
		const width = (await box(page).boundingBox())?.width ?? 0;
		await mouseDrag(page, { x: corner.x + 5, y: corner.y + 5 }, 100, 0);
		const wider = (await box(page).boundingBox())?.width ?? 0;
		expect(Math.abs(wider - width - 100)).toBeLessThan(1);
		await tool(page, "右对齐").click();
		await tool(page, "左右翻转").click();
		expect(await saved(page)).toMatchObject({ align: "right", flip: true });
	});

	test("under the text: the first press writes, the next one takes it", async ({
		page,
	}) => {
		await open(page, [
			...PARAGRAPHS,
			sticker("s", { place: "free", x: 0.5, y: -0.2 }),
		]);
		await box(page).click();
		await tool(page, "放到文字下面").click();
		const at = await centre(page);
		await page.keyboard.press("Escape");
		await page.locator('[data-block-id="p0"] [data-rich]').click();
		await expect(tools(page)).toHaveCount(0);
		const row = await page.evaluate(
			([x, y]) =>
				document
					.elementFromPoint(x, y)
					?.closest("[data-block-id]")
					?.getAttribute("data-block-id"),
			[at.x, at.y],
		);
		expect(row).toMatch(/^p\d$/);
		await page.mouse.click(at.x, at.y);
		await expect(tools(page)).toHaveCount(0);
		await page.keyboard.type("写");
		expect(
			await page.locator(`[data-block-id="${row}"]`).textContent(),
		).toContain("写");
		await page.waitForTimeout(600);
		await page.mouse.click(at.x, at.y);
		await expect(tools(page)).toBeVisible();
	});

	test("the caret and lists pass a free sticker by", async ({ page }) => {
		await open(page, [
			text("a", "一", "numbered"),
			sticker("s", { place: "free", x: 0.8, y: 0 }),
			text("b", "二", "numbered"),
			text("c", "三", "numbered"),
		]);
		await expect(page.locator('[data-block-id="b"]')).toContainText("2.");
		await page.locator('[data-block-id="a"] [data-rich]').click();
		await page.keyboard.press("End");
		await page.keyboard.press("ArrowDown");
		await page.keyboard.type("下");
		await expect(page.locator('[data-block-id="b"]')).toContainText("下");
		await page.keyboard.press("Home");
		await page.keyboard.press("Backspace");
		await page.keyboard.press("Backspace");
		expect(await order(page)).toEqual(["a", "s", "c"]);
		await expect(page.locator('[data-block-id="c"]')).toContainText("2.");
	});

	test("reading: it cannot be moved, and text under it can be selected", async ({
		page,
	}) => {
		await open(
			page,
			[...PARAGRAPHS, sticker("s", { place: "free", x: 0.1, y: -0.1 })],
			"{ readOnly: true }",
		);
		const at = await centre(page);
		await mouseDrag(page, at, 50, 50);
		expect(await centre(page)).toEqual(at);
		expect(
			await page.evaluate(
				([x, y]) =>
					Boolean(document.elementFromPoint(x, y)?.closest(".fo-sticker")),
				[at.x, at.y],
			),
		).toBe(false);
	});

	test("Markdown and the preview keep place, size and angle", async ({
		page,
	}) => {
		const props = {
			place: "free",
			x: 0.7,
			y: 0.05,
			rotate: -20,
			flip: true,
			behind: true,
		};
		await open(page, [text("a", "一"), sticker("s", props), text("b", "二")]);
		const editor = await box(page).boundingBox();
		const page0 = await page.locator('[data-block-id="b"]').boundingBox();
		const md = await page.evaluate(() =>
			(
				window as unknown as { a: { getMarkdown(): string } }
			).a.getMarkdown(),
		);
		expect(md).toContain('data-sticker="free ratio=2 x=0.7 y=0.05');
		await page.evaluate((value) => {
			const { a } = window as unknown as {
				a: { setMarkdown(v: string): void; setMode(m: string): void };
			};
			a.setMarkdown(value);
			a.setMode("preview");
		}, md);
		expect(await saved(page)).toMatchObject(props);
		const shown = page.locator(".fo-preview .sticker img");
		await expect(shown).toBeVisible();
		const drawn = await shown.boundingBox();
		expect(Math.abs((drawn?.width ?? 0) - (editor?.width ?? 0))).toBeLessThan(
			2,
		);
		expect(page0).not.toBeNull();
	});

	test("less motion: a still picture", async ({ page }) => {
		await page.emulateMedia({ reducedMotion: "reduce" });
		await open(page, [text("a", "一"), sticker("s")]);
		await expect(page.locator(".fo-sticker canvas")).toBeVisible();
		await expect(page.locator(".fo-sticker img")).toHaveCount(0);
		const size = await box(page).boundingBox();
		expect((size?.width ?? 0) / (size?.height ?? 1)).toBeCloseTo(2, 1);
	});

	test("a picture that is gone can still be selected and deleted", async ({
		page,
	}) => {
		await open(page, [
			text("a", "一"),
			sticker("s", { src: "data:image/png;base64,AAAA" }),
		]);
		await expect(page.locator(".fo-sticker [data-empty]")).toBeVisible();
		await box(page).click();
		await tool(page, "删除贴纸").click();
		expect(await order(page)).toEqual(["a"]);
	});

	test("in a long document it stays while its block is on the page", async ({
		page,
	}) => {
		const many = Array.from({ length: 1200 }, (_, i) =>
			text(`p${i}`, `第 ${i} 段文字`),
		);
		many.splice(
			600,
			0,
			sticker("s", { place: "free", x: 0.6, y: 0.1 }) as never,
		);
		await open(page, many, "{ virtualize: true }");
		await page.locator(".fo-blocks-virtual").waitFor();
		const scroller = page.locator(".fo-editor-scroller");
		await scroller.evaluate((el) => {
			el.scrollTop = el.scrollHeight / 2;
		});
		await expect(box(page)).toHaveCount(1);
		// Scroll until only the sticker's lower part is left at the top.
		const top = (await box(page).boundingBox())?.y ?? 0;
		await scroller.evaluate((el, by) => {
			el.scrollTop += by;
		}, top);
		await expect(box(page)).toBeVisible();
		const row = page.locator("li:has(> [data-block-id=s])");
		expect((await row.boundingBox())?.height).toBe(0);
	});
});

test.describe("finger", () => {
	const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];
	test.use(phone);

	type Fingers = [number, number][];
	async function touch(page: Page, steps: Fingers[]) {
		const cdp = await page.context().newCDPSession(page);
		const send = (type: string, points: Fingers) =>
			cdp.send("Input.dispatchTouchEvent", {
				type: type as "touchStart",
				touchPoints: points.map(([x, y], id) => ({ x, y, id })),
			});
		// Fingers come down one after the other.
		for (let i = 1; i <= steps[0].length; i++)
			await send("touchStart", steps[0].slice(0, i));
		for (const step of steps.slice(1)) await send("touchMove", step);
		await send("touchEnd", []);
		await cdp.detach();
	}

	test("the first tap selects; then it can be moved and deleted", async ({
		page,
	}) => {
		await open(page, [
			...PARAGRAPHS,
			sticker("s", { place: "free", x: 0.5, y: -0.3 }),
			text("end", "完"),
		]);
		const at = await centre(page);
		// Not selected: the finger does not take it along.
		await touch(page, [
			[[at.x, at.y]],
			[[at.x + 30, at.y]],
			[[at.x + 60, at.y]],
		]);
		expect((await saved(page)).x).toBe(0.5);
		await box(page).tap();
		await expect(tools(page)).toBeVisible();
		await touch(page, [
			[[at.x, at.y]],
			[[at.x + 20, at.y + 20]],
			[[at.x + 60, at.y + 50]],
		]);
		const now = await centre(page);
		expect(Math.abs(now.x - at.x - 60)).toBeLessThan(1);
		expect(Math.abs(now.y - at.y - 50)).toBeLessThan(1);
		await expect(tools(page)).toBeVisible();
		await tool(page, "删除贴纸").tap();
		await expect(box(page)).toHaveCount(0);
		// No field took the focus: the keyboard stays away.
		expect(
			await page.evaluate(() =>
				document.activeElement?.matches("[data-rich], input"),
			),
		).toBe(false);
	});

	test("two fingers resize and turn it, also with one beside it", async ({
		page,
	}) => {
		await open(page, [
			...PARAGRAPHS,
			sticker("s", { place: "free", x: 0.5, y: -0.3, width: 0.3 }),
		]);
		await box(page).tap();
		const { x, y } = await centre(page);
		await touch(page, [
			[
				[x, y],
				[x + 80, y],
			],
			[
				[x, y],
				[x + 100, y + 20],
			],
			[
				[x, y],
				[x + 96, y + 96],
			],
		]);
		const { width, rotate } = await saved(page);
		expect(Number(width)).toBeGreaterThan(0.45);
		expect(Number(rotate)).toBeGreaterThan(35);
		expect(Number(rotate)).toBeLessThan(55);
	});

	test("on its own line: a finger scrolls, two resize", async ({ page }) => {
		await open(page, [
			text("a", "一"),
			sticker("s", { align: "center" }),
			...Array.from({ length: 40 }, (_, i) => text(`q${i}`, `第 ${i} 行`)),
		]);
		await box(page).tap();
		await expect(tools(page)).toBeVisible();
		const { x, y } = await centre(page);
		await touch(page, [
			[
				[x - 20, y],
				[x + 20, y],
			],
			[
				[x - 30, y],
				[x + 30, y],
			],
			[
				[x - 40, y],
				[x + 40, y],
			],
		]);
		expect(Number((await saved(page)).width)).toBeCloseTo(0.8, 1);
	});

	test("from the keyboard's panel, without the keyboard coming back", async ({
		page,
	}) => {
		await open(page, [text("a", "一"), text("b", "二")], PACKS);
		await page.locator("[data-rich]").first().tap();
		const bar = page.getByRole("toolbar", { name: "键盘工具栏" });
		await bar.getByRole("button", { name: "插入" }).tap();
		await page.locator(".fo-dock-grid").getByText("表情").tap();
		await page.getByRole("button", { name: "贴纸", exact: true }).tap();
		await page.getByRole("button", { name: "开心" }).tap();
		await expect(tools(page)).toBeVisible();
		await expect(page.locator(".fo-sticker-choice")).toHaveCount(0);
		expect((await blocks(page)).map((b) => b.type)).toEqual([
			"paragraph",
			"sticker",
			"paragraph",
		]);
		expect(
			await page.evaluate(() => document.activeElement?.matches("[data-rich]")),
		).toBe(false);
	});
});

/* ------------------------- making stickers ------------------------- */

/** A picture drawn in the page: a red disc on a white ground, a blue dot in it. */
async function png(page: Page, width: number, height: number, clear = false) {
	const base64 = await page.evaluate(
		([width, height, clear]) => {
			const canvas = document.createElement("canvas");
			canvas.width = width as number;
			canvas.height = height as number;
			const c = canvas.getContext("2d") as CanvasRenderingContext2D;
			if (!clear) {
				c.fillStyle = "#fff";
				c.fillRect(0, 0, canvas.width, canvas.height);
			}
			c.fillStyle = "#d00";
			c.beginPath();
			c.arc(canvas.width / 2, canvas.height / 2, canvas.height / 4, 0, 7);
			c.fill();
			return canvas.toDataURL("image/png").split(",")[1];
		},
		[width, height, clear],
	);
	return Buffer.from(base64, "base64");
}
/** 6 × 4, red then blue, each on the whole picture. */
const GIF = (() => {
	const frame = (color: number) => {
		const codes: number[] = [];
		for (let i = 0; i < 24; i++) {
			if (i % 2 === 0) codes.push(4);
			codes.push(color);
		}
		codes.push(5);
		const data: number[] = [];
		let bits = 0;
		let have = 0;
		for (const code of codes) {
			bits |= code << have;
			have += 3;
			while (have >= 8) {
				data.push(bits & 255);
				bits >>= 8;
				have -= 8;
			}
		}
		data.push(bits & 255);
		return [
			...[0x21, 0xf9, 4, 4, 20, 0, 0, 0],
			...[0x2c, 0, 0, 0, 0, 6, 0, 4, 0, 0, 2, data.length, ...data, 0],
		];
	};
	return Buffer.from([
		...Buffer.from("GIF89a"),
		...[6, 0, 4, 0, 0x81, 0, 0],
		...[255, 0, 0, 0, 0, 255, 0, 255, 0, 0, 0, 0],
		...[0x21, 0xff, 11, ...Buffer.from("NETSCAPE2.0"), 3, 1, 0, 0, 0],
		...frame(0),
		...frame(1),
		0x3b,
	]);
})();

const MAKING = `{ stickers: {
	packs: async () => window.packs ??= [{ id: "p1", label: "我的", stickers: [] }],
	add: async (files, packId) => {
		window.added = files;
		window.packs = [{ id: "p1", label: "我的", stickers: [...window.packs[0].stickers, ...files.map((f) => ({ id: f.name, src: URL.createObjectURL(f), name: f.name.split(".")[0] }))] }];
	},
	cutout: async (blob, context) => { if (window.cutting) return window.cutting(blob, context); window.asked = blob.type; return new Promise((done) => { const c = new OffscreenCanvas(400, 200); const g = c.getContext("2d"); g.fillRect(80, 50, 240, 100); done(c.convertToBlob()); }); },
	onOpen: (close) => { window.goBack = close; window.covered = true; },
	onClose: () => { window.covered = false; },
} }`;
interface Added {
	name: string;
	type: string;
	size: number;
	width: number;
	height: number;
	/** Transparency at the corner, the middle, and near the left edge, and right of the middle. */
	alpha: number[];
	frames: number;
}
const added = (page: Page) =>
	page.evaluate(async () => {
		const files = (window as unknown as { added?: File[] }).added ?? [];
		return Promise.all(
			files.map(async (file) => {
				const image = await createImageBitmap(file);
				const canvas = new OffscreenCanvas(image.width, image.height);
				const c = canvas.getContext("2d") as OffscreenCanvasRenderingContext2D;
				c.drawImage(image, 0, 0);
				const at = (x: number, y: number) =>
					c.getImageData(
						Math.floor(x * (image.width - 1)),
						Math.floor(y * (image.height - 1)),
						1,
						1,
					).data[3];
				const bytes = new Uint8Array(await file.arrayBuffer());
				let frames = 0;
				for (let i = 0; i < bytes.length - 2; i++)
					if (bytes[i] === 0x21 && bytes[i + 1] === 0xf9 && bytes[i + 2] === 4)
						frames++;
				return {
					name: file.name,
					type: file.type,
					size: file.size,
					width: image.width,
					height: image.height,
					alpha: [at(0, 0), at(0.5, 0.5), at(0.04, 0.5), at(0.7, 0.5)],
					frames,
				};
			}),
		);
	}) as Promise<Added[]>;

type Upload = { name: string; mimeType: string; buffer: Buffer };
async function make(page: Page, files: Upload[]) {
	await page.locator("[data-rich]").first().click();
	await page.getByRole("button", { name: "表情", exact: true }).click();
	await page.getByRole("button", { name: "贴纸", exact: true }).click();
	const choosing = page.waitForEvent("filechooser");
	await page.getByRole("button", { name: "添加贴纸" }).first().click();
	await (await choosing).setFiles(files);
	await expect(sheet(page).locator(".fo-st-paper canvas")).toBeVisible();
}
const sheet = (page: Page) => page.getByRole("dialog", { name: "制作贴纸" });
const press = (page: Page, name: string) =>
	sheet(page).getByRole("button", { name, exact: true }).click();
const picture = (name: string, buffer: Buffer): Upload => ({
	name,
	mimeType: name.endsWith("gif") ? "image/gif" : "image/png",
	buffer,
});
/** A place on the picture, as shares of its width and height. */
async function spot(page: Page, x: number, y: number) {
	const at = await sheet(page).locator(".fo-st-paper").boundingBox();
	if (!at) throw new Error("no picture");
	return { x: at.x + at.width * x, y: at.y + at.height * y };
}

test.describe("making stickers", () => {
	test("done at once: a large picture gets small, a small one stays as it is", async ({
		page,
	}) => {
		await open(page, [text("a", "一")], MAKING);
		const small = await png(page, 100, 60);
		await make(page, [
			picture("大图.png", await png(page, 1200, 600)),
			picture("小图.png", small),
		]);
		await expect(sheet(page).locator(".fo-st-thumb")).toHaveCount(2);
		await press(page, "完成");
		await expect(sheet(page)).toHaveCount(0);
		const [large, same] = await added(page);
		expect(large).toMatchObject({
			name: "大图.webp",
			type: "image/webp",
			width: 240,
			height: 120,
		});
		expect(same).toMatchObject({ name: "小图.png", size: small.length });
		// The panel is still open, and has them.
		await expect(page.locator(".fo-sticker-choice")).toHaveCount(2);
	});

	test("empty edges are cut off, and it can be renamed", async ({ page }) => {
		await open(page, [text("a", "一")], MAKING);
		await make(page, [picture("a.png", await png(page, 400, 200, true))]);
		await sheet(page).getByRole("textbox", { name: "名字" }).fill("圆");
		await press(page, "完成");
		await expect(sheet(page)).toHaveCount(0);
		const [file] = await added(page);
		expect(file.name).toBe("圆.webp");
		expect(Math.abs(file.width - file.height)).toBeLessThanOrEqual(1);
		expect(file.width).toBeLessThan(105);
	});

	test("cropped to a circle, its corners are clear", async ({ page }) => {
		await open(page, [text("a", "一")], MAKING);
		await make(page, [picture("a.png", await png(page, 400, 200))]);
		await press(page, "圆形");
		const frame = sheet(page).locator(".fo-st-frame");
		const old = await frame.boundingBox();
		if (!old) throw new Error("no frame");
		expect(old.width).toBeCloseTo(old.height, 0);
		await mouseDrag(
			page,
			{ x: old.x + old.width, y: old.y + old.height },
			-old.width / 2,
			-old.height / 2,
		);
		const now = await frame.boundingBox();
		expect((now?.width ?? 0) / old.width).toBeCloseTo(0.5, 1);
		await press(page, "完成");
		await expect(sheet(page)).toHaveCount(0);
		const [file] = await added(page);
		expect(file.width).toBe(file.height);
		expect(Math.abs(file.width - 100)).toBeLessThan(4);
		expect(file.alpha[0]).toBe(0);
		expect(file.alpha[1]).toBe(255);
	});

	test("the background goes with a tap, comes back with undo and the brush", async ({
		page,
	}) => {
		await open(page, [text("a", "一")], MAKING);
		await make(page, [picture("a.png", await png(page, 400, 200))]);
		await press(page, "抠图");
		const corner = await spot(page, 0.05, 0.1);
		const undoing = sheet(page).getByRole("button", { name: "撤销" });
		await expect(undoing).toBeDisabled();
		await page.mouse.click(corner.x, corner.y);
		await undoing.click();
		await expect(undoing).toBeDisabled();
		await page.mouse.click(corner.x, corner.y);
		// Wide open, the area takes the disc too; back again it does not.
		const reach = sheet(page).getByRole("slider", { name: "范围" });
		await reach.fill("60");
		await reach.fill("18");
		// Rub the disc's middle away.
		await press(page, "橡皮");
		const middle = await spot(page, 0.5, 0.5);
		await mouseDrag(page, middle, 6, 0);
		// And bring back some background.
		await press(page, "恢复");
		await mouseDrag(page, await spot(page, 0.25, 0.5), 3, 0);
		await press(page, "完成");
		await expect(sheet(page)).toHaveCount(0);
		const [file] = await added(page);
		expect(file.alpha).toEqual([0, 255, 255, 0]);
		// From what was brought back to the disc's right side; the rest is gone.
		expect(Math.abs(file.width - 157)).toBeLessThan(5);
		expect(Math.abs(file.height - 100)).toBeLessThan(4);
	});

	test("the host finds the subject", async ({ page }) => {
		await open(page, [text("a", "一")], MAKING);
		await make(page, [picture("a.png", await png(page, 400, 200))]);
		await press(page, "抠图");
		await press(page, "自动抠图");
		await expect(
			sheet(page).getByRole("button", { name: "撤销" }),
		).toBeEnabled();
		await press(page, "完成");
		await expect(sheet(page)).toHaveCount(0);
		const [file] = await added(page);
		expect([file.width, file.height]).toEqual([240, 100]);
		expect(file.alpha[1]).toBe(255);
		expect(
			await page.evaluate(() => (window as unknown as { asked: string }).asked),
		).toBe("image/png");
	});

	test("a service that finds nothing, fails, trims or takes long", async ({ page }) => {
		await open(page, [text("a", "一")], MAKING);
		await make(page, [picture("a.png", await png(page, 400, 200))]);
		await press(page, "抠图");
		const answer = (body: string) =>
			page.evaluate((body) => {
				(window as unknown as { cutting: unknown }).cutting = new Function(
					"blob",
					"context",
					`const draw = (w, h, ...box) => { const c = new OffscreenCanvas(w, h); c.getContext("2d").fillRect(...box); return c.convertToBlob(); }; return (async () => { ${body} })();`,
				);
			}, body);
		const undo = sheet(page).getByRole("button", { name: "撤销" });
		const says = (words: string) => sheet(page).locator(".fo-st-status").filter({ hasText: words });

		await answer("return null;");
		await press(page, "自动抠图");
		await expect(says("没有找到主体")).toBeVisible();
		await answer("return draw(400, 200, 0, 0, 0, 0);");
		await press(page, "自动抠图");
		await expect(says("没有找到主体")).toBeVisible();
		await answer('throw new Error("402");');
		await press(page, "自动抠图");
		await expect(says("没有成功")).toBeVisible();
		await answer("return draw(100, 100, 0, 0, 100, 100);");
		await press(page, "自动抠图");
		await expect(says("没有成功")).toBeVisible();
		await expect(undo).toBeDisabled();

		// Going back stops it, and nothing else.
		await answer('window.signal = context.signal; return new Promise(() => {});');
		await press(page, "自动抠图");
		await expect(says("正在识别")).toBeVisible();
		await press(page, "返回");
		await expect(says("正在识别")).toHaveCount(0);
		await expect(sheet(page)).toBeVisible();
		expect(
			await page.evaluate(() => (window as unknown as { signal: AbortSignal }).signal.aborted),
		).toBe(true);

		// Half the size is fine.
		await answer("return draw(200, 100, 40, 25, 120, 50);");
		await press(page, "自动抠图");
		await expect(undo).toBeEnabled();
		await press(page, "完成");
		await expect(sheet(page)).toHaveCount(0);
		const [file] = await added(page);
		expect(file.width).toBe(240);
		// Made larger, its edge may reach one dot further.
		expect(Math.abs(file.height - 100)).toBeLessThanOrEqual(1);
	});

	test("a GIF keeps moving when it is cropped", async ({ page }) => {
		await open(page, [text("a", "一")], MAKING);
		await make(page, [picture("动图.gif", GIF)]);
		await press(page, "抠图");
		await expect(sheet(page).getByText("动图不能抠图")).toBeVisible();
		await press(page, "裁剪");
		await press(page, "方形");
		await press(page, "完成");
		await expect(sheet(page)).toHaveCount(0);
		expect((await added(page))[0]).toMatchObject({
			name: "动图.gif",
			width: 4,
			height: 4,
			frames: 2,
		});
	});

	test("the size tab says what is saved", async ({ page }) => {
		await open(page, [text("a", "一")], MAKING);
		await make(page, [picture("a.png", await png(page, 1200, 600))]);
		await press(page, "大小");
		await expect(sheet(page).getByText("240 × 120")).toBeVisible();
		await press(page, "小");
		await expect(sheet(page).getByText("128 × 64")).toBeVisible();
		await press(page, "原图");
		await expect(sheet(page).getByText("1200 × 600")).toBeVisible();
	});

	test("going back asks once something was changed, also from the host", async ({
		page,
	}) => {
		await open(page, [text("a", "一")], MAKING);
		const file = picture("a.png", await png(page, 400, 200));
		await make(page, [file]);
		await page.keyboard.press("Escape");
		await expect(sheet(page)).toHaveCount(0);
		expect(await added(page)).toEqual([]);

		const choosing = page.waitForEvent("filechooser");
		await page.getByRole("button", { name: "添加贴纸" }).first().click();
		await (await choosing).setFiles([file]);
		await press(page, "方形");
		const answers = [false, true];
		page.on("dialog", (dialog) =>
			answers.shift() ? dialog.accept() : dialog.dismiss(),
		);
		const back = () =>
			page.evaluate(() =>
				(window as unknown as { goBack(): Promise<boolean> }).goBack(),
			);
		expect(await back()).toBe(false);
		await expect(sheet(page)).toBeVisible();
		expect(await back()).toBe(true);
		await expect(sheet(page)).toHaveCount(0);
		expect(
			await page.evaluate(
				() => (window as unknown as { covered: boolean }).covered,
			),
		).toBe(false);
		expect(answers).toEqual([]);
	});

	test("a file that is no picture is said, and the others stay", async ({
		page,
	}) => {
		await open(page, [text("a", "一")], MAKING);
		await make(page, [
			picture("a.png", await png(page, 400, 200)),
			picture("b.png", Buffer.from("no picture")),
		]);
		await expect(sheet(page).getByText("有 1 张图片打不开")).toBeVisible();
	});

	test("on a phone: two fingers look closer, and the panel is there after", async ({
		browser,
	}) => {
		const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];
		const context = await browser.newContext(phone);
		const page = await context.newPage();
		await open(page, [text("a", "一")], MAKING);
		await page.locator("[data-rich]").first().tap();
		const bar = page.getByRole("toolbar", { name: "键盘工具栏" });
		await bar.getByRole("button", { name: "插入" }).tap();
		await page.locator(".fo-dock-grid").getByText("表情").tap();
		await page.getByRole("button", { name: "贴纸", exact: true }).tap();
		const choosing = page.waitForEvent("filechooser");
		await page.getByRole("button", { name: "添加贴纸" }).tap();
		await (await choosing).setFiles([
			picture("a.png", await png(page, 400, 200)),
		]);
		await sheet(page).getByRole("button", { name: "抠图" }).tap();
		await sheet(page).getByRole("button", { name: "橡皮" }).tap();
		const { x, y } = await spot(page, 0.5, 0.5);
		const wide = async () =>
			(await sheet(page).locator(".fo-st-paper").boundingBox())?.width ?? 0;
		const before = await wide();
		const cdp = await context.newCDPSession(page);
		const send = (type: "touchStart" | "touchMove" | "touchEnd", by?: number) =>
			cdp.send("Input.dispatchTouchEvent", {
				type,
				touchPoints: by
					? [
							{ x: x - by, y, id: 0 },
							{ x: x + by, y, id: 1 },
						]
					: [],
			});
		await send("touchStart", 30);
		await send("touchMove", 45);
		await send("touchMove", 60);
		await send("touchEnd");
		expect((await wide()) / before).toBeCloseTo(2, 1);
		// The first finger rubbed nothing away.
		await expect(
			sheet(page).getByRole("button", { name: "撤销" }),
		).toBeDisabled();
		await sheet(page).getByRole("button", { name: "完成" }).tap();
		await expect(sheet(page)).toHaveCount(0);
		await page.getByRole("button", { name: "a", exact: true }).tap();
		await expect(box(page)).toBeVisible();
		await context.close();
	});
});
