import { readFileSync } from "node:fs";
import { devices, expect, type Page, test } from "@playwright/test";

/*
 * Formulas (packages/math): in a text and as a block, written with the keys and
 * with a finger, and drawn the same wherever they are shown.
 */

const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];
const dists: Record<string, URL> = {
	math: new URL("../packages/math/dist/", import.meta.url),
	mermaid: new URL("../packages/mermaid/dist/", import.meta.url),
	clipboard: new URL("../packages/clipboard/dist/", import.meta.url),
	glass: new URL("../packages/float-glass/dist/", import.meta.url),
	"": new URL("../packages/folio/dist/", import.meta.url),
};
const glass = process.env.E2E_SKIN === "float-glass";
const kinds: Record<string, string> = {
	css: "text/css",
	js: "text/javascript",
	woff2: "font/woff2",
};

async function open(
	page: Page,
	note = "",
	options = "{}",
	/** Of the plugins for diagrams and for the clipboard. */
	more = false,
) {
	await page.route("http://folio.test/**", (route) => {
		const [, dir, file] =
			new URL(route.request().url()).pathname.match(
				/^\/(?:(math|glass|mermaid|clipboard)\/)?(.*)$/,
			) ?? [];
		if (file)
			return route.fulfill({
				contentType: kinds[file.split(".").pop() ?? ""],
				body: readFileSync(new URL(file, dists[dir ?? ""])),
			});
		return route.fulfill({
			contentType: "text/html",
			body: `<!doctype html><html lang="zh"${glass ? ' data-skin="float-glass"' : ""}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/glass/style.css"><link rel="stylesheet" href="/math/style.css"><style>body{margin:0}</style></head><body><div id="a" style="height:100vh"></div><script type="module">
import { createEditor } from "/folio.standalone.js";
${glass ? 'import { floatGlass } from "/glass/index.js";' : ""}
import { mathHtml, mathPlugin } from "/math/index.js";
${more ? 'import { mermaidPlugin } from "/mermaid/index.js"; import { clipboardPlugin } from "/clipboard/index.js";' : ""}
window.mathHtml = mathHtml;
window.a = createEditor("#a", { locale: "zh", versions: false, ${glass ? "skin: floatGlass," : ""} plugins: [mathPlugin()${more ? ", mermaidPlugin(), clipboardPlugin()" : ""}], defaultValue: ${JSON.stringify(note)}, ...(${options}) });
</script></body></html>`,
		});
	});
	await page.goto("http://folio.test/");
	await page.locator(".fo-blocks").waitFor();
}

// biome-ignore lint/suspicious/noExplicitAny: the page's globals
const run = <T>(page: Page, fn: (w: any) => T) =>
	page.evaluate(`(${fn.toString()})(window)`) as Promise<T>;
const markdown = (page: Page) =>
	run(page, (w) => w.a.getMarkdown().trim() as string);
const text = (page: Page, nth = 0) =>
	page.locator(".fo-blk [contenteditable=true]").nth(nth);
const source = (page: Page) => page.locator(".fo-math-source").last();
const pieces = (page: Page) => page.locator("fo-piece");
const drawn = (page: Page, nth = 0) =>
	pieces(page)
		.nth(nth)
		.evaluate(
			(el) => el.shadowRoot?.querySelector(".fo-math")?.outerHTML ?? "",
		);
/** Through the shadow root, where Playwright's own click finds no way. */
const press = async (page: Page, nth = 0) =>
	page.mouse.click(...(await middle(page, "fo-piece", nth)));
const middle = async (page: Page, selector: string, nth = 0) => {
	const box = await page.locator(selector).nth(nth).boundingBox();
	if (!box) throw new Error(`${selector} is not there`);
	return [box.x + box.width / 2, box.y + box.height / 2] as const;
};
const tap = async (page: Page, selector: string, nth = 0) =>
	page.touchscreen.tap(...(await middle(page, selector, nth)));

