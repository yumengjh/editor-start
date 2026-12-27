import { readFileSync } from "node:fs";
import { devices, expect, type Page, test } from "@playwright/test";

/* The plugin for long documents (packages/document), as a host would use it. */

const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];
const dists: Record<string, URL> = {
	document: new URL("../packages/document/dist/", import.meta.url),
	glass: new URL("../packages/float-glass/dist/", import.meta.url),
	fonts: new URL("../packages/fonts/", import.meta.url),
	"": new URL("../packages/folio/dist/", import.meta.url),
};

const DOC = `---
numbering: {"headings":true}
---

# One {#sec:one}

See [@](#@fig:a) here.

# Two

Figure: A picture {#fig:a}

[TOC]

<!-- pagebreak -->

The end
`;

async function open(
	page: Page,
	value = DOC,
	options = "",
	ready = ".fo-blocks [data-rich]",
) {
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
	await page.route("http://folio.test/**", (route) => {
		const [, dir, file] =
			new URL(route.request().url()).pathname.match(
				/^\/(?:(document|glass|fonts)\/)?(.*)$/,
			) ?? [];
		if (!file)
			return route.fulfill({
				contentType: "text/html",
				body: `<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/glass/style.css"><link rel="stylesheet" href="/document/style.css"></head><body style="margin:0"><div id="a" style="height:100vh"></div><script type="module">
import { createEditor } from "/folio.standalone.js";
import { documentPlugin } from "/document/index.js";
import { floatGlass } from "/glass/index.js";
window.a = createEditor("#a", { locale: "zh", versions: false, plugins: [documentPlugin()], defaultValue: ${JSON.stringify(value)}, ${options} });
</script></body></html>`,
			});
		return route.fulfill({
			contentType: file.endsWith(".css")
				? "text/css"
				: file.endsWith(".woff2")
					? "font/woff2"
					: "text/javascript",
			body: readFileSync(new URL(file, dists[dir ?? ""])),
		});
	});
	await page.goto("http://folio.test/");
	// Not the first block: the settings are there, and hidden.
	await page.locator(ready).first().waitFor();
}

// biome-ignore lint/suspicious/noExplicitAny: the page's globals
const run = <T>(page: Page, fn: (w: any, text: string) => T, text = "") =>
	page.evaluate(
		`(${fn.toString()})(window, ${JSON.stringify(text)})`,
	) as Promise<T>;
const markdown = (page: Page) => run(page, (w) => w.a.getMarkdown() as string);
const types = (page: Page) =>
	run(page, (w) => w.a.getBlocks().map((b: { type: string }) => b.type));
const says = (page: Page) =>
	page
		.locator('.fo-rich a[href^="#@"]')
		.first()
		.evaluate((el) => getComputedStyle(el, "::before").content);
const numbers = (page: Page) => page.locator(".yd-no").allInnerTexts();

test("numbers and references follow the document", async ({ page }) => {
	await open(page);
	expect(await numbers(page)).toEqual(["1", "2", "图 2-1"]);
	expect(await says(page)).toBe('"图 2-1"');
	// The settings are not seen, and nothing was written into the text.
	await expect(page.locator('[data-type="document"]')).toHaveCount(0);
	expect(await markdown(page)).toBe(DOC);
	await run(page, (w) => {
		const [settings, ...rest] = w.a.getBlocks();
		w.a.setBlocks([
			settings,
			{ id: "n", type: "heading", props: { level: 1 }, content: [{ text: "New" }] },
			...rest,
		]);
	});
	expect(await numbers(page)).toEqual(["1", "2", "3", "图 3-1"]);
	expect(await says(page)).toBe('"图 3-1"');
	await expect(page.locator(".yd-toc button")).toHaveText([/New/, /One/, /Two/]);
});

test("a reference is one step for the caret and one for Backspace", async ({
	page,
}) => {
	await open(page);
	const text = page.locator(".fo-blocks [data-rich]").nth(1);
	await text.click();
	const at = (offset: number) =>
		page.evaluate((n) => {
			// biome-ignore lint/suspicious/noExplicitAny: the page's globals
			const { a } = window as any;
			a.store.focus(a.getBlocks()[2].id, n);
		}, offset);
	await at(5);
	await page.keyboard.type("x");
	expect(await markdown(page)).toContain("See [@](#@fig:a)x here.");
	await page.keyboard.press("Backspace");
	await page.keyboard.press("Backspace");
	expect(await markdown(page)).toContain("See  here.");
	await page.keyboard.press("ControlOrMeta+z");
	await at(4);
	await page.keyboard.press("Shift+ArrowRight");
	await page.keyboard.type("over");
	// Typed over: it is text, not a reference that says something else.
	expect(await markdown(page)).toContain("See over here.");
});

