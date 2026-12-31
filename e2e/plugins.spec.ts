import { readFileSync } from "node:fs";
import { devices, expect, type Page, test } from "@playwright/test";

/*
 * What plugins can add to the editor, tried with one made up for the purpose
 * and with the to-do plugin (packages/todo), as a host would use them.
 */

const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];
const dists: Record<string, URL> = {
	todo: new URL("../packages/todo/dist/", import.meta.url),
	glass: new URL("../packages/float-glass/dist/", import.meta.url),
	"": new URL("../packages/folio/dist/", import.meta.url),
};

async function open(page: Page, value: string, options = "{}", head = "") {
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
				/^\/(?:(todo|glass)\/)?(.*)$/,
			) ?? [];
		if (!file)
			return route.fulfill({
				contentType: "text/html",
				body: `<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/todo/style.css"></head><body style="margin:0"><div id="a" style="height:100vh"></div><script type="module">
import { createEditor, extendBlock, defineBlock } from "/folio.standalone.js";
import { todoPlugin } from "/todo/index.js";
${head}
window.a = createEditor("#a", { locale: "zh", versions: false, defaultValue: ${JSON.stringify(value)}, ...(${options}) });
</script></body></html>`,
			});
		return route.fulfill({
			contentType: file.endsWith(".css") ? "text/css" : "text/javascript",
			body: readFileSync(new URL(file, dists[dir ?? ""])),
		});
	});
	await page.goto("http://folio.test/");
	await page.locator(".fo-blocks .fo-blk").first().waitFor();
}

// biome-ignore lint/suspicious/noExplicitAny: the page's globals
const run = <T>(page: Page, fn: (w: any) => T) =>
	page.evaluate(`(${fn.toString()})(window)`) as Promise<T>;
const markdown = (page: Page) =>
	run(page, (w) => w.a.getMarkdown() as string);
const rich = (page: Page, index = 0) =>
	page.locator(".fo-blocks [data-rich]").nth(index);
const day = (offset: number) => {
	const date = new Date();
	date.setDate(date.getDate() + offset);
	const two = (n: number) => String(n).padStart(2, "0");
	return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
};

/** Every kind of thing a plugin can add, each in its smallest form. */
const DEMO = `const demo = {
	name: "demo",
	messages: { zh: { demo: { mark: "标记", menu: "演示菜单", hello: "说你好" } }, en: {} },
	blocks: [{ type: "aside", schema: { content: true, toMarkdown: (b, ctx) => "~ " + ctx.inline(b.content) }, placeholder: () => "旁注", slash: { label: "旁注块", turnInto: true } }],
	extend: {
		paragraph: {
			className: (b) => b.props.marked ? "is-marked" : "",
			slots: {
				end: (el, ctx) => { const draw = (c) => { el.textContent = c.block.props.marked ? "★" : ""; }; draw(ctx); return { update: draw }; },
				after: { render: (el, ctx) => { const draw = (c) => { el.textContent = c.editor.getBlocks().at(-1).id === c.block.id ? "共 " + c.editor.getBlocks().length + " 块" : ""; }; draw(ctx); return { update: draw }; }, watch: (e, b) => e.getBlocks().length + (e.getBlocks().at(-1).id === b.id ? "!" : "") },
			},
		},
	},
	buttons: [{ key: "mark", title: "demo.mark", icon: "<svg viewBox='0 0 24 24' width='20' height='20'><circle cx='12' cy='12' r='6'/></svg>",
		active: (e) => e.getTargets().some((b) => b.props.marked),
		onClick: (e) => e.updateBlocks(e.getTargets().map((b) => b.id), (b) => ({ props: { marked: b.props.marked ? undefined : true } })),
		in: { header: { before: "help" }, toolbar: { after: "bold" }, inline: true, menu: true, keyboard: { before: "todo" } } },
		{ key: "ask", title: "问一问", icon: "<svg viewBox='0 0 24 24' width='20' height='20'><rect x='6' y='6' width='12' height='12'/></svg>", panel: "ask", in: { toolbar: true, keyboard: { after: "mark" } } }],
	panels: { ask: { title: "问一问", render: (el, ctx) => { const input = document.createElement("input"); const ok = document.createElement("button"); ok.textContent = "好"; const about = document.createElement("i"); const show = (c) => { about.textContent = c.blocks.map((b) => b.content[0]?.text).join(","); }; show(ctx); ok.onclick = () => { ctx.editor.updateBlocks(ctx.blocks.map((b) => b.id), { content: [{ text: input.value || "好" }] }); ctx.close(); }; el.append(input, ok, about); return { update: show }; } } },
	slash: [{ id: "hello", label: "demo.hello", keywords: ["hello"], run: (e) => { window.said = e.getTargets()[0].content[0]?.text ?? ""; } }],
	inputRules: [{ match: /\\\\(c\\\\)/, apply: () => ({ text: "©" }) }],
	keys: { "Mod-Shift-m": { label: "demo.mark", run: (e) => demo.buttons[0].onClick(e) }, "Mod-b": () => { window.bold = (window.bold ?? 0) + 1; } },
	transformPasted: (blocks) => blocks.map((b) => b.type === "heading" ? { ...b, type: "paragraph", props: {} } : b),
	setup: (e) => { window.root = e.root?.className; window.setups = (window.setups ?? 0) + 1; return () => { window.setups--; }; },
	onChange: (change) => { window.changes = (window.changes ?? 0) + 1; },
};`.replaceAll("\\\\", "\\");
const WITH_DEMO = `{ plugins: [demo] }`;