test.describe("in a text", () => {
	test("typed as Markdown, and the caret goes on behind it", async ({
		page,
	}) => {
		await open(page);
		await text(page).click();
		await page.keyboard.type("设 $x^2$ 和 $y$，价格 $5 到 $10");
		await expect(pieces(page)).toHaveCount(2);
		expect(await markdown(page)).toBe("设 $x^2$ 和 $y$，价格 $5 到 $10");
		expect(await drawn(page)).toContain("katex-html");
	});

	test("undo gives the typed signs back, once", async ({ page }) => {
		await open(page);
		await text(page).click();
		await page.keyboard.type("a $x$");
		await expect(pieces(page)).toHaveCount(1);
		await page.keyboard.press("ControlOrMeta+z");
		await expect(pieces(page)).toHaveCount(0);
		await expect(text(page)).toHaveText("a $x$");
	});

	test("is one letter for the arrows, and for deleting", async ({ page }) => {
		await open(page, "甲$x^2$乙");
		await text(page).click();
		await page.keyboard.press("Home");
		for (const _ of "甲|") await page.keyboard.press("ArrowRight");
		await page.keyboard.type("，");
		expect(await markdown(page)).toBe("甲$x^2$，乙");
		await page.keyboard.press("Backspace");
		await page.keyboard.press("ArrowLeft");
		await page.keyboard.type("丙");
		expect(await markdown(page)).toBe("甲丙$x^2$乙");
		await page.keyboard.press("Delete");
		expect(await markdown(page)).toBe("甲丙乙");
		await page.keyboard.press("ControlOrMeta+z");
		expect(await markdown(page)).toBe("甲丙$x^2$乙");
		await page.keyboard.press("End");
		await page.keyboard.press("ArrowLeft");
		await page.keyboard.press("Backspace");
		expect(await markdown(page)).toBe("甲丙乙");
	});

	test("alone in a paragraph, one can write on both sides", async ({
		page,
	}) => {
		await open(page, "$x$");
		await text(page).click({ position: { x: 300, y: 8 } });
		await page.keyboard.type("后");
		await page.keyboard.press("Home");
		await page.keyboard.type("前");
		expect(await markdown(page)).toBe("前$x$后");
	});

	test("a click opens it; what is written shows there at once", async ({
		page,
	}) => {
		await open(page, "设 $x$ 为");
		await press(page);
		await expect(source(page)).toBeFocused();
		await expect(source(page)).toHaveValue("x");
		await page.keyboard.type("+\\frac");
		// Half a command: the last that made sense stays.
		expect(await drawn(page)).toBe(
			await run(page, (w) => w.mathHtml("x+")),
		);
		await expect(page.locator(".fo-math-error")).toHaveText(
			"\\frac 后面少了内容",
		);
		await page.keyboard.type("{1}{2}");
		await expect(page.locator(".fo-math-error")).toBeHidden();
		expect(await markdown(page)).toBe("设 $x$ 为");
		await page.keyboard.press("Enter");
		await expect(source(page)).toBeHidden();
		expect(await markdown(page)).toBe("设 $x+\\frac{1}{2}$ 为");
		await page.keyboard.type("！");
		expect(await markdown(page)).toBe("设 $x+\\frac{1}{2}$！ 为");
		await page.keyboard.press("ControlOrMeta+z");
		await page.keyboard.press("ControlOrMeta+z");
		expect(await markdown(page)).toBe("设 $x$ 为");
	});

	test("Enter at its edge opens nothing, and a click elsewhere keeps it", async ({
		page,
	}) => {
		await open(page, "设 $x$ 为\n\n下一段");
		await press(page);
		await page.keyboard.type("+1");
		await text(page, 1).click();
		await expect(source(page)).toBeHidden();
		expect(await markdown(page)).toBe("设 $x+1$ 为\n\n下一段");
		await page.keyboard.type("…");
		expect(await markdown(page)).toContain("下一段…");
	});

	test("emptied, it goes away", async ({ page }) => {
		await open(page, "设 $x$ 为");
		await press(page);
		await page.keyboard.press("ControlOrMeta+a");
		await page.keyboard.press("Backspace");
		await page.keyboard.press("Enter");
		await expect(pieces(page)).toHaveCount(0);
		expect(await markdown(page)).toBe("设  为");
	});

	test("the shortcut makes one of what is selected, or a new one", async ({
		page,
	}) => {
		await open(page, "甲b");
		await text(page).click();
		await page.keyboard.press("End");
		await page.keyboard.press("Shift+ArrowLeft");
		await page.keyboard.press("ControlOrMeta+Shift+e");
		await expect(source(page)).toHaveValue("b");
		await page.keyboard.type("^2");
		await page.keyboard.press("Enter");
		expect(await markdown(page)).toBe("甲$b^2$");
		await page.keyboard.type(" 和 ");
		await page.keyboard.press("ControlOrMeta+Shift+e");
		await expect(source(page)).toHaveValue("");
		await page.keyboard.press("Escape");
		await expect(pieces(page)).toHaveCount(1);
		expect(await markdown(page)).toBe("甲$b^2$ 和");
	});

	test("the signs go where the caret is, around what is selected", async ({
		page,
	}) => {
		await open(page, "设 $x$ 为");
		await press(page);
		await page.keyboard.press("ControlOrMeta+a");
		await page.locator('.fo-math-sign[title="\\\\frac{}{}"]').click();
		await expect(source(page)).toBeFocused();
		await page.keyboard.type("2");
		await expect(source(page)).toHaveValue("\\frac{x}{2}");
		await page.keyboard.press("ControlOrMeta+a");
		await page.keyboard.press("Backspace");
		await page.locator('.fo-math-sign[title="\\\\frac{}{}"]').click();
		await page.keyboard.type("1");
		await page.keyboard.press("Tab");
		await page.keyboard.type("3");
		await expect(source(page)).toHaveValue("\\frac{1}{3}");
	});

	test("in a heading, a list and a cell of a table", async ({ page }) => {
		await open(
			page,
			"# 标题 $a$\n\n- 项 $b$\n\n| 列 $c$ | $\\|d\\|$ |\n| --- | --- |\n| 1 | 2 |",
		);
		await expect(pieces(page)).toHaveCount(4);
		await press(page, 3);
		await expect(source(page)).toHaveValue("|d|");
		await page.keyboard.type("^2");
		await page.keyboard.press("Enter");
		expect(await markdown(page)).toContain("$\\|d\\|^2$");
		await page.keyboard.type("元");
		expect(await markdown(page)).toContain("$\\|d\\|^2$元");
	});

	test("copied with the text around it, and as its source", async ({
		page,
		context,
	}) => {
		await context.grantPermissions(["clipboard-read", "clipboard-write"]);
		await open(page, "设 $x^2$ 为\n\n");
		await text(page).click();
		await page.keyboard.press("Home");
		await page.keyboard.press("Shift+End");
		await page.keyboard.press("ControlOrMeta+c");
		await page.keyboard.press("End");
		await page.keyboard.press("Enter");
		await page.keyboard.press("ControlOrMeta+v");
		await expect(pieces(page)).toHaveCount(2);
		expect(await markdown(page)).toBe("设 $x^2$ 为\n\n设 $x^2$ 为");
	});

	test("Chinese is composed right beside it", async ({ page }) => {
		await open(page, "甲$x$乙");
		await text(page).click();
		await page.keyboard.press("Home");
		await page.keyboard.press("ArrowRight");
		await page.keyboard.press("ArrowRight");
		const cdp = await page.context().newCDPSession(page);
		for (const word of ["n", "ni", "ni h"])
			await cdp.send("Input.imeSetComposition", {
				text: word,
				selectionStart: word.length,
				selectionEnd: word.length,
			});
		await cdp.send("Input.insertText", { text: "你好" });
		await expect.poll(() => markdown(page)).toBe("甲$x$你好乙");
		await expect(pieces(page)).toHaveCount(1);
		await page.keyboard.press("ControlOrMeta+z");
		expect(await markdown(page)).toBe("甲$x$乙");
	});

	test("read-only, it is only looked at", async ({ page }) => {
		await open(page, "设 $x$ 为", "{ readOnly: true }");
		await press(page);
		await expect(source(page)).toHaveCount(0);
	});
});