test("a style changes everywhere, and can go back", async ({ page }) => {
	await open(page, "One\n\nTwo\n");
	const indent = () =>
		page
			.locator(".fo-blocks [data-rich]")
			.evaluateAll((all) => all.map((el) => getComputedStyle(el).textIndent));
	await page.locator(".fo-blocks [data-rich]").first().click();
	const style = page.getByRole("button", { name: "样式", exact: true });
	await style.click();
	const panel = page.getByRole("dialog", { name: "样式" });
	await panel.getByRole("button", { name: "调整 正文" }).click();
	const more = panel.getByRole("button", { name: "首行缩进 增加" });
	await more.click();
	await more.click();
	expect(await indent()).toEqual(["32px", "32px"]);
	expect(await markdown(page)).toBe(
		'---\nstyles: {"body":{"firstLine":2}}\n---\n\nOne\n\nTwo\n',
	);
	await panel.getByRole("button", { name: "恢复默认" }).click();
	expect(await indent()).toEqual(["0px", "0px"]);
	expect(await markdown(page)).toBe("One\n\nTwo\n");
	await panel.getByRole("button", { name: "返回" }).click();
	await panel.getByRole("button", { name: "标题 2" }).click();
	await expect(panel).toBeHidden();
	expect(await markdown(page)).toBe("## One\n\nTwo\n");
	// In the source it is the editor's own menu.
	await run(page, (w) => w.a.setMode("source"));
	await expect(style).toHaveCount(0);
	await expect(page.getByTitle("转换为")).toBeVisible();
});

test("the preview, a file and what is copied say the numbers in words", async ({
	page,
}) => {
	for (const long of ["", "virtualPreview: true"]) {
		// Shown first: before the plugin was set up.
		await open(page, DOC, `defaultMode: "preview", ${long}`, ".fo-preview h1");
		const preview = page.locator(".fo-preview");
		await expect(preview).toContainText("See 图 2-1 here.");
		await expect(preview.locator("h1").first()).toHaveText(/^1\s*One$/);
		await expect(preview.locator(".toc")).toHaveText(/1\s*One\s*2\s*Two/);
		await expect(preview).not.toContainText("@");
	}
	const file = await run(page, (w) => w.a.getFile("html").text());
	expect(file).toContain("See 图 2-1 here.");
	expect(await run(page, (w) => w.a.getHTML())).toContain("See 图 2-1 here.");
	await open(page);
	const copied = await page.evaluate(() => {
		// biome-ignore lint/suspicious/noExplicitAny: the page's globals
		const { a } = window as any;
		a.store.focus(a.getBlocks()[2].id, 0);
		return new Promise<string[]>((resolve) => {
			document.addEventListener("copy", (e) => {
				const data = e.clipboardData as DataTransfer;
				resolve([data.getData("text/html"), data.getData("text/plain")]);
			});
			const ids = a.getBlocks().map((b: { id: string }) => b.id);
			a.setSelection({ kind: "blocks", anchor: ids[1], focus: ids.at(-1) });
			setTimeout(() => {
				const data = new DataTransfer();
				(document.activeElement ?? document.body).dispatchEvent(
					new ClipboardEvent("copy", {
						bubbles: true,
						cancelable: true,
						clipboardData: data,
					}),
				);
			}, 200);
		});
	});
	expect(copied[0]).toContain("See 图 2-1 here.");
	// Pasted into another of these it is still a reference.
	expect(copied[1]).toContain("[@](#@fig:a)");
	expect(await markdown(page)).toBe(DOC);
});

