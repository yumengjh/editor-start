/** The board (packages/board): alone at /board, and as a block of the editor. */
import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import type {
	BoardElement,
	InkElement,
	LineElement,
	StickyElement,
} from "../packages/board/src/core/model";

test.beforeEach(({ page }) => {
	page.on("pageerror", (error) => {
		throw error;
	});
});

const SIZE = { width: 1280, height: 800 };
/** An empty board starts with its origin in the middle, at 100 %. */
const at = (x: number, y: number) =>
	[SIZE.width / 2 + x, SIZE.height / 2 + y] as const;

async function open(page: Page, query = "?doc=empty") {
	await page.setViewportSize(SIZE);
	await page.goto(`/board${query}`);
	await page.waitForFunction(() => window.__board);
}

const elements = (page: Page) =>
	page.evaluate(
		() => window.__board?.getData().elements as BoardElement[] | undefined,
	) as Promise<BoardElement[]>;
const selection = (page: Page) =>
	page.evaluate(() => window.__board?.getSelection());

/** Put elements on the board; what is left out gets its default. */
const put = (page: Page, items: Record<string, unknown>[]) =>
	page.evaluate((list) => {
		window.__board?.insert(list as never);
	}, items);

async function drag(page: Page, points: (readonly [number, number])[]) {
	await page.mouse.move(...points[0]);
	await page.mouse.down();
	for (const point of points.slice(1)) await page.mouse.move(...point, { steps: 8 });
	await page.mouse.up();
}

const box = (id: string, x: number, y: number, extra = {}) => ({
	type: "shape",
	id,
	kind: "rect",
	x,
	y,
	w: 120,
	h: 80,
	fill: "#d9ebff",
	...extra,
});

test("draws, undoes, erases and picks up strokes with the lasso", async ({ page }) => {
	await open(page);
	await page.getByRole("button", { name: "绘图", exact: true }).click();
	await drag(page, [at(-200, -100), at(-100, -60), at(0, -100)]);
	await drag(page, [at(-200, 60), at(0, 60)]);

	const [first] = (await elements(page)) as InkElement[];
	expect(await elements(page)).toHaveLength(2);
	expect(first).toMatchObject({ type: "ink", tool: "pen" });
	// The box covers the drawing and the width of the pen, no more.
	expect(first.x).toBeGreaterThan(-206);
	expect(first.x).toBeLessThan(-198);
	expect(first.w).toBeGreaterThan(195);
	expect(first.w).toBeLessThan(212);

	await page.getByRole("button", { name: "撤销" }).click();
	expect(await elements(page)).toHaveLength(1);
	await page.keyboard.press("ControlOrMeta+Shift+z");
	expect(await elements(page)).toHaveLength(2);

	// Rubbing across the second stroke removes all of it, and only that.
	await page.getByRole("button", { name: "橡皮擦" }).click();
	await drag(page, [at(-100, 30), at(-100, 90)]);
	expect((await elements(page)).map((el) => el.id)).toEqual([first.id]);
	await page.keyboard.press("ControlOrMeta+z");
	expect(await elements(page)).toHaveLength(2);

	await page.getByRole("button", { name: "套索" }).click();
	await drag(page, [at(-240, -140), at(40, -140), at(40, -20), at(-240, -20), at(-240, -130)]);
	expect(await selection(page)).toEqual([first.id]);
	await drag(page, [at(-100, -80), at(-100, -180)]);
	const moved = (await elements(page))[0] as InkElement;
	expect(moved.y).toBeCloseTo(first.y - 100, 0);
	expect(moved.x).toBeCloseTo(first.x, 0);
});

test("the pens keep their own color and width", async ({ page }) => {
	await open(page);
	await page.getByRole("button", { name: "绘图", exact: true }).click();
	const tray = page.locator(".yb-tray");
	await tray.getByRole("button", { name: "荧光笔" }).click();
	await tray.getByRole("button", { name: "#34C759" }).click();
	await tray.getByRole("button", { name: "荧光笔" }).click();
	await page.getByRole("button", { name: "粗细 34" }).click();
	await drag(page, [at(0, 0), at(150, 0)]);
	await tray.getByRole("button", { name: "钢笔" }).click();
	await drag(page, [at(0, 100), at(150, 100)]);
	const [marker, pen] = (await elements(page)) as InkElement[];
	expect(marker).toMatchObject({ tool: "marker", color: "#34c759" });
	expect((marker.size * marker.w) / marker.nw).toBeCloseTo(34, 0);
	expect(pen).toMatchObject({ tool: "pen", color: "auto" });
	expect((pen.size * pen.w) / pen.nw).toBeCloseTo(4, 0);
});