test.describe("on its own line", () => {
	const FORMULA = "$$\nx\n$$";

	test("two signs, and one writes at once", async ({ page }) => {
		await open(page);
		await text(page).click();
		await page.keyboard.type("$$");
		await expect(source(page)).toBeFocused();
		await page.keyboard.type("\\sum x$$");
		await expect(source(page)).toBeHidden();
		expect(await markdown(page)).toBe("$$\n\\sum x\n$$");
		// It is selected, and Enter goes on below.
		await page.keyboard.press("Enter");
		await page.keyboard.type("下面");
		expect(await markdown(page)).toBe("$$\n\\sum x\n$$\n\n下面");
	});

	test("from the menu, both of them", async ({ page }) => {
		await open(page);
		await text(page).click();
		await page.keyboard.type("/gongshi");
		await page.getByRole("option", { name: /^公式/ }).first().click();
		await expect(source(page)).toBeFocused();
		await page.keyboard.type("a");
		await page.keyboard.press("Shift+Enter");
		await page.keyboard.type("b");
		await page.keyboard.press("Enter");
		expect(await markdown(page)).toBe("$$\na\nb\n$$");
		await page.keyboard.press("Enter");
		await page.keyboard.type("/hangnei");
		await page.keyboard.press("Enter");
		await expect(source(page)).toBeFocused();
		await page.keyboard.type("c");
		await page.keyboard.press("Enter");
		expect(await markdown(page)).toBe("$$\na\nb\n$$\n\n$c$");
	});

	test("the first click selects it, the next opens it", async ({ page }) => {
		await open(page, `上\n\n${FORMULA}\n\n下`);
		await page.locator(".fo-math-view").click();
		await expect(page.locator(".fo-blk-math.selected")).toHaveCount(1);
		await expect(source(page)).toHaveCount(0);
		await page.locator(".fo-math-view").click();
		await expect(source(page)).toBeFocused();
		await page.keyboard.type("^2");
		await expect(page.locator(".fo-math-view .katex")).toContainText("x^2");
		await page.keyboard.press("Escape");
		expect(await markdown(page)).toBe("上\n\n$$\nx^2\n$$\n\n下");
		await expect(page.locator(".fo-blk-math.selected")).toHaveCount(1);
		// One step for all of it.
		await page.keyboard.press("ControlOrMeta+z");
		expect(await markdown(page)).toBe(`上\n\n${FORMULA}\n\n下`);
	});

	test("its toolbar: write, copy, into a text and back", async ({
		page,
		context,
	}) => {
		await context.grantPermissions(["clipboard-read", "clipboard-write"]);
		await open(page, `上\n\n${FORMULA}\n\n下`);
		await page.locator(".fo-math-view").click();
		await page.getByRole("button", { name: "复制 LaTeX" }).click();
		await expect(page.getByRole("button", { name: "已复制" })).toBeVisible();
		await expect(
			page.getByRole("button", { name: "复制 LaTeX" }),
		).toBeVisible();
		await text(page, 1).click();
		await page.keyboard.press("End");
		await page.keyboard.press("ControlOrMeta+v");
		await expect.poll(() => markdown(page)).toContain("下x");
		await page.keyboard.press("ControlOrMeta+z");
		await page.locator(".fo-math-view").click();
		await page.getByRole("button", { name: "放进文字里" }).click();
		await expect
			.poll(() => markdown(page))
			.toBe("上\n\n$x$\n\n下");
		await press(page);
		await page.getByRole("button", { name: "单独一行" }).click();
		expect(await markdown(page)).toBe(`上\n\n${FORMULA}\n\n下`);
		await page.getByRole("button", { name: "编辑", exact: true }).last().click();
		await expect(source(page)).toBeFocused();
	});

	test("what is wrong is said in the toolbar, and found", async ({ page }) => {
		await open(page, "$$\na + \\foo b\n$$");
		await expect(page.locator(".fo-math-wrong")).toHaveText("a + \\foo b");
		await page.locator(".fo-math-view").click();
		await page.getByRole("button", { name: "不认识 \\foo" }).click();
		await page.locator(".fo-math-error").click();
		expect(
			await source(page).evaluate(
				(el: HTMLTextAreaElement) => el.selectionStart,
			),
		).toBe(4);
	});

	for (const more of [false, true])
	test(`pasted from elsewhere${more ? ", with the plugin for the clipboard" : ""}`, async ({ page }) => {
		await open(page, "", "{}", more);
		await text(page).click();
		await page.evaluate(() => {
			const data = new DataTransfer();
			data.setData("text/plain", "由 \\(x\\) 得\n\n\\[\ny = 2\n\\]\n\n完");
			document.activeElement?.dispatchEvent(
				new ClipboardEvent("paste", {
					clipboardData: data,
					bubbles: true,
					cancelable: true,
				}),
			);
		});
		await expect
			.poll(() => markdown(page))
			.toBe("由 $x$ 得\n\n$$\ny = 2\n$$\n\n完");
	});
});

