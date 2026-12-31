import { readFileSync } from "node:fs";
import { devices, expect, type Page, test } from "@playwright/test";

/*
 * Diagrams (packages/mermaid): written and checked as text, drawn beside it,
 * and the same wherever they are shown.
 */

const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];
const dists: Record<string, URL> = {
	mermaid: new URL("../packages/mermaid/dist/", import.meta.url),
	glass: new URL("../packages/float-glass/dist/", import.meta.url),
	"": new URL("../packages/folio/dist/", import.meta.url),
};
const glass = process.env.E2E_SKIN === "float-glass";
const FLOW = "flowchart TD\n    A[开始] --> B[结束]";
const fenced = (code: string) => `\`\`\`mermaid\n${code}\n\`\`\``;

interface Way {
	options?: string;
	/** Mermaid itself does not arrive until this is over. */
	until?: Promise<void>;
	/** Nor then. */
	fails?: () => boolean;
}

async function open(page: Page, note = "", way: Way = {}) {
	await page.route("http://folio.test/**", async (route) => {
		const [, dir, file] =
			new URL(route.request().url()).pathname.match(
				/^\/(?:(mermaid|glass)\/)?(.*)$/,
			) ?? [];
		if (file) {
			const engine =
				dir === "mermaid" && !/^(index|reader-[\w-]+)\.js$|css$/.test(file);
			if (engine) await way.until;
			if (engine && way.fails?.()) return route.abort();
			return route.fulfill({
				contentType: file.endsWith(".css") ? "text/css" : "text/javascript",
				body: readFileSync(new URL(file, dists[dir ?? ""])),
			});
		}
		return route.fulfill({
			contentType: "text/html",
			body: `<!doctype html><html lang="zh"${glass ? ' data-skin="float-glass"' : ""}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/glass/style.css"><link rel="stylesheet" href="/mermaid/style.css"><style>body{margin:0}</style></head><body><div id="a" style="height:100vh"></div><script type="module">
import { createEditor } from "/folio.standalone.js";
${glass ? 'import { floatGlass } from "/glass/index.js";' : ""}
import { mermaidHtml, mermaidPlugin } from "/mermaid/index.js";
window.mermaidHtml = mermaidHtml;
window.a = createEditor("#a", { locale: "zh", versions: false, ${glass ? "skin: floatGlass," : ""} plugins: [mermaidPlugin()], defaultValue: ${JSON.stringify(note)}, ...(${way.options ?? "{}"}) });
</script></body></html>`,
		});
	});
	// WebKit counts what a script is still waiting for as part of the page.
	await page.goto("http://folio.test/", {
		waitUntil: way.until ? "commit" : "load",
	});
	await page.locator(".fo-blocks").waitFor();
}

// biome-ignore lint/suspicious/noExplicitAny: the page's globals
const run = <T>(page: Page, fn: (w: any) => T) =>
	page.evaluate(`(${fn.toString()})(window)`) as Promise<T>;
const markdown = (page: Page) =>
	run(page, (w) => w.a.getMarkdown().trim() as string);
const text = (page: Page, nth = 0) =>
	page.locator(".fo-blk [contenteditable=true]").nth(nth);
const source = (page: Page) => page.locator(".fo-mermaid-source").last();
const view = (page: Page) => page.locator(".fo-mermaid-view");
const picture = (page: Page) => view(page).locator(".fo-mermaid > svg");
const middle = async (page: Page, selector: string, nth = 0) => {
	const box = await page.locator(selector).nth(nth).boundingBox();
	if (!box) throw new Error(`${selector} is not there`);
	return [box.x + box.width / 2, box.y + box.height / 2] as const;
};
const press = async (page: Page, selector: string) =>
	page.mouse.click(...(await middle(page, selector)));
const tap = async (page: Page, selector: string, nth = 0) =>
	page.touchscreen.tap(...(await middle(page, selector, nth)));