test("adds a note, a shape and a text, and writes in them", async ({ page }) => {
	await open(page);
	await page.getByRole("button", { name: "便笺", exact: true }).click();
	await page.locator(".yb-note").nth(4).click();
	// Typing goes into the selected note without a click first.
	await page.keyboard.type("Buy milk");
	await expect(page.locator(".yb-field")).toHaveValue("Buy milk");
	await page.keyboard.press("Escape");
	await expect(page.locator(".yb-field")).toHaveCount(0);
	const [note] = (await elements(page)) as StickyElement[];
	expect(note).toMatchObject({ type: "sticky", text: "Buy milk", fill: "#b9e0ff" });
	// In the middle of what is visible.
	expect(note.x + note.w / 2).toBeCloseTo(0, 0);
	expect(note.y + note.h / 2).toBeCloseTo(0, 0);

	await page.getByRole("button", { name: "形状", exact: true }).click();
	await page.getByRole("button", { name: "五角星" }).click();
	expect((await elements(page))[1]).toMatchObject({ type: "shape", kind: "star" });

	await page.mouse.dblclick(...at(-400, -200));
	await page.keyboard.type("Hello");
	await page.mouse.click(...at(-400, 200));
	const text = (await elements(page))[2] as BoardElement & { text: string; x: number };
	expect(text).toMatchObject({ type: "text", text: "Hello" });
	expect(text.x).toBeCloseTo(-400, 0);
	// The text and the typing are one step.
	await page.keyboard.press("ControlOrMeta+z");
	expect(await elements(page)).toHaveLength(2);

	// A text left empty is not kept.
	await page.mouse.dblclick(...at(-400, -200));
	await expect(page.locator(".yb-field")).toBeFocused();
	await page.mouse.click(...at(-400, 200));
	expect(await elements(page)).toHaveLength(2);
});

test("undo works from its button while a text is being written", async ({ page }) => {
	await open(page);
	await put(page, [box("a", -400, -200)]);
	const undo = page.getByRole("button", { name: "撤销", exact: true });

	await page.mouse.dblclick(...at(0, 0));
	await page.keyboard.type("abc");
	expect(await elements(page)).toHaveLength(2);
	await page.mouse.dblclick(...at(200, 150));
	await page.keyboard.type("def");
	await undo.click();
	expect((await elements(page)).map((el) => el.type)).toEqual(["shape", "text"]);

	// An empty text goes away; the step before it stays.
	await page.mouse.dblclick(...at(200, 150));
	await undo.click();
	expect(await elements(page)).toHaveLength(2);
});

test("Shift + 1 shows everything, or types into the selected note", async ({ page }) => {
	await open(page);
	await put(page, [box("a", -3000, 0), box("b", 3000, 0)]);
	await page.evaluate(() => window.__board?.setSelection([]));
	await page.evaluate(() => window.__board?.root.focus());
	const zoom = () => page.evaluate(() => window.__board?.getZoom());
	expect(await zoom()).toBe(1);
	await page.keyboard.press("Shift+Digit1");
	await expect.poll(zoom).toBeLessThan(0.3);

	await page.evaluate(() => window.__board?.setSelection(["a"]));
	await page.keyboard.press("Shift+Digit1");
	await page.keyboard.press("Escape");
	expect((await elements(page))[0]).toMatchObject({ id: "a", text: "!" });
});

test("a board set by the host is saved as well", async ({ page }) => {
	await open(page, "");
	await page.evaluate(() =>
		window.__board?.setData({ version: 1, elements: [] }),
	);
	await page.waitForTimeout(700);
	await page.reload();
	await page.waitForFunction(() => window.__board);
	expect(await elements(page)).toHaveLength(0);
});