test.describe("a plugin on a computer", () => {
	test("draws in slots and offers its button everywhere it asks to", async ({
		page,
	}) => {
		await open(page, "one\n\ntwo\n", WITH_DEMO, DEMO);
		expect(await run(page, (w) => [w.setups, w.root])).toEqual([
			1,
			expect.stringContaining("folio"),
		]);
		await expect(page.locator(".fo-slot", { hasText: "共 2 块" })).toBeVisible();

		await rich(page).click();
		const toolbar = page.locator(".fo-format-toolbar");
		const mark = toolbar.getByRole("button", { name: "标记" });
		// Right after "bold", as it asked.
		expect(
			await mark.evaluate((el) => el.previousElementSibling?.ariaLabel),
		).toContain("粗体");
		await mark.click();
		await expect(page.locator(".fo-blk.is-marked")).toHaveText(/one\s*★/);
		await expect(mark).toHaveAttribute("aria-pressed", "true");
		// The caret stayed where it was.
		await page.keyboard.type("!");
		await expect(rich(page)).toHaveText(/!/);
		await run(page, (w) => w.a.undo());
		await run(page, (w) => w.a.undo());
		await expect(page.locator(".is-marked")).toHaveCount(0);

		await page.locator(".fo-blk").first().hover();
		await page.locator(".fo-grip").first().click();
		await page.getByRole("menuitem", { name: "标记" }).click();
		await expect(page.locator(".is-marked")).toHaveCount(1);

		await rich(page, 1).dblclick({ position: { x: 10, y: 12 } });
		await page
			.locator(".fo-inline-toolbar")
			.getByRole("button", { name: "标记" })
			.click();
		await expect(page.locator(".is-marked")).toHaveCount(2);
		expect(await run(page, (w) => w.changes)).toBeGreaterThan(3);
	});

	test("answers its keys before the editor, and lists them", async ({
		page,
	}) => {
		await open(page, "one\n", WITH_DEMO, DEMO);
		await rich(page).click();
		await page.keyboard.press("ControlOrMeta+Shift+m");
		await expect(page.locator(".is-marked")).toHaveCount(1);
		await page.keyboard.press("ControlOrMeta+a");
		await page.keyboard.press("ControlOrMeta+b");
		expect(await run(page, (w) => w.bold)).toBe(1);
		expect(await markdown(page)).toBe("one\n");
		await run(page, (w) => w.a.openHelp());
		await expect(
			page.locator(".fo-shortcut-row", { hasText: "标记" }),
		).toBeVisible();
	});

	test("opens a panel from its button, and gives the focus back", async ({
		page,
	}) => {
		await open(page, "one\n\ntwo\n", WITH_DEMO, DEMO);
		await rich(page, 1).click();
		const ask = page
			.locator(".fo-format-toolbar")
			.getByRole("button", { name: "问一问" });
		await ask.click();
		const panel = page.getByRole("dialog", { name: "问一问" });
		await expect(panel.locator("i")).toHaveText("two");
		await expect(ask).toHaveAttribute("aria-expanded", "true");
		// Its own button closes it, Escape too.
		await ask.click();
		await expect(panel).toHaveCount(0);
		await ask.focus();
		await page.keyboard.press("Enter");
		await expect(panel.locator("input")).toBeFocused();
		await page.keyboard.press("Escape");
		await expect(panel).toHaveCount(0);
		await expect(ask).toBeFocused();
		await ask.click();
		await panel.locator("input").fill("three");
		await panel.getByRole("button", { name: "好" }).click();
		await expect(panel).toHaveCount(0);
		expect(await markdown(page)).toBe("one\n\nthree\n");
	});

	test("adds '/' items that do something, and text blocks", async ({
		page,
	}) => {
		await open(page, "one\n", WITH_DEMO, DEMO);
		await rich(page).click();
		await page.keyboard.press("End");
		await page.keyboard.type(" /hello");
		await page.keyboard.press("Enter");
		expect(await run(page, (w) => w.said)).toBe("one ");
		await page.keyboard.press("Enter");
		await page.keyboard.type("/旁注块");
		await page.keyboard.press("Enter");
		await expect(rich(page, 1)).toHaveAttribute("data-placeholder", "旁注");
		await page.keyboard.type("aside");
		expect(await markdown(page)).toBe("one \n\n~ aside\n");
	});

	test("changes what is typed and pasted", async ({ page }) => {
		await open(page, "one\n", WITH_DEMO, DEMO);
		await rich(page).click();
		await page.keyboard.press("End");
		await page.keyboard.type(" (c) me");
		expect(await markdown(page)).toBe("one © me\n");
		await page.keyboard.press("Enter");
		await rich(page, 1).evaluate((el) => {
			const data = new DataTransfer();
			data.setData("text/plain", "# title\n\ntext");
			el.dispatchEvent(
				new ClipboardEvent("paste", {
					clipboardData: data,
					bubbles: true,
					cancelable: true,
				}),
			);
		});
		await expect(page.locator(".fo-blk-heading")).toHaveCount(0);
		expect(await markdown(page)).toBe("one © me\n\ntitle\n\ntext\n");
	});

	test("comes and goes while the editor is open", async ({ page }) => {
		await open(page, "one\n", "{}", `${DEMO}\nwindow.demo = demo;`);
		await run(page, (w) => w.a.update({ plugins: [w.demo] }));
		await expect(page.locator(".fo-slot", { hasText: "共 1 块" })).toBeVisible();
		// The same list again, in another array: nothing starts over.
		await run(page, (w) => w.a.update({ plugins: [w.demo] }));
		expect(await run(page, (w) => w.setups)).toBe(1);
		await run(page, (w) => w.a.update({ plugins: [] }));
		await expect(page.locator(".fo-slot")).toHaveCount(0);
		expect(await run(page, (w) => w.setups)).toBe(0);
		await run(page, (w) => w.a.update({ plugins: [w.demo] }));
		await run(page, (w) => w.a.destroy());
		expect(await run(page, (w) => w.setups)).toBe(0);
	});

	test("hides blocks that the caret then steps over", async ({ page }) => {
		await open(page, "one\n\ntwo\n\nthree\n\nfour\n");
		await run(page, (w) => {
			const [, b, c] = w.a.getBlocks();
			w.a.setHidden("me", [b.id, c.id]);
		});
		await expect(page.locator(".fo-blocks [data-rich]")).toHaveCount(2);
		const gap = await page.locator(".fo-blk").evaluateAll((all) => {
			const box = (i: number) => all[i].getBoundingClientRect();
			return box(3).top - box(0).bottom;
		});
		expect(gap).toBeLessThan(12);
		await rich(page).click();
		await page.keyboard.press("ArrowDown");
		await page.keyboard.type("X");
		expect(await markdown(page)).toMatch(/one\n\ntwo\n\nthree\n\n.*X/);
		// Find brings one back.
		await run(page, (w) => w.a.openFind());
		await page.locator(".fo-find-input").fill("two");
		await expect(page.locator(".fo-blocks [data-rich]")).toHaveCount(3);
		await run(page, (w) => w.a.setHidden("me", []));
		await expect(page.locator(".fo-blocks [data-rich]")).toHaveCount(4);
	});

	test("hides blocks of a long document too", async ({ page }) => {
		const value = Array.from({ length: 400 }, (_, i) => `line ${i}`);
		await open(page, value.join("\n\n"), "{ virtualize: true }");
		const height = () =>
			page.locator(".fo-blocks").evaluate((el) => el.scrollHeight);
		const before = await height();
		await run(page, (w) => {
			const ids = w.a.getBlocks().map((b: { id: string }) => b.id);
			w.a.setHidden("me", ids.slice(10, 390));
		});
		await expect.poll(height).toBeLessThan(before / 5);
		await expect(page.locator("[data-rich]", { hasText: "line 390" })).toBeVisible();
		await run(page, (w) => w.a.setHidden("me", []));
		await expect.poll(height).toBeGreaterThan(before * 0.8);
	});
});

