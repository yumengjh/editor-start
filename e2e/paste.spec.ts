/**
 * Pasting from web pages, AI chats, office apps and phones, on the package's
 * own build. The clipboard data copies the structure these sources write.
 */
import { existsSync, readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";

const dist = new URL("../packages/folio/dist/", import.meta.url);

test.beforeEach(async ({ page }) => {
	test.skip(
		!existsSync(new URL("folio.standalone.js", dist)),
		"run `pnpm --dir packages/folio build` first",
	);
	page.on("pageerror", (error) => {
		throw error;
	});
	await page.route("http://folio.test/**", (route) => {
		const name = new URL(route.request().url()).pathname.slice(1);
		if (name === "")
			return route.fulfill({
				contentType: "text/html",
				body: `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/style.css"></head><body style="margin:0"><div id="a" style="height:700px"></div>
<script type="module">
import { createEditor } from "/folio.standalone.js";
window.a = createEditor("#a", { locale: "zh", versions: false });
</script></body></html>`,
			});
		if (!existsSync(new URL(name, dist)))
			return route.fulfill({ status: 404, body: "" });
		return route.fulfill({
			contentType: name.endsWith(".css") ? "text/css" : "text/javascript",
			body: readFileSync(new URL(name, dist)),
		});
	});
	await page.route("https://img.test/**", (route) => route.abort());
	await page.goto("http://folio.test/");
	await expect(page.locator(".fo-blocks .fo-blk").first()).toBeVisible();
});

interface Clip {
	html?: string;
	text?: string;
	/** Add a picture, as office apps do. */
	picture?: boolean;
	/** Other formats. */
	data?: Record<string, string>;
}

const rich = ".fo-blocks [data-rich]";
// biome-ignore lint/suspicious/noExplicitAny: the page's test globals
type Win = any;
const markdown = (page: Page) =>
	page.evaluate(() => (window as Win).a.getMarkdown().trimEnd() as string);

async function dispatch(page: Page, target: string, clip: Clip) {
	await page.locator(target).first().evaluate((el, clip) => {
		const data = new DataTransfer();
		if (clip.html) data.setData("text/html", clip.html);
		if (clip.text) data.setData("text/plain", clip.text);
		for (const [type, value] of Object.entries(clip.data ?? {}))
			data.setData(type, value);
		if (clip.picture)
			data.items.add(new File(["x"], "image.png", { type: "image/png" }));
		el.dispatchEvent(
			new ClipboardEvent("paste", {
				clipboardData: data,
				bubbles: true,
				cancelable: true,
			}),
		);
	}, clip);
}

/** Start from `content`, put the caret at the end of `target`. */
async function start(page: Page, content = "", target = rich) {
	await page.evaluate((md) => (window as Win).a.setMarkdown(md), content);
	await expect.poll(() => markdown(page)).toBe(content);
	await page.locator(target).first().click();
	await page.keyboard.press("End");
}

/** Paste each clip into an empty document. */
async function check(page: Page, cases: Array<[Clip, string]>) {
	for (const [clip, expected] of cases) {
		await start(page);
		await dispatch(page, rich, clip);
		await expect
			.poll(() => markdown(page), { message: clip.html ?? clip.text })
			.toBe(expected);
	}
}

test("AI chat: the copy button's Markdown", async ({ page }) => {
	const source =
		"## 标题\n\n这是**重点**和`code`。\n\n1. 第一\n   - 子项\n2. 第二\n\n```python\n# comment\ndef f():\n    return 1\n```\n\n| a | b |\n| --- | --- |\n| 1 | 2 |";
	await check(page, [
		[{ text: source }, source],
		[{ text: "这是**重点**和`code`" }, "这是**重点**和`code`"],
		// Markdown source that a page shows as text.
		[
			{ html: "<div>## 标题<br>- 甲<br>- 乙</div>", text: "## 标题\n- 甲\n- 乙" },
			"## 标题\n\n- 甲\n- 乙",
		],
	]);
});

test("AI chat: a selected answer", async ({ page }) => {
	const code = '<code class="language-python"><span># c</span>\n<span>def</span> f():\n    return 1\n</code>';
	const python = "```python\n# c\ndef f():\n    return 1\n```";
	await check(page, [
		// ChatGPT
		[
			{
				html: `<meta charset='utf-8'><h2 style="font-weight:600">标题</h2><p>这是<strong>重点</strong>和<code>code</code>。</p><ol><li><p>第一</p><ul><li><p>子项</p></li></ul></li><li><p>第二</p><p>补充</p></li></ol><pre><div><div>python</div><div><button>Copy code</button></div><div>${code}</div></div></pre><div><table><thead><tr><th style="font-weight:600">a</th><th>b</th></tr></thead><tbody><tr><td>1</td><td><strong>2</strong></td></tr></tbody></table></div>`,
			},
			`## 标题\n\n这是**重点**和\`code\`。\n\n1. 第一\n   - 子项\n2. 第二\n   补充\n\n${python}\n\n| a | b |\n| --- | --- |\n| 1 | **2** |`,
		],
		// Its code viewer without <code>
		[
			{ html: '<pre><div>Python</div><div class="cm-content"><span>def f():</span><br><span>    return 1</span><br></div></pre>' },
			"```python\ndef f():\n    return 1\n```",
		],
		// Header above the <pre>: Claude, Gemini, DeepSeek
		[
			{ html: `<p>如下：</p><div><div><span>python</span><div role="button">复制</div><div>下载</div></div><pre>${code}</pre></div>` },
			`如下：\n\n${python}`,
		],
		[
			{ html: "<div><div>Python</div><pre><code>def f():\n    return 1</code></pre></div>" },
			"```python\ndef f():\n    return 1\n```",
		],
		// Code between two list items
		[
			{ html: "<ol><li><p>安装：</p><pre><code class=\"language-bash\">npm i\nnpm start</code></pre></li><li><p>完成</p></li></ol>" },
			"1. 安装：\n\n```bash\nnpm i\nnpm start\n```\n\n2. 完成",
		],
		[
			{ html: '<ul><li><input type="checkbox" checked> 做完</li><li><label><input type="checkbox"></label>没做</li></ul>' },
			"- [x] 做完\n- [ ] 没做",
		],
	]);
});

test("phones: text and rich text without tags for structure", async ({ page }) => {
	await check(page, [
		// Plain text of a chat app
		[
			{ text: "标题\n第一段\n• 甲\n• 乙\n第二段" },
			"标题\n\n第一段\n\n- 甲\n- 乙\n\n第二段",
		],
		[{ text: "一\u2028二\u2028三" }, "一\n\n二\n\n三"],
		// Rich text that WebKit turned into HTML
		[
			{
				html: '<p style="margin:0;font:bold 22px sans-serif">标题</p><p style="font:17px sans-serif">正文有<span style="font-weight:bold">重点</span>。</p><p style="font:17px sans-serif">• 甲</p><p style="font:17px sans-serif">• 乙</p><p style="font:15px Menlo">a = 1</p><p style="font:15px Menlo">b = 2</p>',
				text: "标题\n正文有重点。\n• 甲\n• 乙\na = 1\nb = 2",
			},
			"### 标题\n\n正文有**重点**。\n\n- 甲\n- 乙\n\n```\na = 1\nb = 2\n```",
		],
		// Line breaks that only white-space keeps
		[
			{ html: '<div style="white-space:pre-wrap"><b>一</b>\n二\n\n三</div>', text: "一\n二\n\n三" },
			"**一**\n二\n\n三",
		],
		// Lines that the HTML lost: the text has them
		[
			{ html: "<p><span>一</span><span>二</span><span>三</span></p>", text: "一\n二\n三" },
			"一\n\n二\n\n三",
		],
		// Labels in a line of text do not count as lost lines
		[
			{ html: "<p>见<strong>这里</strong><a href=\"https://a.test/\">来源</a></p>", text: "见这里\n来源\n+1" },
			"见**这里**[来源](https://a.test/)",
		],
	]);
});

test("phones: a keyboard that inserts its clipboard as typed text", async ({ page }) => {
	for (const type of ["insertText", "insertFromPaste"]) {
		await start(page, "开头");
		await page.locator(rich).first().evaluate((el, inputType) => {
			el.dispatchEvent(
				new InputEvent("beforeinput", {
					inputType,
					data: "一\n• 二\n• 三",
					bubbles: true,
					cancelable: true,
				}),
			);
		}, type);
		await expect.poll(() => markdown(page)).toBe("开头一\n\n- 二\n- 三");
	}
});

test("web pages: structure", async ({ page }) => {
	await check(page, [
		// Everything in one <b>, like Google Docs
		[
			{ html: '<b style="font-weight:normal" id="docs-internal-guid-1"><h1>大标题</h1><p>一</p><p>二</p><ul><li>甲</li><ul><li>乙</li></ul></ul></b>' },
			"# 大标题\n\n一\n\n二\n\n- 甲\n  - 乙",
		],
		[{ html: "<p>一<br>二<br><strong>三</strong></p>" }, "一\n二\n**三**"],
		[{ html: "<div>一<br><br>二</div>" }, "一\n\n二"],
		[{ html: "<blockquote><p>一</p><p>二</p></blockquote>" }, "> 一\n> 二"],
		[
			{ html: '<a href="https://a.test/"><h3>卡片</h3><p>说明</p></a><p>正文</p>' },
			"### [卡片](https://a.test/)\n\n[说明](https://a.test/)\n\n正文",
		],
		[{ html: "<dl><dt>术语</dt><dd>解释</dd></dl>" }, "**术语**\n\n解释"],
		[{ html: '<ol start="3"><li>丙</li><li>丁</li></ol>' }, "3. 丙\n4. 丁"],
		[
			{ html: '<div class="markdown-alert markdown-alert-tip"><p class="markdown-alert-title">Tip</p><p>提示</p></div>' },
			"> [!TIP]\n> 提示",
		],
		// Controls and hidden text stay behind
		[
			{ html: '<p>正<b>文</b></p><button>点赞</button><p style="display:none">x</p><span class="sr-only">y</span><script>z</script>' },
			"正**文**",
		],
		[{ html: '<p><b>a</b> <a href="javascript:alert(1)">b</a> <a href="#n">c</a></p>' }, "**a** b c"],
	]);
});

test("web pages: images", async ({ page }) => {
	await check(page, [
		[
			{ html: '<p>前<img src="https://img.test/1.png" alt="图">后</p><p><a href="https://a.test"><img src="https://img.test/2.png"></a></p>' },
			"前\n\n![图](https://img.test/1.png)\n\n后\n\n![](https://img.test/2.png)",
		],
		[
			{ html: '<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" data-src="//img.test/real.png">' },
			"![](https://img.test/real.png)",
		],
		[
			{ html: '<figure><img src="https://img.test/1.png"><figcaption>说明</figcaption></figure>' },
			"![说明](https://img.test/1.png)",
		],
		[
			{ html: '<p>好<img class="emoji" alt="👍" src="https://img.test/e.png"></p><p>文<img src="file:///C:/x.png"></p>' },
			"好👍\n\n文",
		],
	]);
});

test("web pages: tables and code with line numbers", async ({ page }) => {
	await check(page, [
		[
			{ html: '<table><tr><th colspan="2">合并</th><th>c</th></tr><tr><td rowspan="2">1</td><td>2</td><td align="right">3</td></tr><tr><td>5</td><td>6</td></tr></table>' },
			"| 合并 |   | c |\n| --- | --- | ---: |\n| 1 | 2 | 3 |\n|   | 5 | 6 |\n<!-- table: merge A1:B1 A2:A3 -->",
		],
		[
			{ html: "<table><tr><td>a</td><td>b</td></tr><tr><td><p>一</p><p>二</p></td><td><ul><li>x</li><li>y</li></ul></td></tr></table>" },
			"| a | b |\n| --- | --- |\n| 一<br>二 | • x<br>• y |",
		],
		// A table that only places things
		[{ html: "<table><tr><td><h2>标题</h2><p>正文</p></td></tr></table>" }, "## 标题\n\n正文"],
		[
			{ html: '<table><tr><td data-line-number="1"></td><td>if (a) {</td></tr><tr><td data-line-number="2"></td><td>  b();</td></tr></table>' },
			"```\nif (a) {\n  b();\n```",
		],
	]);
});

test("office apps", async ({ page }) => {
	const item = (level: number, marker: string, text: string) =>
		`<p class=MsoListParagraph style='mso-list:l0 level${level} lfo1'><span style='mso-list:Ignore'>${marker}<span>&nbsp;&nbsp;</span></span>${text}<o:p></o:p></p>`;
	await check(page, [
		// Excel adds a picture of the cells
		[
			{ html: "<table><tr><td>a</td><td>b</td></tr><tr><td>1</td><td>2</td></tr></table>", text: "a\tb\n1\t2", picture: true },
			"| a | b |\n| --- | --- |\n| 1 | 2 |",
		],
		[{ text: "a\tb\n1\t2" }, "| a | b |\n| --- | --- |\n| 1 | 2 |"],
		[
			{ html: item(1, "·", "甲") + item(2, "o", "乙") + "<p>段落</p>" + item(1, "1.", "一") + item(1, "2.", "二") },
			"- 甲\n  - 乙\n\n段落\n\n1. 一\n2. 二",
		],
	]);
	// "Copy image" is still an image.
	await start(page);
	await dispatch(page, rich, { html: '<img src="https://img.test/1.png">', picture: true });
	await expect.poll(() => markdown(page)).toContain("data:image/png");
});

test("code editors", async ({ page }) => {
	const html =
		'<div style="font-family: Menlo, monospace;white-space: pre;"><div><span># deps</span></div><div>def f():</div></div>';
	const text = "# deps\ndef f():\n    return 1";
	await check(page, [
		[{ html, text }, `\`\`\`\n${text}\n\`\`\``],
		[
			{ html, text, data: { "vscode-editor-data": '{"version":1,"mode":"python"}' } },
			`\`\`\`python\n${text}\n\`\`\``,
		],
		[
			{ html, text: "# 标题\n- 甲", data: { "vscode-editor-data": '{"mode":"markdown"}' } },
			"# 标题\n\n- 甲",
		],
	]);
});

test("pasting where there is text already", async ({ page }) => {
	// The heading stays a heading; one undo step.
	await start(page, "开头");
	await dispatch(page, rich, { html: "<h2>标题</h2><p>正文</p>" });
	await expect.poll(() => markdown(page)).toBe("开头\n\n## 标题\n\n正文");
	await page.keyboard.press("ControlOrMeta+z");
	await expect.poll(() => markdown(page)).toBe("开头");
	// One paragraph goes into the line, with its formatting.
	await start(page, "开头");
	await dispatch(page, rich, { html: "<p>和<strong>重点</strong></p>" });
	await expect.poll(() => markdown(page)).toBe("开头和**重点**");
	// Headings have one line.
	await start(page, "# 标题");
	await dispatch(page, rich, { html: "<p>一<br>二</p>" });
	await expect.poll(() => markdown(page)).toBe("# 标题一 二");
});

test("pasting into a table cell", async ({ page }) => {
	const table = "| a | b |\n| --- | --- |\n| 1 | 2 |";
	const last = '.fo-blocks [data-cell="1:1"] [data-rich]';
	// A table fills the cells from there on and adds rows and columns.
	await start(page, table, last);
	await dispatch(page, last, { text: "x\ty\nz\tw" });
	await expect
		.poll(() => markdown(page))
		.toBe("| a | b |   |\n| --- | --- | --- |\n| 1 | x | y |\n|   | z | w |");
	await start(page, table, last);
	await dispatch(page, last, { html: "<h2>标题</h2><ul><li>甲</li><li><b>乙</b></li></ul>" });
	await expect
		.poll(() => markdown(page))
		.toBe("| a | b |\n| --- | --- |\n| 1 | 2标题<br>• 甲<br>• **乙** |");
	await start(page, table, last);
	await dispatch(page, last, { picture: true });
	await expect.poll(() => markdown(page)).toContain("| 1 | 2 |\n\n![image](data:image/png");
});

test("broken data in the editor's own format is ignored", async ({ page }) => {
	await check(page, [
		[{ text: "文字", data: { "application/x-folio-blocks": '{"a":1}' } }, "文字"],
		[{ text: "文字", data: { "application/x-folio-blocks": "[null]" } }, "文字"],
	]);
});