test("moves, resizes, copies and deletes", async ({ page }) => {
	await open(page);
	await put(page, [box("a", -60, -40)]);
	await drag(page, [at(0, 0), at(101, 53)]);
	expect((await elements(page))[0]).toMatchObject({ x: 41, y: 13, w: 120, h: 80 });
	expect(await selection(page)).toEqual(["a"]);

	// The handle sits 4 px off the corner.
	await drag(page, [at(165, 97), at(205, 127)]);
	expect((await elements(page))[0]).toMatchObject({ x: 41, y: 13, w: 160, h: 110 });
	await page.keyboard.press("ArrowRight");
	await page.keyboard.press("Shift+ArrowUp");
	expect((await elements(page))[0]).toMatchObject({ x: 42, y: 3 });

	await page.keyboard.press("ControlOrMeta+c");
	await page.keyboard.press("ControlOrMeta+v");
	await page.keyboard.press("ControlOrMeta+d");
	const all = (await elements(page)) as (BoardElement & { x: number })[];
	expect(all.map((el) => el.x)).toEqual([42, 66, 90]);
	expect(new Set(all.map((el) => el.id)).size).toBe(3);

	await page.keyboard.press("Delete");
	expect(await elements(page)).toHaveLength(2);
	await page.keyboard.press("ControlOrMeta+a");
	expect(await selection(page)).toHaveLength(2);
	await page.keyboard.press("Backspace");
	expect(await elements(page)).toHaveLength(0);
});

test("stays drawn when its size changes, as when a keyboard opens", async ({ page }) => {
	await open(page);
	await put(page, [box("a", -60, -40)]);
	const inked = () =>
		page.evaluate(() => {
			const canvas = document.querySelector(".yb-surface canvas") as HTMLCanvasElement;
			const { data } = (canvas.getContext("2d") as CanvasRenderingContext2D).getImageData(0, 0, canvas.width, canvas.height);
			return data.some((value) => value > 0);
		});
	await expect.poll(inked).toBe(true);
	// Past the way a new element drops in, which draws every frame.
	await page.waitForTimeout(600);
	await page.setViewportSize({ width: SIZE.width, height: 500 });
	await expect.poll(() => page.evaluate(() => (document.querySelector(".yb-surface canvas") as HTMLCanvasElement).height)).toBe(500);
	await page.waitForTimeout(200);
	expect(await inked()).toBe(true);
});

test("a line pulled from one shape to another follows both", async ({ page }) => {
	await open(page);
	await put(page, [box("a", -300, -40), box("b", 100, -40)]);
	await page.mouse.click(...at(-240, 0));
	// From the dot 24 px right of the shape to the left side of the other.
	await drag(page, [at(-156, 0), at(0, 40), at(110, 0)]);
	const line = (await elements(page)).at(-1) as LineElement;
	expect(line).toMatchObject({
		type: "line",
		arrowEnd: true,
		a: { to: "a", side: 1 },
		b: { to: "b", side: 3 },
	});
	expect(await selection(page)).toEqual([line.id]);

	// The picture of the line moves along with the shape it holds on to.
	const path = () =>
		page.evaluate(
			() => /M([-\d.]+) ([-\d.]+)C/.exec(window.__board?.toSvg() ?? "")?.slice(1),
		);
	const before = (await path())?.map(Number) ?? [];
	await page.mouse.click(...at(-400, 200));
	await page.keyboard.down("Alt");
	await drag(page, [at(-240, 0), at(-240, 150)]);
	await page.keyboard.up("Alt");
	const after = (await path())?.map(Number) ?? [];
	expect(after[0]).toBeCloseTo(before[0], 0);
	expect(after[1]).toBeCloseTo(before[1] + 150, 0);

	// Its end stays where it was when the shape goes.
	await page.keyboard.press("Delete");
	const left = (await elements(page)).at(-1) as LineElement;
	expect(left.a.to).toBeUndefined();
	expect(left.a.x).toBeCloseTo(after[0], 0);
	expect(left.a.y).toBeCloseTo(after[1], 0);
	expect(left.b.to).toBe("b");
});