const TODO = `{ plugins: [window.todo = todoPlugin()] }`;
const LIST = `- [ ] trip 📅 ${day(1)} ⏫
  - [x] tickets
  - [ ] pack
- [ ] call
- [x] old
- [x] older

text
`;

test.describe("to-dos on a computer", () => {
	test("stand in the preview where they stand in the editor", async ({
		page,
	}) => {
		const long = "长".repeat(90);
		// A date of another year: the editor leaves out the year it is.
		await open(
			page,
			`- [x] 甲\n    - [x] 乙 ⏫\n    - [ ] 丙\n- [ ] 丁 📅 2099-03-04\n    - 戊\n- 己\n    - [ ] 庚\n- [x] ${long}\n- [ ] <span style="font-size: 24px">辛</span>\n- [ ] 壬`,
			TODO,
		);
		// What lies over the text does not move the steps after it.
		await run(page, (w) => {
			const over = (id: string) => ({
				id,
				type: "sticker",
				props: { src: "data:image/gif;base64,R0lGODlhAQABAAAAACw=", place: "free", x: 0.9, y: 0, width: 0.05 },
				content: [],
			});
			const blocks = w.a.getBlocks();
			w.a.setBlocks([
				...blocks.slice(0, 2),
				over("s1"),
				...blocks.slice(2, 4),
				over("s2"),
				...blocks.slice(4),
			]);
		});
		await expect(page.locator(".fo-blocks .fo-blk")).toHaveCount(12);
		/** By the letters: the first of each text, its box, and what is under it. */
		const places = () =>
			page.evaluate(() => {
				const root = document.querySelector(".fo-preview, .fo-blocks");
				if (!root) return {};
				const found: Record<string, number[]> = {};
				let from: DOMRect | undefined;
				const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
				for (let node = walker.nextNode(); node; node = walker.nextNode()) {
					const text = node as Text;
					if (!/^[甲乙丙丁戊己庚辛壬长]/.test(text.data)) continue;
					const range = document.createRange();
					range.setStart(text, 0);
					range.setEnd(text, 1);
					const letter = range.getBoundingClientRect();
					from ??= letter;
					const row = text.parentElement?.closest("li, .fo-blk");
					const box = row?.querySelector(
						":scope > input, :scope:not(li) .fo-todo-box",
					);
					const facts = row?.querySelector(
						":scope > .yt-facts, :scope:not(li) .yt-facts",
					)?.firstElementChild;
					found[text.data[0]] = [
						letter.x - from.x,
						letter.y - from.y,
						...[box, facts].flatMap((el) => {
							const at = el?.getBoundingClientRect();
							return at ? [at.x - letter.x, at.y - letter.y, at.width] : [];
						}),
					];
				}
				return found;
			});
		const editor = await places();
		expect(Object.keys(editor)).toHaveLength(10);
		await run(page, (w) => w.a.setMode("preview"));
		const preview = page.locator(".fo-preview");
		await expect(preview.locator(".yt-steps")).toHaveText("1/2");
		const shown = await places();
		for (const [letter, at] of Object.entries(editor)) {
			expect(shown[letter], letter).toHaveLength(at.length);
			for (const [i, n] of at.entries())
				expect(Math.abs(shown[letter][i] - n), `${letter} ${i}`).toBeLessThan(
					// How far down it is: a little adds up on the way.
					i === 1 ? 3 : 1.1,
				);
		}
		const line = (text: string) =>
			preview
				.locator(".task-text", { hasText: text })
				.evaluate((el) => getComputedStyle(el).textDecorationLine);
		expect(await line("甲")).toBe("line-through");
		expect(await line("丙")).toBe("none");
		await expect(preview.locator("input").first()).toHaveCSS(
			"appearance",
			"none",
		);
	});

	test("show steps, date and star, and keep them in Markdown", async ({
		page,
	}) => {
		await open(page, LIST, TODO);
		const first = page.locator(".fo-blk").first();
		await expect(first.locator(".yt-steps")).toHaveText("1/2");
		await expect(first.locator(".yt-due")).toHaveText("明天");
		await expect(first.locator(".yt-star")).toBeVisible();
		await expect(rich(page)).toHaveText("trip");
		// In line with the text.
		const left = (selector: string) =>
			first.locator(selector).evaluate((el) => el.getBoundingClientRect().left);
		expect(
			Math.abs((await left(".yt-steps")) - (await left("[data-rich]"))),
		).toBeLessThan(2);
		await page.locator(".fo-todo-box").nth(2).click();
		await expect(first.locator(".yt-steps")).toHaveText("2/2");
		expect(await markdown(page)).toBe(LIST.replace("[ ] pack", "[x] pack"));
		// Nothing under a to-do that has nothing to say.
		const heights = await page
			.locator(".fo-blk")
			.evaluateAll((all) => all.map((el) => el.clientHeight));
		expect(heights[3]).toBeLessThan(heights[0]);
	});

	test("take a date from the toolbar, by mouse and by keys", async ({
		page,
	}) => {
		await open(page, "- [ ] a\n\nb\n", TODO);
		const due = page
			.locator(".fo-format-toolbar")
			.getByRole("button", { name: "日期" });
		await rich(page, 1).click();
		await expect(due).toHaveCount(0);
		await rich(page).click();
		await due.click();
		const panel = page.getByRole("dialog", { name: "日期" });
		await panel.getByRole("button", { name: /^明天/ }).click();
		await expect(panel).toHaveCount(0);
		expect(await markdown(page)).toBe(`- [ ] a 📅 ${day(1)}\n\nb\n`);
		await page.keyboard.type("!");
		expect(await markdown(page)).toContain("!");
		await page.keyboard.press("Backspace");

		// The date itself opens it too, on the day it has.
		await page.locator(".yt-due").focus();
		await page.keyboard.press("Enter");
		await expect(panel.locator(`[data-day="${day(1)}"]`)).toHaveAttribute(
			"aria-pressed",
			"true",
		);
		await panel.locator(`[data-day="${day(1)}"]`).focus();
		await page.keyboard.press("ArrowDown");
		await expect(panel.locator(`[data-day="${day(8)}"]`)).toBeFocused();
		await page.keyboard.press("Enter");
		expect(await markdown(page)).toBe(`- [ ] a 📅 ${day(8)}\n\nb\n`);

		await page.locator(".yt-due").click();
		await panel.getByRole("button", { name: "不设日期" }).click();
		expect(await markdown(page)).toBe("- [ ] a\n\nb\n");
	});

	test("put finished ones away, and show them again", async ({ page }) => {
		await open(page, LIST, TODO);
		await run(page, (w) => w.todo.setHideFinished(w.a, true));
		const texts = () => page.locator(".fo-blocks [data-rich]").allInnerTexts();
		expect(await texts()).toEqual(["trip", "pack", "call", "text"]);
		const row = page.getByRole("button", { name: "已完成 3 项" });
		await expect(row).toHaveAttribute("aria-expanded", "false");
		await row.click();
		expect(await texts()).toHaveLength(7);
		await expect(row).toHaveAttribute("aria-expanded", "true");
		await row.click();
		await expect(rich(page, 3)).toHaveText("text");

		// One that is ticked stays where it is, whatever else is done.
		const call = page.locator(".fo-todo-box").nth(2);
		await call.click();
		await rich(page, 3).click();
		await page.keyboard.type("!");
		await row.click();
		await row.click();
		await page.waitForTimeout(1200);
		expect(await texts()).toEqual(["trip", "pack", "call", "text!"]);
		expect(await markdown(page)).toBe(
			LIST.replace("[ ] call", "[x] call").replace(/text$/m, "text!"),
		);
		// So a wrong one is taken back with a tap.
		await call.click();
		await expect(call).not.toBeChecked();
		await call.click();
		// Put away when they are asked for the next time.
		await run(page, (w) => w.todo.setHideFinished(w.a, false));
		expect(await texts()).toHaveLength(7);
		await run(page, (w) => w.todo.setHideFinished(w.a, true));
		expect(await texts()).toEqual(["trip", "pack", "text!"]);
		await expect(page.getByRole("button", { name: "已完成 4 项" })).toBeVisible();
		await run(page, (w) => w.todo.setHideFinished(w.a, false));
		expect(await texts()).toHaveLength(7);
		await expect(page.locator(".yt-finished")).toHaveCount(0);
	});

	test("put away a while after they are ticked", async ({ page }) => {
		await open(
			page,
			"- [ ] a\n- [ ] b\n",
			`{ plugins: [todoPlugin({ hideFinished: true, stay: 500 })] }`,
		);
		await page.locator(".fo-todo-box").first().click();
		await expect(rich(page, 0)).toHaveText("a");
		await expect(page.locator(".yt-finished")).toHaveCount(0);
		await expect(rich(page, 0)).toHaveText("b");
		await expect(page.getByRole("button", { name: "已完成 1 项" })).toBeVisible();
	});

	test("cannot be changed in a read-only document", async ({ page }) => {
		await open(
			page,
			LIST,
			`{ plugins: [todoPlugin({ hideFinished: true })], readOnly: true }`,
		);
		await expect(page.locator(".yt-due")).toBeDisabled();
		await page.getByRole("button", { name: "已完成 3 项" }).click();
		await expect(page.locator(".fo-blocks [data-rich]")).toHaveCount(7);
	});
});