for (const more of [false, true])
	test(`pasted from a page${more ? ", with the plugin for the clipboard" : ""}`, async ({
		page,
	}) => {
		await open(page, "", "{}", more);
		await text(page).click();
		await page.evaluate((all) => {
			const { mathHtml } = window as unknown as {
				mathHtml(tex: string, options?: object): string;
			};
			const data = new DataTransfer();
			data.setData(
				"text/html",
				`<p>由 <b>此</b> ${mathHtml("x^2")} 得</p>${mathHtml("y = 2", { display: true })}<p>完</p>${
					all
						? '<div data-type="NodeCodeBlock" data-subtype="mermaid" data-content="pie&#10;  &quot;甲&quot; : 1"><div>甲</div></div>'
						: '<pre><code class="language-mermaid">pie\n  "甲" : 1</code></pre>'
				}`,
			);
			data.setData("text/plain", "由 此 x2x^2 得");
			document.activeElement?.dispatchEvent(
				new ClipboardEvent("paste", {
					clipboardData: data,
					bubbles: true,
					cancelable: true,
				}),
			);
		}, more);
		await expect
			.poll(() => markdown(page))
			.toBe(
				`由 **此** $x^2$ 得\n\n$$\ny = 2\n$$\n\n完\n\n\`\`\`mermaid\npie\n  "甲" : 1\n\`\`\``,
			);
	});