test("the wheel pans, and zooms about the pointer with Ctrl", async ({ page }) => {
	await open(page);
	await put(page, [box("a", -60, -40)]);
	const zoom = () => page.evaluate(() => window.__board?.getZoom() ?? 0);
	await page.mouse.move(...at(200, 0));
	await page.mouse.wheel(100, 50);
	// The board moved up and left: the shape is hit where it is now.
	await page.mouse.click(...at(-100, -50));
	expect(await selection(page)).toEqual(["a"]);
	await page.mouse.click(...at(300, 300));
	expect(await selection(page)).toEqual([]);

	await page.mouse.move(...at(-100, -50));
	await page.keyboard.down("Control");
	for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -50);
	await page.keyboard.up("Control");
	expect(await zoom()).toBeGreaterThan(2);
	await page.mouse.click(...at(-100, -50));
	expect(await selection(page)).toEqual(["a"]);
	await page.evaluate(() => window.__board?.setZoom(1000));
	await expect.poll(zoom).toBe(8);
	await page.evaluate(() => window.__board?.zoomToFit());
	await expect.poll(zoom).toBe(2);
});

test("read-only: nothing to edit with, but it can be looked at", async ({ page }) => {
	await open(page, "?doc=sample&readOnly=1");
	await expect(page.locator(".yb-dock, .yb-tray, .yb-bar")).toHaveCount(0);
	const before = await elements(page);
	expect(before.length).toBeGreaterThan(10);
	await page.mouse.dblclick(...at(0, 0));
	await drag(page, [at(0, 0), at(80, 80)]);
	await page.keyboard.press("ControlOrMeta+a");
	await page.keyboard.press("Delete");
	await page.keyboard.press("t");
	expect(await elements(page)).toEqual(before);
	expect(await selection(page)).toEqual([]);
	await page.getByRole("button", { name: "更多" }).click();
	await expect(page.getByRole("menuitem", { name: "导出为 PNG" })).toBeEnabled();
	await expect(page.getByRole("menuitem", { name: "清空画板" })).toHaveCount(0);
});

test("is kept in the browser under its storage key", async ({ page }) => {
	await open(page, "");
	await page.evaluate(() => window.__board?.setData(null));
	await put(page, [box("mine", 0, 0, { text: "kept" })]);
	// Saved a moment after the last change.
	await expect
		.poll(async () => {
			await page.waitForTimeout(500);
			await page.reload();
			await page.waitForFunction(() => window.__board);
			return (await elements(page)).map((el) => el.id);
		})
		.toEqual(["mine"]);
});

test("exports a PNG and an SVG of the content", async ({ page }) => {
	await open(page);
	await put(page, [box("a", 1000, 1000, { fill: "#ff0000", stroke: "none", text: "A & B" })]);
	const result = await page.evaluate(async () => {
		const board = window.__board;
		if (!board) throw new Error("no board");
		const svg = board.toSvg();
		const bitmap = await createImageBitmap(await board.toPng({ padding: 10, scale: 1 }));
		const canvas = document.createElement("canvas");
		canvas.width = bitmap.width;
		canvas.height = bitmap.height;
		const ctx = canvas.getContext("2d");
		ctx?.drawImage(bitmap, 0, 0);
		const parsed = new DOMParser().parseFromString(svg, "image/svg+xml");
		return {
			size: [bitmap.width, bitmap.height],
			middle: [...(ctx?.getImageData(30, 30, 1, 1).data ?? [])],
			corner: [...(ctx?.getImageData(1, 1, 1, 1).data ?? [])],
			valid: parsed.querySelector("parsererror") === null,
			text: parsed.querySelector("text")?.textContent,
		};
	});
	expect(result.size[0]).toBeGreaterThanOrEqual(140);
	expect(result.size[0]).toBeLessThan(150);
	expect(result.middle).toEqual([255, 0, 0, 255]);
	expect(result.corner).toEqual([255, 255, 255, 255]);
	expect(result.valid).toBe(true);
	expect(result.text).toBe("A & B");
});