/** Buttons at the edges of the page, in the text and in a panel, each with a menu. */
const MENUS = `const heart = "<svg viewBox='0 0 24 24' width='20' height='20'><circle cx='12' cy='12' r='6'/></svg>";
window.log = [];
const items = (name) => [
	{ label: "demo.first", icon: heart, run: () => window.log.push(name + " first") },
	{ label: "没有用", disabled: true, run: () => window.log.push("never") },
	{ label: "删除", danger: true, run: () => window.log.push(name + " delete") },
];
window.menuAt = (editor, anchor, name) => { window.shut = editor.openMenu({ anchor, label: name, items: items(name), onClose: () => window.log.push("closed") }); };
const corner = (name, style) => { const b = document.createElement("button"); b.textContent = name; b.style.cssText = "position:fixed;z-index:2;" + style; b.onclick = () => window.menuAt(window.a, b, name); document.body.append(b); };
const demo = {
	name: "demo",
	messages: { zh: { demo: { first: "第一个" } }, en: {} },
	extend: { paragraph: { slots: { end: (el, ctx) => { const b = document.createElement("button"); b.textContent = "⋯"; b.className = "in-text"; b.onmousedown = (e) => e.preventDefault(); b.onclick = () => window.menuAt(ctx.editor, b, "text"); el.append(b); } } } },
	buttons: [{ key: "ask", title: "问一问", icon: heart, panel: "ask", in: { toolbar: true } }],
	panels: { ask: { title: "问一问", render: (el, ctx) => { const b = document.createElement("button"); b.textContent = "里面"; b.onclick = () => window.menuAt(ctx.editor, b, "panel"); el.append(b); } } },
};
corner("右下", "right:4px;bottom:4px"); corner("左上", "left:4px;top:4px");`;