test("fonts: a Chinese one is for all, a Latin one leaves Chinese alone", async ({
	page,
}) => {
	await open(page, "海边 AI\n\n- 列表\n");
	const text = page.locator(".fo-blocks [data-rich]").first();
	const pick = async (name: string) => {
		await page.locator(".fo-choice-select").click();
		await page.locator(".fo-choice-menu").getByText(name, { exact: true }).click();
	};
	await text.click();
	await page.keyboard.press("ControlOrMeta+a");
	await pick("仿宋");
	expect(await markdown(page)).toContain(
		'<span style="font-family: 仿宋">海边 AI</span>',
	);
	await pick("Times New Roman");
	expect(await markdown(page)).toContain(
		'<span style="font-family: Times New Roman, 仿宋">海边 AI</span>',
	);
	await expect(page.locator(".fo-choice-select")).toContainText(
		"仿宋 · Times New Roman",
	);
	// The same after the text was read back from what the browser shows.
	await page.keyboard.press("End");
	await page.keyboard.type("!");
	expect(await markdown(page)).toContain(
		'<span style="font-family: Times New Roman, 仿宋">海边 AI!</span>',
	);
	await page.keyboard.press("ControlOrMeta+a");
	await pick("默认字体");
	expect(await markdown(page)).toBe("海边 AI!\n\n- 列表\n");
	await page.locator(".fo-size-select").click();
	await page.locator(".fo-size-menu").getByText("四号", { exact: true }).click();
	await expect(page.locator(".fo-size-select")).toContainText("四号");
	expect(await markdown(page)).toContain("font-size: 18.67px");
});

