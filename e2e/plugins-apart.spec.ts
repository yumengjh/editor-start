/**
 * Plugins do not need each other: a document with the blocks of all of them is
 * opened with each alone, with each missing, and with all in either order. What
 * nobody draws stays in the document as it is, and can be selected and deleted.
 */
import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";

const dist = (name: string) =>
	new URL(`../packages/${name}/dist/`, import.meta.url);
const plugins = {
	math: "mathPlugin()",
	mermaid: "mermaidPlugin()",
	clipboard: "clipboardPlugin()",
	todo: "todoPlugin()",
	timetable: "timetablePlugin()",
	images: "imageHosting({ providers: [] })",
	paper: "paperPlugin()",
	place: "placePlugin()",
	outline: "outlinePlugin()",
	board: "pageInk()",
};
type Name = keyof typeof plugins;
const all = Object.keys(plugins) as Name[];

const said = (words: string, marks?: object) => ({ text: words, marks });
const blocks = [
	{
		id: "words",
		type: "paragraph",
		props: {},
		content: [said("设 "), said("x^2", { "x-math": true }), said(" 完")],
	},
	{ id: "math", type: "math", props: { tex: "y = 2" } },
	{ id: "mermaid", type: "mermaid", props: { code: 'pie\n  "甲" : 1' } },
	{
		id: "todo",
		type: "todo",
		props: { checked: false, due: "2026-12-30" },
		content: [said("浇花")],
	},
	{ id: "timetable", type: "timetable", props: { courses: [] } },
	{ id: "last", type: "paragraph", props: {}, content: [said("最后")] },
	{ id: "paper", type: "paper", props: { pattern: "dots" } },
];

async function open(page: Page, names: Name[]) {
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	page.on("console", (message) => {
		if (message.type() === "error") errors.push(message.text());
	});
	await page.route("http://folio.test/**", (route) => {
		const [, dir, file] =
			new URL(route.request().url()).pathname.match(/^\/([a-z-]+)\/(.+)$/) ??
			[];
		if (file)
			return route.fulfill({
				contentType: file.endsWith(".css") ? "text/css" : "text/javascript",
				body: readFileSync(new URL(file, dist(dir))),
			});
		const calls = names.map((name) => plugins[name]);
		return route.fulfill({
			contentType: "text/html",
			body: `<!doctype html><html lang="zh"><head><meta charset="utf-8"><link rel="icon" href="data:,"><link rel="stylesheet" href="/folio/style.css"></head><body><div id="a" style="height:100vh"></div><script type="module">
import { createEditor, parseMarkdown } from "/folio/folio.standalone.js";
${names.map((name, i) => `import { ${calls[i].split("(")[0]} } from "/${name}/${name === "board" ? "page" : "index"}.js";`).join("\n")}
window.parseMarkdown = parseMarkdown;
window.a = createEditor("#a", { locale: "zh", plugins: [${calls}], defaultBlocks: ${JSON.stringify(blocks)} });
</script></body></html>`,
		});
	});
	await page.goto("http://folio.test/");
	await page.locator(".fo-blocks").waitFor();
	return errors;
}

const sets: [string, Name[]][] = [
	["none", []],
	...all.map((name): [string, Name[]] => [`${name} alone`, [name]]),
	...all.map((name): [string, Name[]] => [
		`all but ${name}`,
		all.filter((each) => each !== name),
	]),
	["all", all],
	["all, the other way round", [...all].reverse()],
];

for (const [title, names] of sets)
	test(`plugins: ${title}`, async ({ page }) => {
		const errors = await open(page, names);
		const at = (id: string) => page.locator(`[data-block-id="${id}"]`);
		const drawn = (selector: string, is: boolean) =>
			expect(page.locator(selector)).toHaveCount(is ? 1 : 0);
		await drawn(".fo-math-view .katex-display", names.includes("math"));
		await drawn(".fo-mermaid-view svg", names.includes("mermaid"));
		await drawn(".fo-scroller.yp-dots", names.includes("paper"));

		// Written, read, shown and compared: nothing of the others is lost.
		const kept = await page.evaluate(() => {
			// biome-ignore lint/suspicious/noExplicitAny: the page's globals
			const { a, parseMarkdown } = window as any;
			const now = a.getBlocks();
			const again = parseMarkdown(a.getMarkdown());
			// biome-ignore lint/suspicious/noExplicitAny: blocks
			const bare = (all: any[]) => all.map(({ type, props }) => [type, props]);
			return [bare(now), bare(again), a.getHTML().length > 0];
		});
		const own = (type: string) => names.includes(type as Name);
		expect((kept[0] as unknown[][]).map(([type]) => type)).toEqual(
			blocks.map(({ type }) => type),
		);
		for (const [i, { type, props }] of blocks.entries())
			if (type === "paper" || (["math", "mermaid"].includes(type) && own(type)))
				expect((kept[1] as unknown[][])[i]).toEqual([type, props]);
		expect(kept[1]).toHaveLength(blocks.length);
		expect(kept[2]).toBe(true);

		for (const mode of ["preview", "source", "wysiwyg"]) {
			await page.evaluate(
				// biome-ignore lint/suspicious/noExplicitAny: the page's globals
				(mode) => (window as any).a.setMode(mode),
				mode,
			);
			await page.waitForTimeout(80);
		}
		await expect(at("words")).toContainText("设");

		// One can go on writing, and take out what nobody draws.
		await at("last").locator("[contenteditable=true]").click();
		await page.keyboard.press("End");
		await page.keyboard.type(" $a$ 字");
		for (const id of ["math", "mermaid", "timetable"]) {
			await page.evaluate((id) => {
				// biome-ignore lint/suspicious/noExplicitAny: the page's globals
				(window as any).a.setSelection({
					kind: "blocks",
					anchor: id,
					focus: id,
				});
			}, id);
			await page.keyboard.press("Backspace");
		}
		const left = await page.evaluate(() =>
			// biome-ignore lint/suspicious/noExplicitAny: the page's globals
			(window as any).a.getBlocks().map(({ id }: { id: string }) => id),
		);
		expect(left).toEqual(["words", "todo", "last", "paper"]);
		await page.keyboard.press("ControlOrMeta+z");
		expect(errors).toEqual([]);
	});
