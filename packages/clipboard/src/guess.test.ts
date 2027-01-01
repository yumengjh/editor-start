import { describe, expect, it } from "vitest";
import {
	createBlock,
	parseMarkdown,
	serializeMarkdown,
} from "../../folio/src/core";
import { blocksToRuns } from "../../folio/src/dom/blockText";
import { looksLikeMarkdown } from "../../folio/src/dom/pasteText";
import type { PasteTools } from "./editor";
import { clipboardPlugin } from "./plugin";
import { readLines } from "./text";

const tools = {
	createBlock,
	parseMarkdown,
	isMarkdown: looksLikeMarkdown,
	toRuns: blocksToRuns,
	marksOf: () => ({}),
} as unknown as PasteTools;
const textToBlocks = (text: string) => readLines(text, tools, true).blocks;
const md = (text: string) => serializeMarkdown(textToBlocks(text)).trimEnd();
const types = (text: string) =>
	[...new Set(textToBlocks(text).map((b) => b.type))].join(" ");
const pasted = (text: string, options = {}) =>
	clipboardPlugin(options).readPasted(
		{ html: "", text, files: [], getData: () => "" },
		tools,
	);

describe("structure in text without formatting", () => {
	it("finds headings and a table whose tabs became spaces", () => {
		// The shape of a selected AI answer from the clipboard of a phone keyboard.
		expect(
			md(
				'先说结论：可以做。\n\n一、现在的情况\n\n分三项来看：\n\n检查项目 现状 缺什么\n用户测试 只有内部 120 名同事 外部用户、使用数据\n颜色规范 团队自定的 24 种颜色、8 种材质 来源说明\n画像 6 个画像由团队整理 整理依据\n结果 30→45、12%→5% 是模拟 真实数据\n边界 文档写了"基础库是开源" 讲清"新增部分"在哪\n\n二、接下来\n\n1. 找人试用\n2. 补数据',
			),
		).toBe(
			'先说结论：可以做。\n\n## 一、现在的情况\n\n分三项来看：\n\n| 检查项目 | 现状 | 缺什么 |\n| --- | --- | --- |\n| 用户测试 | 只有内部 120 名同事 | 外部用户、使用数据 |\n| 颜色规范 | 团队自定的 24 种颜色、8 种材质 | 来源说明 |\n| 画像 | 6 个画像由团队整理 | 整理依据 |\n| 结果 | 30→45、12%→5% 是模拟 | 真实数据 |\n| 边界 | 文档写了"基础库是开源" | 讲清"新增部分"在哪 |\n\n## 二、接下来\n\n1. 找人试用\n2. 补数据',
		);
	});

	it("keeps spaces inside cells", () => {
		expect(
			md(
				"维度 方案 A 方案 B\n易用性 很好 一般\n价格 100 元 200 元\n维护 简单 复杂",
			),
		).toBe(
			"| 维度 | 方案 A | 方案 B |\n| --- | --- | --- |\n| 易用性 | 很好 | 一般 |\n| 价格 | 100 元 | 200 元 |\n| 维护 | 简单 | 复杂 |",
		);
		expect(md("模型 Claude GPT\n速度 快 中等\n价格 3 5")).toBe(
			"| 模型 | Claude | GPT |\n| --- | --- | --- |\n| 速度 | 快 | 中等 |\n| 价格 | 3 | 5 |",
		);
		expect(md("功能 免费版 专业版\n导出 ✅ ✅\n协作 ❌ ✅")).toContain(
			"| 协作 | ❌ | ✅ |",
		);
		expect(
			md("功能 说明\n登录 支持手机号和邮箱\n导出 导出为 PDF 文件"),
		).toContain("| 导出 | 导出为 PDF 文件 |");
	});

	it("finds a table that is only partly selected", () => {
		const row = "颜色规范 团队自定的 24 种颜色 来源说明";
		// From the middle of the header, and to the middle of the last row.
		expect(
			md(`状 缺什么\n用户测试 只有内部 120 名同事 外部用户\n${row}\n画像 由团`),
		).toBe(
			"|   | 状 | 缺什么 |\n| --- | --- | --- |\n| 用户测试 | 只有内部 120 名同事 | 外部用户 |\n| 颜色规范 | 团队自定的 24 种颜色 | 来源说明 |\n| 画像 | 由团 |   |",
		);
		// Without the header, two rows, with text around.
		expect(md(`画像 6 个画像由团队整理 整理依据\n${row}\n\n后面`)).toBe(
			"| 画像 | 6 个画像由团队整理 | 整理依据 |\n| --- | --- | --- |\n| 颜色规范 | 团队自定的 24 种颜色 | 来源说明 |\n\n后面",
		);
		expect(md(`前面\n\n检查项目 现状 缺什么\n${row}`)).toContain(
			"| 检查项目 | 现状 | 缺什么 |",
		);
	});

	it("leaves lines that only have spaces", () => {
		for (const text of [
			"静夜思 李白\n床前明月光 疑是地上霜\n举头望明月 低头思故乡",
			"张三 男\n李四 女\n王五 男",
			"姓名：张三 年龄：20\n电话：123 城市：北京\n备注：无 其他：无",
			"今天用 Vue 写了 3 个组件\n明天用 React 写 5 个\n后天休息 一天",
			"功能 说明\n登录 手机号",
			"one two three\nfour five six\nseven eight nine",
		])
			expect(types(text)).toBe("paragraph");
	});

	it("takes numbered lines for headings only when they stand alone", () => {
		expect(md("第一步：安装\n\n先下载。\n\n第二步：运行\n\n再启动。")).toBe(
			"## 第一步：安装\n\n先下载。\n\n## 第二步：运行\n\n再启动。",
		);
		for (const text of [
			"一、甲\n二、乙\n三、丙",
			"一、甲\n\n二、乙\n\n三、丙",
			"一、先下载，再安装。\n\n然后运行",
			"一、甲",
		])
			expect(types(text)).toBe("paragraph");
	});

	it("finds code by its header or by its lines", () => {
		expect(
			md(
				"这样写：\n\npython\n复制代码\n# 读取\nimport os\n\ndef f(x):\n    return x + 1\n\n这样就可以了。",
			),
		).toBe(
			"这样写：\n\n```python\n# 读取\nimport os\n\ndef f(x):\n    return x + 1\n```\n\n这样就可以了。",
		);
		expect(
			md(
				'例如\n\nconst a = 1; // 数量\nfunction go() {\n  log("你好");\n}\n\n说明：a 是数量',
			),
		).toBe(
			'例如\n\n```\nconst a = 1; // 数量\nfunction go() {\n  log("你好");\n}\n```\n\n说明：a 是数量',
		);
		expect(
			md("html\n<div>\n  <h1>标题</h1>\n</div>\n\nbash\npip install x\n\n完成"),
		).toBe(
			"```html\n<div>\n  <h1>标题</h1>\n</div>\n```\n\n```bash\npip install x\n```\n\n完成",
		);
	});

	it("does not take prose for code", () => {
		for (const text of [
			"Hello team,\n\nWe need to import the data from the old system.\nReturn it to me by Friday.\nFor now, use the draft.\n\nThanks",
			"Go\nis a language\nused by many",
			"用 a = 1 赋值\n用 f(a) 调用\n用 return 返回",
		])
			expect(types(text)).toBe("paragraph");
	});

	it("keeps the plain blocks next to a guess, and only then", () => {
		const text = "一、甲\n\n正文";
		expect(pasted(text)).toMatchObject({
			blocks: [{ type: "heading" }, { type: "paragraph" }],
			plain: [{ type: "paragraph" }, { type: "paragraph" }],
		});
		expect(pasted("## 甲\n\n正文")).not.toHaveProperty("plain");
		expect(pasted("甲\n正文")).not.toHaveProperty("plain");
		// A table with tabs is there, and not guessed.
		expect(pasted("甲\t乙\n1\t2")).not.toHaveProperty("plain");
		expect(pasted(text, { guess: false })).toMatchObject({
			blocks: [{ type: "paragraph" }, { type: "paragraph" }],
		});
	});

	it("leaves the lines of a formula", () => {
		for (const text of [
			"推导\n\n$$\na = b + c\nd = e\nf = g\n$$\n\n完",
			"\\begin{aligned}\na = b\nc = d\ne = f\n\\end{aligned}",
		])
			expect(types(text)).not.toContain("code");
	});

	it("reads long text quickly", () => {
		const long = [
			`Word ${"some words ".repeat(20000)}中文`,
			`中文 ${"many words ".repeat(20000)}`,
			"c\n".repeat(20000),
			"甲 乙 丙\n".repeat(20000),
			"a\tb\tc\nd\n".repeat(10000),
			"| a | b |\n".repeat(20000),
			"Import the data\n".repeat(20000),
		];
		for (const text of long) {
			const start = performance.now();
			textToBlocks(`${text}\n${text}`);
			expect(performance.now() - start, text.slice(0, 20)).toBeLessThan(2000);
		}
	}, 30_000);
});