test.describe("a menu of the editor, asked for by a plugin", () => {
	const menu = (page: Page) => page.locator(".fo-asked-menu:not([data-leaving])");
	const said = (page: Page) => run(page, (w) => w.log as string[]);
	const row = (page: Page, name: string) =>
		menu(page).getByRole("menuitem", { name });

	test("stays on the screen, and looks like the others", async ({ page }) => {
		await open(page, "one\n", WITH_DEMO, MENUS);
		const size = page.viewportSize() as { width: number; height: number };
		for (const name of ["右下", "左上"]) {
			const button = page.getByRole("button", { name });
			await button.click();
			await expect(menu(page)).toBeVisible();
			await expect(button).toHaveAttribute("aria-expanded", "true");
			const box = await menu(page).boundingBox();
			const from = await button.boundingBox();
			if (!box || !from) throw new Error("no menu");
			expect(box.x).toBeGreaterThanOrEqual(8);
			expect(box.y).toBeGreaterThanOrEqual(8);
			expect(box.x + box.width).toBeLessThanOrEqual(size.width - 8);
			expect(box.y + box.height).toBeLessThanOrEqual(size.height - 8);
			// Beside its button, not over it.
			expect(
				box.y >= from.y + from.height || box.y + box.height <= from.y,
			).toBe(true);
			// The same button closes it.
			await button.click();
			await expect(menu(page)).toHaveCount(0);
			await expect(button).toHaveAttribute("aria-expanded", "false");
		}
		expect(await said(page)).toEqual(["closed", "closed"]);

		await page.getByRole("button", { name: "左上" }).click();
		await expect(row(page, "没有用")).toBeDisabled();
		await expect(row(page, "第一个").locator("svg")).toBeVisible();
		await expect(menu(page)).toHaveCSS("border-top-left-radius", "10px");
		await expect(row(page, "删除")).toHaveCSS("border-top-left-radius", "6px");
		// From one to the next: never two of them.
		await page.getByRole("button", { name: "右下" }).click();
		await expect(menu(page)).toHaveCount(1);
		await expect(menu(page)).toHaveAttribute("aria-label", "右下");
	});

	test("is chosen from with the keys, and gives the focus back", async ({
		page,
	}) => {
		await open(page, "one\n", WITH_DEMO, MENUS);
		const button = page.getByRole("button", { name: "左上" });
		await button.focus();
		await page.keyboard.press("Enter");
		await expect(menu(page)).toBeVisible();
		await page.keyboard.press("ArrowDown");
		await expect(row(page, "第一个")).toBeFocused();
		// Past the one that is of no use, and round.
		await page.keyboard.press("ArrowDown");
		await expect(row(page, "删除")).toBeFocused();
		await page.keyboard.press("ArrowDown");
		await expect(row(page, "第一个")).toBeFocused();
		await page.keyboard.press("ArrowUp");
		await page.keyboard.press("Enter");
		await expect(menu(page)).toHaveCount(0);
		await expect(button).toBeFocused();
		expect(await said(page)).toEqual(["closed", "左上 delete"]);
		await page.keyboard.press("Enter");
		await page.keyboard.press("ArrowUp");
		await expect(row(page, "删除")).toBeFocused();
		await page.keyboard.press("Escape");
		await expect(menu(page)).toHaveCount(0);
		await expect(button).toBeFocused();
	});

	test("leaves the caret in the text", async ({ page }) => {
		await open(page, "one\n", WITH_DEMO, MENUS);
		await rich(page).click();
		await page.keyboard.press("End");
		await page.locator(".in-text").first().click();
		await row(page, "第一个").click();
		await page.keyboard.type("!");
		await expect(rich(page)).toHaveText("one!");
		expect(await said(page)).toEqual(["closed", "text first"]);
	});

	test("does not close the panel that its button is in", async ({ page }) => {
		await open(page, "one\n", WITH_DEMO, MENUS);
		await rich(page).click();
		await page
			.locator(".fo-format-toolbar")
			.getByRole("button", { name: "问一问" })
			.click();
		const panel = page.locator('[data-panel="ask"]:not([data-leaving])');
		await panel.getByRole("button", { name: "里面" }).click();
		// Escape is for the upper one alone.
		await page.keyboard.press("Escape");
		await expect(menu(page)).toHaveCount(0);
		await expect(panel).toBeVisible();
		await panel.getByRole("button", { name: "里面" }).click();
		await row(page, "第一个").click();
		await expect(menu(page)).toHaveCount(0);
		await expect(panel).toBeVisible();
		expect(await said(page)).toContain("panel first");
		await rich(page).click();
		await expect(panel).toHaveCount(0);
	});

	test("goes along when the page is scrolled, and closes with its button out of sight", async ({
		page,
	}) => {
		await open(page, "one\n\n".repeat(60), WITH_DEMO, MENUS);
		const button = page.locator(".in-text").nth(4);
		await button.click();
		const gap = async () => {
			const box = await menu(page).boundingBox();
			const from = await button.boundingBox();
			if (!box || !from) return null;
			return Math.round(box.y - from.y - from.height);
		};
		await expect(menu(page)).toBeVisible();
		await expect.poll(gap).toBe(6);
		const top = (await button.boundingBox())?.y ?? 0;
		const scroller = page.locator(".fo-editor-scroller");
		await scroller.evaluate((el) => el.scrollBy(0, 40));
		await expect
			.poll(async () => Math.round((await button.boundingBox())?.y ?? 0))
			.toBe(Math.round(top - 40));
		await expect.poll(gap).toBe(6);
		await scroller.evaluate((el) => el.scrollBy(0, 1500));
		await expect(menu(page)).toHaveCount(0);
		expect(await said(page)).toEqual(["closed"]);
	});

	test("goes with the plugin, and with what opened it", async ({ page }) => {
		await open(page, "one\n", WITH_DEMO, MENUS);
		const button = page.getByRole("button", { name: "左上" });
		await button.click();
		await run(page, (w) => w.shut());
		await expect(menu(page)).toHaveCount(0);
		await button.click();
		await expect(menu(page)).toBeVisible();
		await run(page, (w) => w.a.update({ plugins: [] }));
		await expect(menu(page)).toHaveCount(0);
		expect(await said(page)).toEqual(["closed", "closed"]);
	});

	test.describe("on a phone", () => {
		test.use(phone);
		test("has rows for a finger, and closes with a tap beside it", async ({
			page,
		}) => {
			await open(page, "one\n", WITH_DEMO, MENUS);
			await page.getByRole("button", { name: "右下" }).tap();
			const box = await row(page, "第一个").boundingBox();
			expect(box?.height).toBeGreaterThanOrEqual(44);
			await row(page, "第一个").tap();
			await expect(menu(page)).toHaveCount(0);
			await page.getByRole("button", { name: "右下" }).tap();
			await expect(menu(page)).toBeVisible();
			await page.touchscreen.tap(120, 300);
			await expect(menu(page)).toHaveCount(0);
			expect(await said(page)).toEqual(["closed", "右下 first", "closed"]);
		});
	});
});