test.describe("touch", () => {
	test.use({ hasTouch: true, isMobile: true });

	test("one finger moves the board, two zoom it, and a pen tool draws", async ({ page }) => {
		await open(page);
		await put(page, [box("a", -60, -40)]);
		const client = await page.context().newCDPSession(page);
		const touch = (type: "Start" | "Move" | "End", ...points: (readonly [number, number])[]) =>
			client.send("Input.dispatchTouchEvent", {
				type: `touch${type}`,
				touchPoints: points.map(([x, y], id) => ({ x, y, id })),
			});
		const zoom = () => page.evaluate(() => window.__board?.getZoom() ?? 0);
		const swipe = async (from: readonly [number, number], to: readonly [number, number]) => {
			await touch("Start", from);
			for (let i = 1; i <= 10; i++)
				await touch("Move", [
					from[0] + ((to[0] - from[0]) * i) / 10,
					from[1] + ((to[1] - from[1]) * i) / 10,
				]);
			// Resting before the finger lifts: no gliding on.
			await page.waitForTimeout(120);
			await touch("End");
		};

		await swipe(at(200, 200), at(200, 80));
		expect(await selection(page)).toEqual([]);
		await page.touchscreen.tap(...at(0, -120));
		expect(await selection(page)).toEqual(["a"]);

		// A shape under the finger moves instead of the board.
		await swipe(at(0, -120), at(100, -120));
		const [moved] = (await elements(page)) as (BoardElement & { x: number })[];
		expect(Math.abs(moved.x - 40)).toBeLessThan(8);

		await touch("Start", at(-100, 200), at(100, 200));
		for (let i = 1; i <= 10; i++) await touch("Move", at(-100 - 10 * i, 200), at(100 + 10 * i, 200));
		await touch("End");
		expect(await zoom()).toBeCloseTo(2, 1);
		expect(await elements(page)).toHaveLength(1);

		await page.getByRole("button", { name: "绘图", exact: true }).tap();
		await swipe(at(-300, 200), at(-100, 200));
		const ink = (await elements(page))[1] as InkElement;
		expect(ink.type).toBe("ink");
		// 200 px on screen at double size.
		expect(ink.w).toBeGreaterThan(95);
		expect(ink.w).toBeLessThan(110);

		// A second finger turns a stroke into a pinch: nothing is drawn.
		await touch("Start", at(-300, 100));
		await touch("Move", at(-290, 100));
		await touch("Start", at(-290, 100), at(0, 100));
		await touch("Move", at(-250, 100), at(0, 100));
		await touch("End");
		expect(await elements(page)).toHaveLength(2);
	});
});

test("as a block: drawn full screen, shown and kept in the document", async ({ page }) => {
	await page.setViewportSize(SIZE);
	await page.goto("/");
	await page.evaluate(() => window.localStorage.clear());
	await page.reload();
	await expect(page.locator(".fo-blocks .fo-blk").first()).toBeVisible();
	await page.getByRole("button", { name: /文件|File/ }).click();
	page.once("dialog", (d) => d.accept());
	await page.getByText("新建文档").click();
	await page.keyboard.type("Doc");
	await page.keyboard.press("Enter");
	await page.keyboard.type("/画板");
	await expect(page.locator(".fo-slash-menu [role=option]").first()).toContainText("画板");
	await page.keyboard.press("Enter");

	const preview = page.locator(".yb-embed");
	// The editor resets the borders of buttons; this one keeps its frame.
	await expect(preview).toHaveCSS("border-top-width", "1px");
	await expect(preview).toHaveText("点按开始绘制");
	await preview.click();
	const dialog = page.getByRole("dialog", { name: "画板" });
	await expect(dialog.locator(".yb-dock")).toBeVisible();
	await page.waitForTimeout(400);
	await dialog.getByRole("button", { name: "绘图", exact: true }).click();
	await drag(page, [at(-100, 0), at(100, 40)]);
	await dialog.getByRole("button", { name: "结束绘图" }).click();
	await dialog.getByRole("button", { name: "便笺", exact: true }).click();
	await dialog.locator(".yb-note").first().click();
	await page.keyboard.type("in ```a``` note");
	await dialog.getByRole("button", { name: "完成", exact: true }).click();
	await expect(dialog).toHaveCount(0);
	await expect(preview.locator("svg")).toContainText("note");

	// The whole visit is one step of the document.
	await page.locator(".fo-blk-heading, .fo-blk-paragraph").first().click();
	await page.keyboard.press("ControlOrMeta+z");
	await expect(preview).toHaveText("点按开始绘制");
	await page.keyboard.press("ControlOrMeta+Shift+z");
	await expect(preview.locator("svg")).toBeVisible();

	// Opened again it is all there; leaving without a change changes nothing.
	await preview.click();
	await expect(dialog.locator(".yb-surface")).toBeVisible();
	await page.waitForTimeout(400);
	await page.keyboard.press("ControlOrMeta+a");
	await expect(dialog.locator('.yb-bar[data-open="true"]')).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(dialog).toHaveCount(1);
	await page.keyboard.press("Escape");
	await expect(dialog).toHaveCount(0);

	await page.getByRole("tab", { name: /预览/ }).click();
	await expect(page.locator('[data-block="board"] svg')).toBeVisible();
	await page.getByRole("tab", { name: /源码/ }).click();
	const source = page.locator(".fo-md-source textarea");
	await expect(source).toHaveValue(/```block:board\n\{.*"type":"sticky".*\}\n```/);
	await page.getByRole("tab", { name: /所见即所得/ }).click();
	await expect(preview.locator("svg")).toContainText("note");
});