test("typed as a fence, begun with a sample, drawn while one writes", async ({
	page,
}) => {
	await open(page);
	await text(page).click();
	await page.keyboard.type("```mermaid");
	await expect(source(page)).toBeFocused();
	await expect(view(page)).toHaveAttribute("data-state", "empty");
	await page.getByRole("button", { name: "流程图" }).click();
	await expect(picture(page)).toContainText("做完了吗");
	await expect(source(page)).toBeFocused();
	await expect(page.locator(".fo-mermaid-samples").last()).toBeHidden();
	// The next line begins where the last one did.
	await page.keyboard.press("Enter");
	await page.keyboard.type("C --> E[收工]");
	await expect(picture(page)).toContainText("收工");
	await page.keyboard.press("ControlOrMeta+Enter");
	await expect(source(page)).toHaveCount(0);
	await expect(page.locator(".fo-blk-mermaid.selected")).toHaveCount(1);
	expect(await markdown(page)).toMatch(
		/^```mermaid\nflowchart TD\n[^`]*\n {4}D --> B\n {4}C --> E\[收工\]\n```$/,
	);
	// All that was written is one step.
	await page.keyboard.press("ControlOrMeta+z");
	await expect(view(page)).toHaveAttribute("data-state", "empty");
});

test("from the menu, and closed by a click elsewhere", async ({ page }) => {
	await open(page, "上");
	await text(page).click();
	await page.keyboard.press("End");
	await page.keyboard.press("Enter");
	await page.keyboard.type("/图表");
	await page.keyboard.press("Enter");
	await expect(source(page)).toBeFocused();
	await page.keyboard.insertText(FLOW);
	await expect(picture(page)).toContainText("开始");
	await text(page).click();
	await expect(source(page)).toHaveCount(0);
	expect(await markdown(page)).toBe(`上\n\n${fenced(FLOW)}`);
});

test("a mistake keeps the last drawing, says where, and leads there", async ({
	page,
}) => {
	await open(page, fenced(FLOW));
	await expect(picture(page)).toBeVisible();
	await press(page, ".fo-mermaid-view");
	await expect(source(page)).toHaveCount(0);
	await press(page, ".fo-mermaid-view");
	await expect(source(page)).toBeFocused();
	await page.keyboard.press("Enter");
	await page.keyboard.type("B --> C[没关");
	await expect(picture(page)).toContainText("结束");
	const error = page.locator(".fo-mermaid-error").last();
	await expect(error).toContainText("第 3 行");
	await page.keyboard.press("ControlOrMeta+Home");
	await error.click();
	expect(
		await source(page).evaluate((el: HTMLTextAreaElement) =>
			el.value.slice(0, el.selectionStart).split("\n").at(-1),
		),
	).toBe("    B --> C");
	await page.keyboard.press("Escape");
	// It is kept as it is written, with what is wrong.
	await expect(view(page)).toHaveAttribute("data-state", "wrong");
	await expect(view(page)).toContainText("第 3 行");
	await expect(view(page)).toContainText("B --> C[没关");
	await expect(
		page.getByRole("group").getByRole("button", { name: /第 3 行/ }),
	).toBeVisible();
	expect(await markdown(page)).toContain("B --> C[没关");
});

test("Tab moves lines in and out, and the field has its own undo", async ({
	page,
}) => {
	await open(page, fenced("flowchart TD\nA --> B\nB --> C"));
	await press(page, ".fo-mermaid-view");
	await page.keyboard.press("ControlOrMeta+Shift+e");
	await expect(source(page)).toBeFocused();
	await source(page).evaluate((el: HTMLTextAreaElement) =>
		el.setSelectionRange(13, el.value.length),
	);
	await page.keyboard.press("Tab");
	await expect(source(page)).toHaveValue(
		"flowchart TD\n    A --> B\n    B --> C",
	);
	await page.keyboard.press("Shift+Tab");
	await expect(source(page)).toHaveValue("flowchart TD\nA --> B\nB --> C");
	await page.keyboard.press("End");
	await page.keyboard.type("%%");
	await expect(source(page)).toHaveValue(/%%$/);
	// How much one step takes back is the browser's to say.
	await page.keyboard.press("ControlOrMeta+z");
	await expect(source(page)).not.toHaveValue(/%%$/);
	await expect(page.locator(".fo-blk-mermaid")).toHaveCount(1);
});

test("a tall one is seen whole while one writes", async ({ page }) => {
	const tall = `flowchart TD\n    ${[..."ABCDEFGH"].join(" --> ")}`;
	await open(page, `上\n\n${fenced(tall)}\n\n下`);
	await expect(picture(page)).toBeVisible();
	const before = (await picture(page).boundingBox())?.height ?? 0;
	expect(before).toBeGreaterThan(600);
	const [x] = await middle(page, ".fo-mermaid-view");
	for (const _ of "12") {
		await page.mouse.click(x, 300);
		await page.waitForTimeout(100);
	}
	await expect(source(page)).toBeFocused();
	const panel = page.locator(".fo-following").last();
	await expect
		.poll(async () => {
			const above = await picture(page).boundingBox();
			const under = await panel.boundingBox();
			return (
				above && under && above.y > 40 && above.y + above.height <= under.y
			);
		})
		.toBe(true);
	await page.keyboard.press("Escape");
	expect((await picture(page).boundingBox())?.height).toBe(before);
});

test("code that says it is Mermaid can be drawn", async ({ page }) => {
	await open(page, "上", {
		options: `{ defaultValue: undefined, defaultBlocks: undefined }`,
	});
	await run(page, (w) =>
		w.a.setBlocks([
			{
				id: "c",
				type: "code",
				props: { language: "mermaid", code: "pie\n  \"甲\" : 1" },
			},
		]),
	);
	await run(page, (w) =>
		w.a.setSelection({ kind: "blocks", anchor: "c", focus: "c" }),
	);
	await page.getByRole("button", { name: "画成图" }).click();
	await expect(picture(page)).toContainText("甲");
	expect(await markdown(page)).toBe(fenced('pie\n  "甲" : 1'));
});

test("pasted from a page or as Markdown", async ({ page }) => {
	await open(page, "上");
	const paste = (data: Record<string, string>) =>
		text(page).evaluate((el, all) => {
			const clipboardData = new DataTransfer();
			for (const [type, value] of Object.entries(all))
				clipboardData.setData(type, value);
			el.dispatchEvent(
				new ClipboardEvent("paste", {
					clipboardData,
					bubbles: true,
					cancelable: true,
				}),
			);
		}, data);
	await text(page).click();
	await paste({
		"text/html": `<p>说明</p><pre><code class="language-mermaid">${FLOW.replace(">", "&gt;")}</code></pre>`,
		"text/plain": FLOW,
	});
	await expect(picture(page)).toContainText("开始");
	expect(await markdown(page)).toContain(fenced(FLOW));
});

test("looks the same in the editor, the preview and a page", async ({
	page,
}) => {
	await open(page, `上\n\n${fenced(FLOW)}`);
	await expect(picture(page)).toBeVisible();
	const own = await run(page, (w) =>
		w.mermaidHtml("flowchart TD\n    A[开始] --> B[结束]"),
	);
	const same = (all: Page, selector: string) =>
		all.locator(selector).evaluate((el, html) => {
			const other = document.createElement("div");
			other.innerHTML = html;
			return el.outerHTML === other.innerHTML;
		}, own);
	expect(await same(page, ".fo-mermaid-view .fo-mermaid")).toBe(true);
	await run(page, (w) => w.a.setMode("preview"));
	await expect(page.locator(".fo-preview .fo-mermaid > svg")).toBeVisible();
	expect(await same(page, ".fo-preview .fo-mermaid")).toBe(true);
});

test("until Mermaid is there it says so, in the preview too", async ({
	page,
}) => {
	let arrive = () => {};
	const until = new Promise<void>((resolve) => {
		arrive = resolve;
	});
	await open(page, `${fenced(FLOW)}\n\n下`, { until });
	await expect(view(page)).toContainText("正在准备画图");
	await run(page, (w) => w.a.setMode("preview"));
	await expect(page.locator(".fo-preview .fo-mermaid-wait")).toContainText(
		"flowchart TD",
	);
	arrive();
	await expect(page.locator(".fo-preview .fo-mermaid > svg")).toBeVisible();
	await expect(page.locator(".fo-preview [data-fo-wait]")).toHaveCount(0);
	await run(page, (w) => w.a.setMode("wysiwyg"));
	await expect(picture(page)).toBeVisible();
});

test("what cannot be loaded says so, and can be tried again", async ({
	page,
}) => {
	await open(page, fenced(FLOW), { fails: () => true });
	await expect(view(page)).toContainText("没有加载成功");
	expect(await markdown(page)).toBe(fenced(FLOW));
	await press(page, ".fo-mermaid-view");
	await press(page, ".fo-mermaid-view");
	await expect(view(page)).toContainText("没有加载成功");
	await expect(source(page)).toHaveCount(0);
});

test.describe("with a finger", () => {
	test.use(phone);
	const NOTE = `上\n\n${fenced(FLOW)}\n\n下`;

	test("is selected first, then opened, moved and deleted", async ({
		page,
	}) => {
		await open(page, NOTE);
		await expect(picture(page)).toBeVisible();
		await tap(page, ".fo-mermaid-view");
		await expect(page.locator(".fo-blk-mermaid.selected")).toHaveCount(1);
		await expect(source(page)).toHaveCount(0);
		await tap(page, ".fo-mermaid-view");
		await expect(source(page)).toBeFocused();
		expect(
			await source(page).evaluate((el) =>
				Number.parseFloat(getComputedStyle(el).fontSize),
			),
		).toBeGreaterThanOrEqual(16);
		await page.keyboard.press("Enter");
		await page.keyboard.type("B --> C[再见]");
		await expect(picture(page)).toContainText("再见");
		await page.locator('.fo-following[data-ready=""]').waitFor();
		await page.locator(".fo-mermaid-done").last().tap();
		const next = fenced(`${FLOW}\n    B --> C[再见]`);
		expect(await markdown(page)).toBe(`上\n\n${next}\n\n下`);
		await page.getByRole("button", { name: "上移" }).last().tap();
		expect(await markdown(page)).toBe(`${next}\n\n上\n\n下`);
		await page.getByRole("button", { name: "删除" }).last().tap();
		expect(await markdown(page)).toBe("上\n\n下");
	});

	test("an empty one can be selected and deleted", async ({ page }) => {
		await open(page, "上\n\n```mermaid\n```\n\n下");
		await tap(page, ".fo-mermaid-view");
		await page.getByRole("button", { name: "删除" }).last().tap();
		expect(await markdown(page)).toBe("上\n\n下");
	});

	test("a wide one can be moved sideways, and stays readable", async ({
		page,
	}) => {
		const wide = `flowchart LR\n    ${[..."ABCDEFGH"].join(" --> ")}`;
		await open(page, fenced(wide));
		await expect(picture(page)).toBeVisible();
		const [inner, outer] = await page
			.locator(".fo-mermaid")
			.evaluate((el) => [el.scrollWidth, el.clientWidth]);
		expect(inner).toBeGreaterThan(outer);
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth),
		).toBeLessThanOrEqual(390);
	});

	test("read-only, nothing opens, and links can be followed", async ({
		page,
	}) => {
		await open(page, fenced(`${FLOW}\n    click A "https://ok.example/"`), {
			options: "{ readOnly: true }",
		});
		await expect(picture(page).locator("a")).toHaveAttribute(
			"href",
			"https://ok.example/",
		);
		await tap(page, ".fo-mermaid-view");
		await tap(page, ".fo-mermaid-view");
		await expect(source(page)).toHaveCount(0);
	});
});