test("a button looks as its plugin says: another icon, other words, a ring", async ({
	page,
}) => {
	await open(
		page,
		"one\n",
		`{ header: ["go"], plugins: [{ name: "go", buttons: [{ key: "go", title: "开始", icon: "<svg id='first'></svg>", in: { header: true, menu: true },
			state: () => window.now ?? null, disabled: () => Boolean(window.off), onClick: () => { window.pressed = (window.pressed ?? 0) + 1; } }] }] }`,
	);
	const button = page.locator('[data-item="go"]');
	const now = async (state: string) =>
		page.evaluate(`Object.assign(window, ${state}); a.refresh()`);
	await expect(button).toHaveAccessibleName("开始");
	await expect(button.locator("#first")).toHaveCount(1);
	await now(
		`{ now: { icon: "<svg id='second'></svg>", title: "停下", label: "停" } }`,
	);
	await expect(button).toHaveAccessibleName("停下");
	await expect(button).toHaveText("停");
	await expect(button.locator("#second")).toHaveCount(1);
	await now(`{ now: { progress: 0.5 } }`);
	await expect(button).toHaveAccessibleName("开始");
	await expect(button).toHaveAttribute("aria-busy", "true");
	await expect(button.locator("circle").last()).toHaveAttribute(
		"stroke-dasharray",
		"50 100",
	);
	// One that can be stopped is pressed as before; whether it can is not up to the ring.
	await button.click();
	expect(await run(page, (w) => w.pressed)).toBe(1);
	await now(`{ now: { progress: true }, off: true }`);
	await expect(button.locator("[data-turns]")).toBeVisible();
	await button.click({ force: true });
	expect(await run(page, (w) => w.pressed)).toBe(1);
	await now(`{ now: null, off: false }`);
	await expect(button.locator("#first")).toHaveCount(1);
	await expect(button).not.toHaveAttribute("aria-busy");
});