test("the font of the body text is that of the whole document", async ({
	page,
}) => {
	await open(page, "# 标题\n\n正文\n\n- 列表\n\n`code`\n");
	await page.locator(".fo-blocks [data-rich]").nth(1).click();
	await page.getByRole("button", { name: "样式", exact: true }).click();
	const panel = page.getByRole("dialog", { name: "样式" });
	await panel.getByRole("button", { name: "调整 正文" }).click();
	await panel.getByRole("button", { name: /^中文字体/ }).click();
	await panel.getByRole("button", { name: /^仿宋/ }).click();
	await panel.getByRole("button", { name: /^西文字体/ }).click();
	await panel.getByRole("button", { name: /^Times New Roman/ }).click();
	expect(await markdown(page)).toContain(
		'styles: {"body":{"font":{"zh":"仿宋","latin":"Times New Roman"}}}',
	);
	const fonts = await page
		.locator(".fo-blocks [data-rich]")
		.evaluateAll((all) => all.map((el) => getComputedStyle(el).fontFamily));
	for (const font of fonts) expect(font).toMatch(/^"?Times New Roman.*仿宋/);
	expect(
		await page
			.locator(".fo-blocks code")
			.evaluate((el) => getComputedStyle(el).fontFamily),
	).not.toContain("仿宋");
	await expect(page.locator(".fo-choice-select")).toContainText(
		"仿宋 · Times New Roman",
	);
	const file = await run(page, (w) => w.a.getFile("html").text());
	expect(file.match(/font-family: ?Times New Roman/g)?.length).toBe(4);
});

const pagesOf = (page: Page) =>
	page.evaluate(() => {
		const root = document.querySelector(".yd-pages")?.shadowRoot;
		return [...(root?.querySelectorAll(".page") ?? [])].map((each) => ({
			text: each.querySelector(".body")?.textContent ?? "",
			footer: each.querySelector(".footer")?.textContent ?? null,
			framed: Boolean(each.querySelector(".framed")),
			over:
				(each.querySelector(".body")?.lastElementChild?.getBoundingClientRect()
					.bottom ?? 0) >
				each.getBoundingClientRect().bottom -
					(each.getBoundingClientRect().height * 25.4) / 297 +
					2,
		}));
	});

test("pages: cover and contents without numbers, a frame, long things cut", async ({
	page,
	browserName,
}) => {
	const words = "这是一段用来分页的文字，里面也有 English 和 123。";
	const long = Array.from(
		{ length: 40 },
		(_, i) => `[${i}] ${words.repeat(6)}`,
	);
	const rows = Array.from({ length: 70 }, (_, i) => `| r${i}; | ${i} |`);
	const list = Array.from({ length: 30 }, (_, i) => `${i + 1}. {i${i}} ${words}`);
	await open(
		page,
		`---
numbering: {"headings":true,"format":"chinese"}
page: {"footer":"total","frame":true}
---

# 开头

${long.join("\n\n")}

## 表

| name | n |
| --- | --- |
${rows.join("\n")}

${list.join("\n")}

# 最后
`,
	);
	await page.locator(".fo-blocks [data-rich]").first().click();
	await page.getByRole("button", { name: "插入" }).first().click();
	await page.getByRole("menuitem", { name: "封面和目录" }).click();
	await page.getByRole("button", { name: "文档", exact: true }).click();
	await page.getByRole("button", { name: "分页预览" }).click();
	await page.waitForSelector(".yd-pages[data-ready]", { state: "attached" });
	const pages = await pagesOf(page);
	expect(pages.length).toBeGreaterThan(8);
	expect(pages[0].text).toContain("文档标题");
	expect(pages[1].text).toContain("一、开头");
	expect(pages.slice(0, 2).map(({ footer }) => footer)).toEqual([null, null]);
	const total = pages.length - 2;
	pages.slice(2).forEach(({ footer, framed, over }, i) => {
		expect(footer).toBe(`第 ${i + 1} 页 共 ${total} 页`);
		expect([framed, over]).toEqual([true, false]);
	});
	const all = pages.map(({ text }) => text).join("");
	for (const part of [
		...long,
		...rows.map((_, i) => `r${i};`),
		...list.map((_, i) => `{i${i}}`),
	])
		expect(all.split(part)).toHaveLength(2);
	const more = await page.evaluate(() => {
		const root = document.querySelector(".yd-pages")?.shadowRoot as ShadowRoot;
		return {
			heads: [...root.querySelectorAll("table")].map(
				(table) => table.rows[0].cells[0].tagName,
			),
			starts: [...root.querySelectorAll("ol")].map((ol) => ol.start),
			// The number each list goes on with is that of its first whole item.
			firsts: [...root.querySelectorAll("ol")].map((ol) => {
				const whole = [...ol.children].findIndex((li) =>
					li.textContent?.startsWith("{i"),
				);
				return Number(ol.children[whole].textContent?.match(/\d+/)?.[0]) - whole;
			}),
			last: [...root.querySelectorAll<HTMLElement>("nav.toc > div")].at(-1)
				?.dataset.number,
		};
	});
	expect(more.heads.length).toBeGreaterThan(1);
	expect(new Set(more.heads)).toEqual(new Set(["TH"]));
	expect(more.starts).toEqual(more.firsts.map((n) => n + 1));
	expect(more.last).toBe(String(total));
	if (browserName === "chromium") {
		const pdf = await page.pdf({ preferCSSPageSize: true });
		expect(
			pdf.toString("latin1").match(/\/Type\s*\/Page[^s]/g),
		).toHaveLength(pages.length);
	}
	// Somewhere on a page: that place in the text.
	await page.locator(".yd-pages .page").nth(4).click();
	await expect(page.locator(".yd-pages")).toHaveCount(0);
	expect(
		await page
			.locator(".fo-editor-scroller")
			.first()
			.evaluate((el) => el.scrollTop),
	).toBeGreaterThan(500);
});

test("a Word file, with what could not be taken along", async ({ page }) => {
	await open(
		page,
		"# 报告：一/二\n\n[TOC]\n\n![](http://127.0.0.1:9/no.png)\n\n正文\n",
	);
	await page.getByRole("button", { name: "文档", exact: true }).click();
	const [file] = await Promise.all([
		page.waitForEvent("download"),
		page.getByRole("button", { name: "存成 Word" }).click(),
	]);
	expect(file.suggestedFilename()).toMatch(/^报告：一.二\.docx$/);
	await expect(page.locator(".yd-side")).toContainText("没能带进 Word");
	// The pages laid out for the contents are gone again.
	await expect(page.locator(".yd-pages")).toHaveCount(0);
	await expect(
		page.getByRole("button", { name: "存成 Word" }),
	).toBeEnabled();
});

test("a Word file comes back as it went, and goes behind what is there", async ({
	page,
}) => {
	const text = `---
styles: {"body":{"font":{"zh":"仿宋"},"size":18.67,"lineHeight":1.95,"firstLine":2,"before":0,"after":5}}
numbering: {"headings":true}
page: {"footer":"word"}
---

# 开头

正文**粗的**，见 [@](#@fig:a)。

![](data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==)

Figure: 说明 {#fig:a}
`;
	await open(page, text);
	await page.getByRole("button", { name: "文档", exact: true }).click();
	const [saved] = await Promise.all([
		page.waitForEvent("download"),
		page.getByRole("button", { name: "存成 Word" }).click(),
	]);
	const path = await saved.path();
	const load = async (file: string | { name: string; body: string }) => {
		const [chooser] = await Promise.all([
			page.waitForEvent("filechooser"),
			page.getByRole("button", { name: "打开 Word" }).click(),
		]);
		await chooser.setFiles(
			typeof file === "string"
				? file
				: {
						name: file.name,
						mimeType: "application/msword",
						buffer: Buffer.from(file.body, "latin1"),
					},
		);
		await expect(
			page.getByRole("button", { name: "打开 Word" }),
		).toBeEnabled();
	};
	await run(page, (w) =>
		w.a.setBlocks([{ id: "x", type: "paragraph", props: {}, content: [] }]),
	);
	await load(path);
	await expect.poll(() => types(page)).toEqual([
		"document",
		"heading",
		"paragraph",
		"image",
		"caption",
	]);
	expect(await numbers(page)).toEqual(["1", "图 1-1"]);
	expect(await says(page)).toBe('"图 1-1"');
	const back = await markdown(page);
	for (const part of ['"zh":"仿宋"', '"lineHeight":1.95', "**粗的**"])
		expect(back).toContain(part);
	expect(back).toContain("data:image/png;base64,");
	// A second time: added, with the settings that are there. One step to undo.
	await load(path);
	await page.getByRole("button", { name: "接在后面" }).click();
	await expect.poll(async () => (await types(page)).length).toBe(9);
	expect(await markdown(page)).toContain(back.split("---\n")[1]);
	await run(page, (w) => w.a.undo());
	expect(await markdown(page)).toBe(back);
	// Or in place of what is there, with its styles; undone in one step too.
	const other =
		'---\nnumbering: {"headings":true}\nstyles: {"body":{"size":30}}\n---\n\n原来的\n';
	await run(page, (w, text) => w.a.setMarkdown(text), other);
	await load(path);
	await page.getByRole("button", { name: "换成这份" }).click();
	await expect.poll(async () => (await types(page)).length).toBe(5);
	await expect(page.locator(".yd-asked")).toHaveCount(0);
	// The names of captions are made anew each time.
	const unnamed = (text: string) => text.replace(/#(@?)fig:\w+/g, "#$1fig");
	expect(unnamed(await markdown(page))).toBe(unnamed(back));
	await run(page, (w) => w.a.undo());
	expect(await markdown(page)).toBe(other);
	await run(page, (w, text) => w.a.setMarkdown(text), back);
	// What it cannot read changes nothing, and says why.
	const replace = () => page.getByRole("button", { name: "换成这份" }).click();
	await load({ name: "a.doc", body: "\xd0\xcf\x11\xe0 old" });
	await replace();
	await expect(page.locator(".yd-said")).toContainText("另存成");
	await load({ name: "a.docx", body: "nothing" });
	await replace();
	await expect(page.locator(".yd-said")).toContainText("读不了");
	expect(await markdown(page)).toBe(back);
});

test("deleting the top, or everything, leaves the styles", async ({ page }) => {
	const text =
		'---\nstyles: {"body":{"size":30}}\n---\n\n一\n\n二\n\n三\n\n四\n';
	const size = () =>
		page
			.locator(".fo-blocks [data-rich]")
			.last()
			.evaluate((el) => getComputedStyle(el).fontSize);
	await open(page, text);
	const first = page.locator(".fo-blocks [data-rich]").first();
	await first.click();
	await page.keyboard.press("Escape");
	await page.keyboard.press("Shift+ArrowDown");
	await page.keyboard.press("Backspace");
	// The caret is in what can be seen, so that the next one goes there too.
	await expect(page.locator(".yd-note")).toHaveCount(0);
	await expect(first).toBeFocused();
	for (let i = 0; i < 6; i++) await page.keyboard.press("Backspace");
	expect((await types(page))[0]).toBe("document");
	expect(await size()).toBe("30px");
	await run(page, (w, all) => w.a.setMarkdown(all), text);
	await first.click();
	for (let i = 0; i < 3; i++) await page.keyboard.press("ControlOrMeta+a");
	await page.keyboard.press("Backspace");
	await expect.poll(() => types(page)).toEqual(["document", "paragraph"]);
	await page.keyboard.type("新的");
	expect(await size()).toBe("30px");
	await run(page, (w) => w.a.undo());
	await run(page, (w) => w.a.undo());
	expect(await markdown(page)).toBe(text);
	await run(page, (w) => w.a.redo());
	expect((await types(page))[0]).toBe("document");
	// Another document does not get them.
	await run(page, (w) => w.a.setMarkdown("别的\n"));
	expect(await types(page)).toEqual(["paragraph"]);
});

test("pages of an empty document, and closing them with a key", async ({
	page,
}) => {
	await open(page, "");
	await page.getByRole("button", { name: "文档", exact: true }).click();
	await page.getByRole("button", { name: "分页预览" }).click();
	await page.waitForSelector(".yd-pages[data-ready]", { state: "attached" });
	expect((await pagesOf(page)).map(({ footer }) => footer)).toEqual(["1"]);
	await page.keyboard.press("Escape");
	await expect(page.locator(".yd-pages")).toHaveCount(0);
});

test("the toolbar shows what the style says of alignment and lines", async ({
	page,
}) => {
	await open(
		page,
		'---\nstyles: {"body":{"lineHeight":1.5,"align":"justify"}}\n---\n\n正文\n',
	);
	const text = page.locator(".fo-blocks [data-rich]").first();
	await text.click();
	await page.getByRole("button", { name: "行高" }).click();
	await expect(
		page.locator('.fo-menu [aria-checked="true"], .fo-menu .on').first(),
	).toContainText("1.5");
	await page.locator(".fo-menu").getByText("1.75", { exact: false }).click();
	expect(await text.evaluate((el) => getComputedStyle(el).lineHeight)).toBe(
		"28px",
	);
	expect(await markdown(page)).toContain("line-height");
});

test("taken out of a live editor, nothing of the plugin is left in its tools", async ({
	page,
}) => {
	await open(page);
	const tools = () =>
		page
			.locator(".fo-format-toolbar button")
			.evaluateAll((all) =>
				all.map(
					(el) => el.getAttribute("aria-label") ?? el.getAttribute("title"),
				),
			);
	await page.locator(".fo-blocks [data-rich]").first().click();
	expect(await tools()).toContain("样式");
	const before = await markdown(page);
	await run(page, (w) => w.a.update({ plugins: [] }));
	await expect(page.locator(".fo-choice-select")).toHaveCount(0);
	expect(await tools()).not.toContain("样式");
	expect(await page.locator("[data-yd]").count()).toBe(0);
	expect(await page.locator(".fo-blocks").textContent()).not.toContain("doc.");
	// What was written stays, and is there again with the plugin.
	expect(await markdown(page)).toBe(before);
});

test("fonts that the page brings are fetched in parts, and only when needed", async ({
	page,
}) => {
	const files: string[] = [];
	page.on("request", (request) => {
		if (request.url().endsWith(".woff2")) files.push(request.url());
	});
	await open(page, "海边的技术说明\n");
	await page.addStyleTag({ url: "/fonts/style.css" });
	await page.evaluate(() => document.fonts.ready);
	expect(files).toEqual([]);
	// As where the system has none of them.
	await page.addStyleTag({
		content: '.folio .fo-blocks .fo-rich { font-family: "Yue FangSong" }',
	});
	await expect
		.poll(() =>
			page.evaluate(() => document.fonts.check('16px "Yue FangSong"', "海边")),
		)
		.toBe(true);
	expect(files.length).toBeGreaterThan(0);
	expect(files.length).toBeLessThan(8);
	for (const file of files) expect(file).toContain("/fonts/files/fangsong-");
});

test("without the plugin the editor is as it was", async ({ page }) => {
	await open(page, "a\n", "plugins: []");
	await page.locator(".fo-blocks [data-rich]").first().click();
	await expect(page.locator(".fo-choice-select")).toHaveCount(0);
	await page.locator(".fo-size-select").click();
	await expect(page.locator(".fo-size-menu")).not.toContainText("四号");
	await expect(page.locator(".fo-size-menu")).toContainText("16px");
});

test("contents can be used in a read-only document", async ({ page }) => {
	await open(page, DOC, "readOnly: true");
	await expect(page.locator(".yd-toc button")).toHaveCount(2);
	expect(await says(page)).toBe('"图 2-1"');
	expect(await numbers(page)).toEqual(["1", "2", "图 2-1"]);
});

test.describe("on a phone", () => {
	test.use(phone);
	const bar = (page: Page) =>
		page.getByRole("toolbar", { name: "键盘工具栏" });
	const button = (page: Page, name: string) =>
		bar(page).getByRole("button", { name, exact: true });

	for (const type of ["toc", "pagebreak"]) {
		test(`a tap selects a ${type}, which can be moved and deleted`, async ({
			page,
		}) => {
			await open(page);
			await page.locator(`.fo-blk-${type}`).tap();
			await expect(page.locator(`.fo-blk-${type}.selected`)).toBeVisible();
			const before = await types(page);
			await button(page, "下移").tap();
			const moved = await types(page);
			expect(moved.indexOf(type)).toBe(before.indexOf(type) + 1);
			await button(page, "删除").tap();
			expect(await types(page)).not.toContain(type);
		});
	}

	test("the document's panel is not under the keyboard's toolbar", async ({
		page,
	}) => {
		await open(page);
		await page.locator(".fo-blocks [data-rich]").first().tap();
		await run(page, (w) => w.keyboard(300));
		await expect(bar(page)).toBeVisible();
		await page.getByRole("button", { name: "文档", exact: true }).tap();
		// The panel waits for a keyboard that is there for the text: it has to go.
		expect(
			await page.evaluate(() => document.activeElement?.closest(".fo-rich")),
		).toBeNull();
		await run(page, (w) => w.keyboard(0));
		await expect(page.locator(".yd-side")).toBeVisible();
		await expect(bar(page)).toBeHidden();
		await page.getByRole("tab", { name: "编号" }).tap();
		await page.getByRole("switch").tap();
		expect(await numbers(page)).toEqual(["图 1"]);
		expect(await says(page)).toBe('"图 1"');
	});

	test("pages are as wide as the phone, and can be left", async ({ page }) => {
		await open(page, undefined, "skin: floatGlass");
		await page.getByRole("button", { name: "文档", exact: true }).tap();
		await page.getByRole("button", { name: "分页预览" }).tap();
		await page.waitForSelector(".yd-pages[data-ready]", { state: "attached" });
		const box = await page.locator(".yd-pages .page").first().boundingBox();
		expect(box?.x).toBeCloseTo(12, 0);
		expect(box?.width).toBeCloseTo(390 - 24, 0);
		await page
			.locator(".yd-pages")
			.getByRole("button", { name: "返回" })
			.tap();
		await expect(page.locator(".yd-pages")).toHaveCount(0);
	});

	test("fonts are in the text style panel", async ({ page }) => {
		await open(page, "海边 AI\n", "skin: floatGlass");
		await page.locator(".fo-blocks [data-rich]").first().tap();
		await run(page, (w) => w.keyboard(300));
		await run(page, (w) =>
			w.a.setSelection({
				kind: "blocks",
				anchor: w.a.getBlocks()[0].id,
				focus: w.a.getBlocks()[0].id,
			}),
		);
		await page.locator(".fo-blocks [data-rich]").first().tap();
		await page.evaluate(() => {
			const el = document.querySelector(".fo-blocks [data-rich]") as Element;
			getSelection()?.selectAllChildren(el);
		});
		await button(page, "文字样式").tap();
		await page.getByRole("button", { name: "字体 仿宋" }).tap();
		await page.getByRole("button", { name: "字号 18.67" }).tap();
		expect(await markdown(page)).toBe(
			'<span style="font-family: 仿宋; font-size: 18.67px">海边 AI</span>\n',
		);
	});

	for (const [name, options] of [
		["float glass", "skin: floatGlass"],
		["its own look", ""],
	]) {
		test(`“＋” has tabs and stays where it was, ${name}`, async ({ page }) => {
			await open(page, "One\n", options);
			await page.locator(".fo-blocks [data-rich]").first().tap();
			await run(page, (w) => w.keyboard(300));
			await button(page, "插入").tap();
			const tab = (each: string) =>
				page.getByRole("tab", { name: each, exact: true });
			await expect(tab("常用")).toHaveAttribute("aria-selected", "true");
			await tab("内容").tap();
			await expect(page.locator(".fo-dock-grid button")).toHaveCount(11);
			await tab("结构").tap();
			await expect(page.locator(".fo-dock-grid button")).toHaveText([
				"交叉引用",
				"题注",
				"目录",
				"分页",
				"封面和目录",
			]);
			await page.getByRole("button", { name: "目录", exact: true }).tap();
			expect(await types(page)).toContain("toc");
			await page.reload();
			await page.locator(".fo-blocks [data-rich]").first().tap();
			await run(page, (w) => w.keyboard(300));
			await button(page, "插入").tap();
			await expect(tab("结构")).toHaveAttribute("aria-selected", "true");
			await tab("常用").tap();
			await expect(page.locator(".fo-dock-grid button").first()).toHaveText(
				"目录",
			);
		});
	}
});
