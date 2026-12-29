import { readFileSync } from "node:fs";
import { devices, expect, type Page, test } from "@playwright/test";

/*
 * On a phone while the keyboard is away: a short toolbar at the bottom, with
 * what needs no caret. As in mobile.spec.ts the keyboard is only a smaller
 * visual viewport.
 */

const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];
test.use(phone);

const dist = (name: string) =>
	new URL(`../packages/${name}/dist/`, import.meta.url);
const dists: Record<string, URL> = {
	"": dist("folio"),
	agent: dist("agent"),
	glass: dist("float-glass"),
};
const KEYBOARD = 300;
const LOOKS = ["default", "float-glass"] as const;
const LONG = Array.from({ length: 40 }, (_, i) => `第 ${i + 1} 段。还有一句。`);

async function open(page: Page, value: string, options = "{}", look = "default") {
	await page.addInitScript(() => {
		const vv = new EventTarget() as EventTarget & Record<string, number>;
		Object.assign(vv, { offsetTop: 0, offsetLeft: 0, scale: 1 });
		Object.defineProperty(vv, "width", { get: () => window.innerWidth });
		let covered = 0;
		Object.defineProperty(vv, "height", {
			get: () => window.innerHeight - covered,
		});
		Object.defineProperty(window, "visualViewport", { value: vv });
		Object.assign(window, {
			keyboard: (height: number) => {
				covered = height;
				vv.dispatchEvent(new Event("resize"));
			},
		});
	});
	const glass = look === "float-glass";
	await page.route("http://folio.test/**", (route) => {
		const [, dir, file] =
			new URL(route.request().url()).pathname.match(
				/^\/(?:(agent|glass)\/)?(.*)$/,
			) ?? [];
		if (!file)
			return route.fulfill({
				contentType: "text/html",
				body: `<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/agent/style.css">${glass ? '<link rel="stylesheet" href="/glass/style.css">' : ""}</head><body style="margin:0"><div id="a" style="height:100vh"></div><script type="module">
import { createEditor } from "/folio.standalone.js";
import { createAgent } from "/agent/index.js";
${glass ? 'import { floatGlass } from "/glass/index.js";' : ""}
window.agent = createAgent({ chat: false });
window.a = createEditor("#a", { locale: "zh", versions: false, ${glass ? "skin: floatGlass," : ""} plugins: [window.agent], defaultValue: ${JSON.stringify(value)}, ...(${options}) });
</script></body></html>`,
			});
		return route.fulfill({
			contentType: file.endsWith(".css") ? "text/css" : "text/javascript",
			body: readFileSync(new URL(file, dists[dir ?? ""])),
		});
	});
	await page.goto("http://folio.test/");
	await page.locator(".folio").waitFor();
}

// biome-ignore lint/suspicious/noExplicitAny: the page's globals
const run = <T>(page: Page, fn: (w: any) => T) =>
	page.evaluate(`(${fn.toString()})(window)`) as Promise<T>;
const keyboard = (page: Page, height: number) =>
	page.evaluate(
		(h) => (window as unknown as { keyboard(h: number): void }).keyboard(h),
		height,
	);
const markdown = (page: Page) => run(page, (w) => w.a.getMarkdown() as string);
const rest = (page: Page) => page.getByRole("toolbar", { name: "常用工具" });
const tool = (page: Page, name: string) =>
	rest(page).getByRole("button", { name, exact: true });
const dock = (page: Page) => page.getByRole("toolbar", { name: "键盘工具栏" });
const rich = (page: Page, index = 0) =>
	page.locator(".fo-blocks [data-rich]").nth(index);
const focused = (page: Page) =>
	page.evaluate(() => document.activeElement?.tagName);