test.describe("on a phone", () => {
	test.use(phone);
	const bar = (page: Page) =>
		page.getByRole("toolbar", { name: "键盘工具栏" });
	const button = (page: Page, name: string) =>
		bar(page).getByRole("button", { name, exact: true });
	const keyboard = (page: Page) => run(page, (w) => w.keyboard(300));
	const focused = (page: Page) =>
		page.evaluate(() => document.activeElement?.textContent);

	for (const [name, options] of [
		["over the keyboard", `keyboardPanels: "popover"`],
		["in the place of the keyboard", ""],
	]) {
		test(`a date is two taps, ${name}`, async ({ page }) => {
			await open(
				page,
				"- [ ] a\n\nb\n",
				`{ plugins: [todoPlugin()], ${options} }`,
			);
			await rich(page).tap();
			await keyboard(page);
			await button(page, "日期").tap();
			const panel = page.getByRole("dialog", { name: "日期" });
			await expect(panel).toBeVisible();
			await expect(button(page, "日期")).toHaveAttribute(
				"aria-expanded",
				"true",
			);
			expect(await focused(page)).toBe("a");
			await panel.getByRole("button", { name: /^今天/ }).tap();
			await expect(panel).toBeHidden();
			expect(await focused(page)).toBe("a");
			await expect(page.locator(".yt-due")).toHaveText("今天");
			await button(page, "重要").tap();
			expect(await markdown(page)).toBe(`- [ ] a 📅 ${day(0)} ⏫\n\nb\n`);
			// Another line, and the buttons are gone.
			await rich(page, 1).tap();
			await expect(button(page, "日期")).toHaveCount(0);
		});
	}

	test("a tap on the date opens it about that to-do", async ({ page }) => {
		await open(
			page,
			`- [ ] a 📅 ${day(0)}\n- [ ] b\n`,
			`{ plugins: [todoPlugin()], keyboardPanels: "popover" }`,
		);
		const panel = page.getByRole("dialog", { name: "日期" });
		// Without a keyboard: next to the date.
		await page.locator(".yt-due").tap();
		await expect(page.locator(".fo-floating.fo-plugin-panel")).toBeVisible();
		await panel.getByRole("button", { name: /^明天/ }).tap();
		await expect(page.locator(".yt-due")).toHaveText("明天");
		// With it: above the toolbar, while the caret is in another line.
		await rich(page, 1).tap();
		await keyboard(page);
		await page.locator(".yt-due").tap();
		await expect(
			page.locator(".fo-dock-popover[data-open] .fo-plugin-panel"),
		).toBeVisible();
		await panel.getByRole("button", { name: /^今天/ }).tap();
		expect(await markdown(page)).toBe(`- [ ] a 📅 ${day(0)}\n- [ ] b\n`);
		expect(await focused(page)).toBe("b");
	});

	test("a time is chosen in the month's place, and goes with the date", async ({
		page,
	}) => {
		await open(
			page,
			"- [ ] a\n",
			`{ plugins: [todoPlugin({ onRemind: () => { window.asked = (window.asked ?? 0) + 1; } })], keyboardPanels: "popover" }`,
		);
		await rich(page).tap();
		await keyboard(page);
		await button(page, "日期").tap();
		const panel = page.getByRole("dialog", { name: "日期" });
		const over = page.locator(".fo-dock-popover[data-open]");
		await panel.getByRole("button", { name: /^明天/ }).tap();
		await button(page, "日期").tap();
		await panel.getByRole("button", { name: "提醒", exact: true }).tap();
		await panel.getByRole("button", { name: "14:00", exact: true }).tap();
		await panel.getByRole("button", { name: "14:35", exact: true }).tap();
		await expect(panel.locator(".yt-month")).toHaveText("明天 14:35");
		await expect
			.poll(() => over.evaluate((el) => el.scrollHeight - el.clientHeight))
			.toBeLessThanOrEqual(1);
		expect(await focused(page)).toBe("a");
		expect(await run(page, (w) => w.asked)).toBe(2);
		await expect(page.locator(".yt-due")).toHaveText("明天 14:35");
		expect(await markdown(page)).toBe(
			`- [ ] a ⏰ ${day(1)} 14:35 📅 ${day(1)}\n`,
		);
		// Another day keeps the time; no day takes it away.
		await panel.getByRole("button", { name: "日期" }).tap();
		await panel.getByRole("button", { name: /^今天/ }).tap();
		expect(await markdown(page)).toBe(
			`- [ ] a ⏰ ${day(0)} 14:35 📅 ${day(0)}\n`,
		);
		await button(page, "日期").tap();
		await panel.getByRole("button", { name: "不设日期" }).tap();
		expect(await markdown(page)).toBe("- [ ] a\n");
	});

	test("a time without a day is for the next time it is that late", async ({
		page,
	}) => {
		await page.clock.setFixedTime(new Date(2026, 11, 30, 10, 20));
		await open(page, "- [ ] a\n", `{ plugins: [todoPlugin()] }`);
		await rich(page).tap();
		await keyboard(page);
		await button(page, "日期").tap();
		const panel = page.getByRole("dialog", { name: "日期" });
		await panel.getByRole("button", { name: "提醒", exact: true }).tap();
		await panel.getByRole("button", { name: "09:00", exact: true }).first().tap();
		expect(await markdown(page)).toBe(
			"- [ ] a ⏰ 2026-12-31 09:00 📅 2026-12-31\n",
		);
		// Ten is over, a quarter to eleven is not: the hour is tapped first.
		await panel.getByRole("button", { name: "10:00", exact: true }).tap();
		expect(await markdown(page)).toContain("2026-12-31 10:00");
		await panel.getByRole("button", { name: "10:45", exact: true }).tap();
		expect(await markdown(page)).toBe(
			"- [ ] a ⏰ 2026-12-30 10:45 📅 2026-12-30\n",
		);
		await panel.getByRole("button", { name: "不提醒" }).tap();
		expect(await markdown(page)).toBe("- [ ] a 📅 2026-12-30\n");
		await expect(panel.locator(".yt-day").first()).toBeVisible();
	});

	test("selected to-dos get one date in one step", async ({ page }) => {
		await open(page, "- [ ] a\n- [ ] b\n\nc\n", TODO);
		await run(page, (w) => w.a.selectAll());
		await button(page, "日期").tap();
		await page
			.getByRole("dialog", { name: "日期" })
			.getByRole("button", { name: /^明天/ })
			.tap();
		expect(await markdown(page)).toBe(
			`- [ ] a 📅 ${day(1)}\n- [ ] b 📅 ${day(1)}\n\nc\n`,
		);
		await run(page, (w) => w.a.undo());
		expect(await markdown(page)).toBe("- [ ] a\n- [ ] b\n\nc\n");
	});

	test("buttons go where a host's list names them", async ({ page }) => {
		await open(
			page,
			"- [ ] a\n",
			`{ plugins: [todoPlugin()], keyboardToolbar: { list: ["todoImportant", "todo", "todoDue"] } }`,
		);
		await rich(page).tap();
		await keyboard(page);
		await expect(bar(page)).toBeVisible();
		const names = await bar(page)
			.getByRole("button")
			.evaluateAll((all) => all.map((el) => el.ariaLabel));
		expect(names.slice(1, 4)).toEqual(["重要", "勾选", "日期"]);
	});

	test("a field in a panel over the keyboard can be typed in", async ({
		page,
	}) => {
		await open(
			page,
			"one\n",
			`{ plugins: [demo], keyboardPanels: "popover" }`,
			DEMO,
		);
		await rich(page).tap();
		await keyboard(page);
		await button(page, "问一问").tap();
		const panel = page.getByRole("dialog", { name: "问一问" });
		await panel.locator("input").tap();
		await page.waitForTimeout(150);
		await panel.locator("input").fill("typed");
		await panel.getByRole("button", { name: "好" }).tap();
		await expect(panel).toBeHidden();
		expect(await markdown(page)).toBe("typed\n");
	});

	test("the month fits, and every day is large enough for a finger", async ({
		page,
	}) => {
		// In an app: without the browser's bars.
		await page.setViewportSize({ width: 390, height: 780 });
		await open(
			page,
			"- [ ] a\n",
			`{ plugins: [todoPlugin()], keyboardPanels: "popover" }`,
		);
		await rich(page).tap();
		await keyboard(page);
		await button(page, "日期").tap();
		const over = page.locator(".fo-dock-popover[data-open]");
		await expect(over).toBeVisible();
		await expect
			.poll(() => over.evaluate((el) => el.scrollHeight - el.clientHeight))
			.toBeLessThanOrEqual(1);
		const size = await over
			.locator(".yt-day")
			.first()
			.evaluate((el) => (el as HTMLElement).offsetHeight);
		expect(size).toBeGreaterThanOrEqual(34);
	});
});