test("looks the same in the editor, the preview and a page", async ({
	page,
}) => {
	const note = "设 $\\frac{a}{b}$ 为\n\n$$\n\\sum_{i=1}^n i\n$$";
	await open(page, note);
	const inline = await run(page, (w) => w.mathHtml("\\frac{a}{b}"));
	const block = await run(page, (w) =>
		w.mathHtml("\\sum_{i=1}^n i", { display: true }),
	);
	expect(await drawn(page)).toBe(inline);
	const size = (selector: string) =>
		page.locator(selector).first().evaluate((el) => {
			const { width, height } = el.getBoundingClientRect();
			return [Math.round(width * 10), Math.round(height * 10)];
		});
	expect(
		await page.locator(".fo-math-view").evaluate((el) => el.innerHTML),
	).toBe(await page.evaluate((html) => {
		const el = document.createElement("div");
		el.innerHTML = html;
		return el.innerHTML;
	}, block));
	const piece = await size("fo-piece .katex");
	const display = await size(".fo-math-view .katex");
	await run(page, (w) => w.a.setMode("preview"));
	const preview = page.locator(".fo-preview, .fo-doc").first();
	await expect(preview.locator(".fo-math").first()).toBeVisible();
	expect(
		await preview.evaluate((el) =>
			[...el.querySelectorAll(".fo-math, .fo-math-block")].map((each) => each.outerHTML),
		),
	).toEqual(
		await page.evaluate(
			(all) => {
				const el = document.createElement("div");
				el.innerHTML = all.join("");
				return [...el.children].map((each) => each.outerHTML);
			},
			[inline, block],
		),
	);
	const seen = (selector: string) =>
		preview.locator(selector).first().evaluate((el) => {
			const { width, height } = el.getBoundingClientRect();
			return [Math.round(width * 10), Math.round(height * 10)];
		});
	expect(await seen("p .katex")).toEqual(piece);
	expect(await seen(".fo-math-block .katex")).toEqual(display);
});