for (const look of LOOKS) {
	test(`${look}: it is there without a keyboard, and gives way to one`, async ({
		page,
	}) => {
		await open(page, LONG.join("\n\n"), "{}", look);
		await expect(rest(page)).toBeVisible();
		expect(await focused(page)).toBe("BODY");
		const box = await rest(page).boundingBox();
		expect((box?.y ?? 0) + (box?.height ?? 999)).toBeLessThanOrEqual(664);
		// All of its buttons are in sight, and large enough.
		for (const button of await rest(page).getByRole("button").all()) {
			const at = await button.boundingBox();
			expect(at?.width).toBeGreaterThanOrEqual(40);
			expect(at?.height).toBeGreaterThanOrEqual(40);
			expect((at?.x ?? 0) + (at?.width ?? 999)).toBeLessThanOrEqual(390);
		}

		await rich(page, 1).tap();
		await expect(rest(page)).toHaveCount(0);
		await keyboard(page, KEYBOARD);
		await expect(dock(page)).toBeVisible();
		await expect(rest(page)).toHaveCount(0);

		// Not while the keyboard slides, nor beside the one that leaves.
		await run(page, () => (document.activeElement as HTMLElement).blur());
		await page.waitForTimeout(500);
		await expect(rest(page)).toHaveCount(0);
		await keyboard(page, 0);
		await expect(rest(page)).toBeVisible();
		await expect(dock(page)).toHaveCount(0);

		// The end of the text comes out above it.
		await page
			.locator("[data-scroller]")
			.evaluate((el) => el.scrollTo(0, el.scrollHeight));
		const last = await rich(page, LONG.length - 1).boundingBox();
		const bar = await rest(page).boundingBox();
		expect((last?.y ?? 999) + (last?.height ?? 0)).toBeLessThan(bar?.y ?? 0);
	});

	test(`${look}: mark a sentence and say what to do, without the text's caret`, async ({
		page,
	}) => {
		await open(page, "第一句。第二句。\n\n第二段。", "{}", look);
		await tool(page, "标记").tap();
		const bar = page.locator(".ya-bar:not([data-leaves])");
		await expect(bar).toBeVisible();
		await expect(rest(page)).toHaveCount(0);
		await expect(bar.getByRole("button", { name: "写要求" })).toBeHidden();
		await rich(page).tap({ position: { x: 20, y: 12 } });
		expect(await focused(page)).toBe("BODY");
		await bar.getByRole("button", { name: "写要求" }).tap();
		// One can type at once: nothing else to press.
		const field = page.locator(".fo-annotation-controls textarea");
		await expect(field).toBeFocused();
		await expect(rest(page)).toHaveCount(0);
		await page.keyboard.type("短一点");
		await page.keyboard.press("Escape");
		await expect(rest(page)).toBeVisible();
		expect(
			await run(page, (w) =>
				w.agent.getMarks(w.a).map((mark: { note: string }) => mark.note),
			),
		).toEqual(["短一点"]);
	});
}

test("undo and redo bring no keyboard, and show what came back", async ({
	page,
}) => {
	await open(page, LONG.join("\n\n"));
	await expect(tool(page, "撤销")).toBeDisabled();
	await rich(page, 0).tap();
	await page.keyboard.type("新");
	await run(page, () => (document.activeElement as HTMLElement).blur());
	await expect(rest(page)).toBeVisible();
	await page.locator("[data-scroller]").evaluate((el) => el.scrollTo(0, 1500));
	await tool(page, "撤销").tap();
	expect(await markdown(page)).not.toContain("新");
	await expect(rich(page, 0)).toBeInViewport();
	expect(await focused(page)).toBe("BODY");
	await expect(rest(page)).toBeVisible();
	await tool(page, "重做").tap();
	expect(await markdown(page)).toContain("新");
	expect(await focused(page)).toBe("BODY");
});

test("finds, and copies all of it as Markdown and nothing else", async ({
	page,
	context,
	browserName,
}) => {
	await open(page, "# 标题\n\n有**粗体**。\n\n- 一项");
	await expect(rest(page)).toBeVisible();
	const names = await rest(page)
		.getByRole("button")
		.evaluateAll((all) => all.map((each) => each.getAttribute("aria-label")));
	expect(names).toEqual([
		"插入",
		"标记",
		"待办列表",
		"在文档中查找",
		"复制全文",
		"撤销",
		"重做",
		"回到键盘",
	]);

	await tool(page, "在文档中查找").tap();
	const query = page.getByRole("searchbox", { name: "查找文本" });
	await expect(query).toBeFocused();
	await query.fill("粗体");
	await expect(page.locator(".fo-find")).toContainText("1 / 1");
	await page.keyboard.press("Escape");
	await expect(query).toHaveCount(0);
	expect(await focused(page)).toBe("BODY");
	await expect(rest(page)).toBeVisible();

	// Only Chromium lets a page read what it wrote.
	if (browserName === "chromium")
		await context.grantPermissions(["clipboard-read", "clipboard-write"]);
	// The page is on plain http: the browser copies, as on such a site.
	await page.evaluate(() => {
		document.addEventListener("copy", (e) =>
			Object.assign(window, { seen: [...(e.clipboardData?.types ?? [])] }),
		);
		const set = DataTransfer.prototype.setData;
		DataTransfer.prototype.setData = function (type, value) {
			const all = (window as unknown as { put?: string[][] }).put ?? [];
			Object.assign(window, { put: [...all, [type, value]] });
			return set.call(this, type, value);
		};
	});
	await tool(page, "复制全文").tap();
	expect(await run(page, (w) => w.put)).toEqual([
		["text/plain", "# 标题\n\n有**粗体**。\n\n- 一项"],
	]);
	expect(await focused(page)).toBe("BODY");
	await expect(rest(page)).toBeVisible();
});

test("eight buttons fit on a narrow phone", async ({ page }) => {
	for (const [width, look] of [
		[360, "default"],
		[360, "float-glass"],
		[320, "float-glass"],
	] as const) {
		await page.setViewportSize({ width, height: 640 });
		await open(page, "一", "{}", look);
		await expect(rest(page).getByRole("button")).toHaveCount(8);
		const bar = await rest(page).boundingBox();
		for (const button of await rest(page).getByRole("button").all()) {
			const at = await button.boundingBox();
			expect(at?.width).toBeGreaterThanOrEqual(width === 320 ? 32 : 40);
			expect((at?.x ?? 0) + (at?.width ?? 999)).toBeLessThanOrEqual(
				(bar?.x ?? 0) + (bar?.width ?? 0),
			);
		}
	}
});