test("a host draws its own outline", async ({ page }) => {
	const text = (n: number) =>
		Array.from({ length: 12 }, (_, i) => `第 ${n} 节的第 ${i} 段`).join("\n\n");
	await open(
		page,
		`# 标题\n\n## 一\n\n${text(1)}\n\n### 二\n\n${text(2)}\n\n## 三\n\n${text(3)}`,
	);
	await run(page, (w) => {
		w.told = [];
		w.off = w.a.subscribeOutline((outline: unknown) => w.told.push(outline));
	});
	const last = () =>
		run(page, (w) => {
			const { headings, current } = w.told.at(-1);
			const at = headings.find((h: { id: string }) => h.id === current);
			return {
				all: headings.map(
					(h: { level: number; text: string }) => `${h.level} ${h.text}`,
				),
				at: at?.text,
			};
		});
	// Told at once.
	expect(await last()).toEqual({
		all: ["1 标题", "2 一", "3 二", "2 三"],
		at: "标题",
	});
	await run(page, (w) => {
		const { headings } = w.told[0];
		w.a.scrollToBlock(headings[2].id, "start");
	});
	await expect.poll(async () => (await last()).at).toBe("二");
	// It stops at the top, and the caret stays away.
	const place = await page.evaluate(() => {
		const box = (el: Element | null | undefined) =>
			el?.getBoundingClientRect().top ?? Number.NaN;
		const heading = [...document.querySelectorAll(".fo-blk-heading")].find(
			(el) => el.textContent?.trim() === "二",
		);
		return box(heading) - box(document.querySelector(".fo-editor-scroller"));
	});
	// Scrolling is by whole pixels.
	expect(place).toBeGreaterThan(-1);
	expect(place).toBeLessThan(80);
	expect(
		await page.evaluate(
			() => document.activeElement?.closest(".fo-blocks") ?? null,
		),
	).toBeNull();
	// Another text of a heading, and not again for the text beneath.
	await run(page, (w) =>
		w.a.updateBlocks([w.told[0].headings[3].id], {
			content: [{ text: "三改" }],
		}),
	);
	await expect.poll(async () => (await last()).all[3]).toBe("2 三改");
	const times = await run(page, (w) => w.told.length);
	await run(page, (w) => {
		w.a.updateBlocks([w.a.getBlocks().at(-1).id], {
			content: [{ text: "别的" }],
		});
	});
	await page.waitForTimeout(1200);
	expect(await run(page, (w) => w.told.length)).toBe(times);
	await run(page, (w) => {
		w.off();
		w.a.scrollToBlock(w.told[0].headings[0].id, "start");
	});
	await page.waitForTimeout(300);
	expect(await run(page, (w) => w.told.length)).toBe(times);
});