/** Whatever is drawn with an SVG or a line, and what has a line break in it. */
const EVERY = [
	"\\sqrt{x}",
	"\\sqrt[3]{\\frac{a}{b}}",
	"\\sqrt{\\frac{\\frac{a}{b}}{\\frac{c}{d}}}",
	"\\widehat{abc}\\ \\widetilde{abc}\\ \\overline{ab}\\ \\underline{ab}",
	"\\overrightarrow{AB}\\ \\overleftrightarrow{AB}\\ \\vec{a}",
	"\\overbrace{a+b}^{n}\\ \\underbrace{a+b}_{n}",
	"\\xrightarrow[u]{abc}\\ \\xleftrightarrow{abc}",
	"\\cancel{x}\\ \\bcancel{x}\\ \\xcancel{x}\\ \\sout{x}",
	"\\boxed{x}\\ \\fbox{y}\\ \\colorbox{yellow}{z}\\ \\textcolor{red}{r}",
	"\\left(\\begin{matrix}a\\\\b\\\\c\\\\d\\end{matrix}\\right)",
	"\\left\\{\\begin{array}{|c|c|}\\hline a&b\\\\\\hdashline c&d\\\\\\hline\\end{array}\\right\\|",
	"\\int_0^\\infty\\!\\!\\sum_{i=1}^n\\prod\\ \\binom{n}{k}\\ \\phase{30}",
	"\\rule{1em}{2pt}\\ \\text{中文 }\\mathbb{R}\\mathcal{L}\\mathfrak{g}",
];

test("every kind of sign is drawn alike in the editor and the preview", async ({
	page,
}) => {
	await page.setViewportSize({ width: 1000, height: 4000 });
	await open(
		page,
		EVERY.map((tex) => `字 $${tex}$ 字\n\n$$\n${tex}\n$$`).join("\n\n"),
	);
	/** Every part of every formula: where it is, and how much of it is drawn. */
	const parts = () =>
		page.evaluate(() => {
			const found: Element[] = [];
			const walk = (root: ParentNode) => {
				for (const el of root.querySelectorAll("*")) {
					if (el.shadowRoot) walk(el.shadowRoot);
					if (el.matches(".fo-math, .fo-math-block > .katex-display"))
						found.push(el);
				}
			};
			walk(document.querySelector(".fo-preview") ?? document);
			return found.map((el) => {
				const from = el.getBoundingClientRect();
				return [...el.querySelectorAll(".katex-html *")].map((part) => {
					const box = part.getBoundingClientRect();
					return [
						part.getAttribute("class") ?? part.localName,
						...[box.x - from.x, box.y - from.y, box.width, box.height].map(
							(n) => Math.round(n),
						),
					].join(" ");
				});
			});
		});
	await expect(pieces(page)).toHaveCount(EVERY.length);
	await page.evaluate(() => document.fonts.ready);
	const editor = await parts();
	expect(editor).toHaveLength(EVERY.length * 2);
	await run(page, (w) => w.a.setMode("preview"));
	await expect(page.locator(".fo-preview .fo-math")).toHaveCount(EVERY.length);
	expect(await parts()).toEqual(editor);
});