test("what is inserted goes behind the last line one wrote in", async ({
	page,
}) => {
	await open(page, "一\n\n二\n\n三");
	// Before there was any: at the end.
	await tool(page, "待办列表").tap();
	await expect(rich(page, 3)).toBeFocused();
	await page.keyboard.type("买水");
	await rich(page, 0).tap();
	await run(page, () => (document.activeElement as HTMLElement).blur());
	await tool(page, "待办列表").tap();
	await page.keyboard.type("第一");
	expect(await markdown(page)).toBe("一\n\n- [ ] 第一\n\n二\n\n三\n\n- [ ] 买水\n");
	await run(page, () => (document.activeElement as HTMLElement).blur());

	// The panel comes without a keyboard before it.
	await tool(page, "插入").tap();
	await expect(page.locator(".fo-dock-panel")).toBeVisible();
	expect(
		await page.evaluate(
			() => (document.activeElement as HTMLElement | null)?.inputMode,
		),
	).toBe("none");
	await dock(page).getByRole("button", { name: "回到键盘" }).tap();
	await keyboard(page, KEYBOARD);
	await expect(page.locator(".fo-dock-panel")).toHaveCount(0);
	await keyboard(page, 0);
	await run(page, () => (document.activeElement as HTMLElement | null)?.blur());

	// Back to writing where one was.
	await tool(page, "回到键盘").tap();
	await expect(rich(page, 1)).toBeFocused();
});

test("not where it is turned off, nor where nobody writes", async ({ page }) => {
	const none = async (options: string) => {
		await open(page, "一", options);
		await page.waitForTimeout(700);
		await expect(rest(page)).toHaveCount(0);
	};
	await none("{ restingToolbar: false }");
	await none("{ readOnly: true }");
	await none('{ layout: "compact" }');
	await none('{ mode: "preview", modes: ["preview", "wysiwyg"] }');
	await open(page, "一", '{ keyboardToolbar: { rest: ["undo"] } }');
	await expect(rest(page).getByRole("button")).toHaveCount(4);
});

for (const look of LOOKS) {
	test(`${look}: the panel to insert grows out of the bar, as with the keyboard`, async ({
		page,
	}) => {
		await open(page, "一\n\n二", '{ keyboardPanels: "popover" }', look);
		await rich(page, 0).tap();
		await run(page, () => (document.activeElement as HTMLElement).blur());
		await expect(rest(page)).toBeVisible();
		const before = await rest(page).boundingBox();
		const panel = page.locator(".fo-dock-popover[data-open]");
		await tool(page, "插入").tap();
		await expect(panel).toBeVisible();
		await page.waitForTimeout(600);
		// Above the bar, which stays where it is; nothing has the focus.
		const box = await panel.boundingBox();
		expect((box?.y ?? 999) + (box?.height ?? 999)).toBeLessThan(before?.y ?? 0);
		expect((before?.y ?? 0) - (box?.y ?? 0) - (box?.height ?? 0)).toBeLessThan(
			20,
		);
		expect(box?.x).toBeGreaterThanOrEqual(8);
		expect(await rest(page).boundingBox()).toEqual(before);
		expect(await focused(page)).toBe("BODY");
		await expect(page.locator(".fo-dock-panel")).toHaveCount(0);

		// Closed by its button, or by a tap beside it, which does nothing else.
		await tool(page, "插入").tap();
		await expect(page.locator(".fo-dock-popover")).toHaveCount(0);
		await tool(page, "插入").tap();
		await expect(panel).toBeVisible();
		await page.touchscreen.tap(200, 30);
		await expect(page.locator(".fo-dock-popover")).toHaveCount(0);
		expect(await focused(page)).toBe("BODY");
		await expect(rest(page)).toBeVisible();

		// Behind the line one wrote in last, ready to write.
		await tool(page, "插入").tap();
		await panel.getByRole("button", { name: "引用", exact: true }).tap();
		await keyboard(page, KEYBOARD);
		await expect(dock(page)).toBeVisible();
		await page.keyboard.type("话");
		expect(await markdown(page)).toBe("一\n\n> 话\n\n二\n");
		await expect(page.locator(".fo-dock-popover")).toHaveCount(0);
	});
}

test("an emoji from the short toolbar goes where one was, with the keyboard", async ({
	page,
}) => {
	await open(page, "一\n\n二", '{ keyboardPanels: "popover" }');
	await rich(page, 0).tap();
	await run(page, () => (document.activeElement as HTMLElement).blur());
	await tool(page, "插入").tap();
	await page
		.locator(".fo-dock-popover")
		.getByRole("button", { name: "表情", exact: true })
		.tap();
	await expect(rich(page, 0)).toBeFocused();
	await keyboard(page, KEYBOARD);
	await expect(dock(page)).toBeVisible();
	const emoji = page.locator('.fo-dock-popover[data-panel="emoji"][data-open]');
	await emoji.locator("section [data-emoji]").first().tap();
	expect(await markdown(page)).toMatch(/^一\p{Emoji}.*\n\n二\n$/u);
});