test.describe("as a block on a phone", () => {
	test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 664 } });

	test("the first tap selects the board, the second opens it", async ({ page }) => {
		await page.goto("/");
		await page.evaluate(() =>
			(window as never as { localStorage: Storage }).localStorage.clear(),
		);
		await page.reload();
		await page.locator(".fo-blocks [data-rich]").nth(1).tap();
		await page.keyboard.press("End");
		await page.keyboard.press("Enter");
		await page.keyboard.type("/画板");
		await page.locator(".fo-slash-menu [role=option]").first().tap();
		const board = page.locator(".fo-blk-board");
		// A new block is selected as well; start from one that is not.
		await expect(board).toHaveClass(/selected/);
		await page.locator(".fo-blocks [data-rich]").nth(1).tap();
		await expect(board).not.toHaveClass(/selected/);

		const dialog = page.getByRole("dialog", { name: "画板" });
		const middle = async () => {
			const box = await page.locator(".yb-embed").boundingBox();
			if (!box) throw new Error("no board");
			await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
		};
		await middle();
		await expect(board).toHaveClass(/selected/);
		await expect(dialog).toHaveCount(0);
		await middle();
		await expect(dialog.locator(".yb-dock")).toBeVisible();
		await page.waitForTimeout(400);
		await dialog.getByRole("button", { name: "完成", exact: true }).tap();
		await expect(dialog).toHaveCount(0);
		await page
			.getByRole("toolbar", { name: "键盘工具栏" })
			.getByRole("button", { name: "删除", exact: true })
			.tap();
		await expect(board).toHaveCount(0);
	});
});

test("a host closes it with its own back button, and takes the exported file", async ({ page }) => {
	const dist = new URL("../packages/board/dist/", import.meta.url);
	await page.route("http://board.test/**", (route) => {
		const name = new URL(route.request().url()).pathname.slice(1);
		if (!name)
			return route.fulfill({
				contentType: "text/html",
				body: '<!doctype html><link rel="stylesheet" href="/style.css">',
			});
		return route.fulfill({
			contentType: name.endsWith(".css") ? "text/css" : "text/javascript",
			body: readFileSync(new URL(name, dist)),
		});
	});
	await page.setViewportSize(SIZE);
	await page.goto("http://board.test/");
	const calls = await page.evaluate(async () => {
		const calls: string[] = [];
		const path = "/index.js";
		const { openBoard } = await import(path);
		await new Promise<void>((resolve) => {
			openBoard({
				locale: "zh",
				saveFile: (file: File) => void calls.push(`${file.name} ${file.type}`),
				onOpen: (close: () => void) => {
					calls.push("open");
					Object.assign(window, { closeBoard: close });
					resolve();
				},
				onDone: () => calls.push("done"),
				onClose: () => calls.push("close"),
			}).insert([{ type: "shape", id: "a", kind: "rect", x: 0, y: 0, w: 90, h: 60 }]);
		});
		Object.assign(window, { calls });
		return calls;
	});
	expect(calls).toEqual(["open"]);
	const dialog = page.getByRole("dialog", { name: "画板" });
	await dialog.getByRole("button", { name: "更多", exact: true }).click();
	await dialog.getByText("导出为 PNG").click();
	const seen = () => page.evaluate(() => (window as never as { calls: string[] }).calls);
	await expect.poll(seen).toContain("画板.png image/png");
	await page.evaluate(() => (window as never as { closeBoard(): void }).closeBoard());
	await expect(dialog).toHaveCount(0);
	expect((await seen()).slice(-2)).toEqual(["done", "close"]);
});