test("its icons stand under those of the editor in the menu", async ({
	page,
}) => {
	await open(page, "字");
	await text(page).click();
	await page.keyboard.press("End");
	await page.keyboard.press("Enter");
	await page.keyboard.type("/");
	const icons = page.locator(".fo-slash-menu .fo-menu-icon svg");
	await expect(icons.first()).toBeVisible();
	const seen = await icons.evaluateAll((all) =>
		all.map((svg) => {
			const box = svg.getBoundingClientRect();
			const row = svg.closest("[role=option]")?.getBoundingClientRect();
			return [box.x - (row?.x ?? 0), box.width, box.height]
				.map(Math.round)
				.join();
		}),
	);
	expect(seen.length).toBeGreaterThan(10);
	expect([...new Set(seen)]).toEqual([seen[0]]);
});

test.describe("with a finger", () => {
	test.use(phone);
	const NOTE = "上 $x$ 面\n\n$$\ny\n$$\n\n下面";

	test("a tap on a formula in a text opens it above the keyboard", async ({
		page,
	}) => {
		await open(page, NOTE);
		await tap(page, "fo-piece");
		await expect(source(page)).toBeFocused();
		const panel = page.locator('.fo-following[data-ready=""]');
		await expect(panel).toBeVisible();
		const box = await panel.boundingBox();
		expect(box?.width).toBe(390 - 16);
		expect(
			await source(page).evaluate((el) =>
				Number.parseFloat(getComputedStyle(el).fontSize),
			),
		).toBeGreaterThanOrEqual(16);
		await tap(page, ".fo-math-sign", 2);
		await expect(source(page)).toBeFocused();
		await page.keyboard.type("2");
		await tap(page, ".fo-math-done");
		expect(await markdown(page)).toContain("上 $x^{2}$ 面");
	});

	test("a block is selected first, then opened, moved and deleted", async ({
		page,
	}) => {
		await open(page, NOTE);
		await tap(page, ".fo-math-view");
		await expect(page.locator(".fo-blk-math.selected")).toHaveCount(1);
		await expect(source(page)).toHaveCount(0);
		await tap(page, ".fo-math-view");
		await expect(source(page)).toBeFocused();
		await page.keyboard.type("+1");
		await tap(page, ".fo-math-done");
		expect(await markdown(page)).toBe("上 $x$ 面\n\n$$\ny+1\n$$\n\n下面");
		await page.getByRole("button", { name: "上移" }).last().tap();
		expect(await markdown(page)).toBe("$$\ny+1\n$$\n\n上 $x$ 面\n\n下面");
		await page.getByRole("button", { name: "删除" }).last().tap();
		expect(await markdown(page)).toBe("上 $x$ 面\n\n下面");
	});

	test("an empty one can be selected and deleted", async ({ page }) => {
		await open(page, "上\n\n$$\n$$\n\n下");
		await expect(page.locator(".fo-math-empty")).toBeVisible();
		await tap(page, ".fo-math-view");
		await page.getByRole("button", { name: "删除" }).last().tap();
		expect(await markdown(page)).toBe("上\n\n下");
	});

	test("read-only, nothing opens", async ({ page }) => {
		await open(page, NOTE, "{ readOnly: true }");
		await tap(page, "fo-piece");
		await tap(page, ".fo-math-view");
		await tap(page, ".fo-math-view");
		await expect(source(page)).toHaveCount(0);
	});
});
