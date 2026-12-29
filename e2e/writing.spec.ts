import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";

/*
 * What a host builds its own chrome from (counts, shortcuts, files), and what
 * writing needs: the link field, the line that stays, pictures in the source.
 */

const dist = new URL("../packages/folio/dist/", import.meta.url);
const MOD = process.platform === "darwin" ? "Meta" : "Control";

async function open(page: Page, value: string, options = "{}") {
	await page.route("http://folio.test/**", (route) => {
		const file = new URL(route.request().url()).pathname.slice(1);
		if (!file)
			return route.fulfill({
				contentType: "text/html",
				body: `<!doctype html><html lang="zh"><head><meta charset="utf-8"><link rel="stylesheet" href="/style.css"></head><body style="margin:0"><div id="a" style="height:100vh"></div><script type="module">
import { createEditor } from "/folio.standalone.js";
window.a = createEditor("#a", { locale: "zh", versions: false, defaultValue: ${JSON.stringify(value)}, ...(${options}) });
</script></body></html>`,
			});
		return route.fulfill({
			contentType: file.endsWith(".css") ? "text/css" : "text/javascript",
			body: readFileSync(new URL(file, dist)),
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
const selected = (page: Page) =>
	page.evaluate(() => getSelection()?.toString() ?? "");
const field = (page: Page) => page.locator(".fo-link-form input");

/** Select the first word of a block with the keyboard. */
async function selectWord(page: Page, index = 0, letters = 5) {
	await rich(page, index).click();
	await page.keyboard.press("Home");
	for (let i = 0; i < letters; i++) await page.keyboard.press("Shift+ArrowRight");
}

test.describe("the link field", () => {
	test("goes with a press beside it, on text and on nothing", async ({
		page,
	}) => {
		await open(page, "hello world\n\nsecond line\n");
		for (const beside of ["text", "nothing"]) {
			await selectWord(page);
			await page.keyboard.press(`${MOD}+k`);
			await expect(field(page)).toBeFocused();
			await field(page).fill("example.com");
			if (beside === "text") await rich(page, 1).click();
			else {
				const size = page.viewportSize();
				await page.mouse.click(
					(size?.width ?? 0) / 2,
					(size?.height ?? 0) - 120,
				);
			}
			await expect(field(page)).toHaveCount(0);
			// Below the text, the press begins another paragraph, as always.
			expect((await markdown(page)).trimEnd()).toBe(
				"hello world\n\nsecond line",
			);
		}
	});

	test("Escape closes it, keeps the link there was, and the selection", async ({
		page,
	}) => {
		const text = "[hello](https://a.example) world\n";
		await open(page, text);
		await selectWord(page);
		await page.keyboard.press(`${MOD}+k`);
		await expect(field(page)).toHaveValue("https://a.example");
		await field(page).fill("https://b.example");
		await page.keyboard.press("Escape");
		await expect(field(page)).toHaveCount(0);
		await expect(rich(page)).toBeFocused();
		expect(await selected(page)).toBe("hello");
		expect(await markdown(page)).toBe(text);
	});

	test("shows what it is for, and Enter sets it", async ({ page }) => {
		await open(page, "hello world\n");
		await selectWord(page);
		await page.keyboard.press(`${MOD}+k`);
		await expect(field(page)).toBeFocused();
		const painted = () =>
			page.evaluate(() =>
				[
					// biome-ignore lint/suspicious/noExplicitAny: newer than the types
					...((CSS as any).highlights.get("fo-selection") ?? []),
				].map(String),
			);
		expect(await painted()).toEqual(["hello"]);
		await field(page).fill("example.com");
		await page.keyboard.press("Enter");
		await expect(field(page)).toHaveCount(0);
		expect(await painted()).toEqual([]);
		expect(await markdown(page)).toBe("[hello](https://example.com) world\n");
	});
});

test("a host counts the text and what is selected of it", async ({ page }) => {
	await open(page, "# 标题\n\nhello world 你好\n\n第三段\n");
	await run(page, (w) => {
		w.told = [];
		w.off = w.a.subscribeStats((stats: unknown) => w.told.push(stats));
	});
	const last = () => run(page, (w) => w.told.at(-1));
	expect(await last()).toEqual({
		words: 9,
		chars: 17,
		minutes: 1,
		selected: null,
	});
	// Within a block.
	await selectWord(page, 1);
	await expect
		.poll(async () => (await last()).selected)
		.toEqual({ words: 1, chars: 5, blocks: 0 });
	await expect(page.locator(".fo-statusbar")).toContainText("已选 1 / 9 字");
	// Across blocks.
	await run(page, (w) => {
		const [, a, b] = w.a.getBlocks();
		w.a.setSelection({
			kind: "text",
			anchor: { blockId: a.id, offset: 6 },
			focus: { blockId: b.id, offset: 2 },
		});
	});
	await expect
		.poll(async () => (await last()).selected)
		.toEqual({ words: 5, chars: 9, blocks: 0 });
	await run(page, (w) => w.a.selectAll());
	await expect
		.poll(async () => (await last()).selected)
		.toEqual({ words: 9, chars: 17, blocks: 3 });
	await rich(page, 2).click();
	await expect.poll(async () => (await last()).selected).toBeNull();
	await page.keyboard.press("End");
	await page.keyboard.type("了");
	await expect.poll(async () => (await last()).words).toBe(10);
	// In the source.
	await run(page, (w) => w.a.setMode("source"));
	const source = page.locator(".fo-md-source textarea");
	await source.click();
	await page.keyboard.press(`${MOD}+a`);
	await expect
		.poll(async () => (await last()).selected?.words ?? 0)
		.toBeGreaterThanOrEqual(10);
	// Not told any more.
	const told = await run(page, (w) => {
		w.off();
		return w.told.length;
	});
	await run(page, (w) => w.a.setMarkdown("one"));
	await page.waitForTimeout(700);
	expect(await run(page, (w) => w.told.length)).toBe(told);
});

test("a host lists the shortcuts, only those that do something", async ({
	page,
}) => {
	await open(page, "a\n", `{ modes: ["wysiwyg"] }`);
	const labels = () =>
		run(page, (w) =>
			w.a
				.getShortcuts()
				.flatMap((group: { items: Array<{ label: string }> }) =>
					group.items.map(({ label }) => label),
				),
		);
	const one = await labels();
	expect(one).toEqual(expect.arrayContaining(["粗体", "查找", "快捷键", "下一格、上一格"]));
	expect(one).not.toContain("切换模式");
	expect(one).not.toContain("立即保存");
	await run(page, (w) =>
		w.a.update({ modes: ["wysiwyg", "source"], onSave: () => {} }),
	);
	expect(await labels()).toEqual(
		expect.arrayContaining(["切换模式", "立即保存"]),
	);
});

test("a host gets the files that are downloaded", async ({ page }) => {
	await open(page, "# 一/二\n\n**粗**\n");
	const files = await page.evaluate(() => {
		// biome-ignore lint/suspicious/noExplicitAny: the page's globals
		const { a } = window as any;
		return Promise.all(
			["md", "html"].map(async (format) => {
				const file: File = a.getFile(format);
				return { name: file.name, type: file.type, text: await file.text() };
			}),
		);
	});
	expect(files[0]).toEqual({
		name: "一 二.md",
		type: "text/markdown;charset=utf-8",
		text: "# 一/二\n\n**粗**\n",
	});
	expect(files[1].name).toBe("一 二.html");
	expect(files[1].text).toContain('<html lang="zh">');
	expect(files[1].text).toContain("<strong>粗</strong>");
});

test("typewriter scrolling keeps the line for Enter and the arrow keys, not for a click", async ({
	page,
}) => {
	const text = Array.from({ length: 60 }, (_, i) => `line ${i}`).join("\n\n");
	await open(page, text, "{ settings: { typewriter: true } }");
	const line = () =>
		page.evaluate(() => {
			const box = document.activeElement?.getBoundingClientRect();
			const scroller = document
				.querySelector(".fo-editor-scroller")
				?.getBoundingClientRect();
			if (!box || !scroller) return Number.NaN;
			return (box.top - scroller.top) / scroller.height;
		});
	await page.evaluate(() => {
		const scroller = document.querySelector(".fo-editor-scroller");
		if (scroller) scroller.scrollTop = 800;
	});
	const target = page
		.locator(".fo-blocks [data-rich]")
		.filter({ hasText: /^line 30$/ });
	await target.scrollIntoViewIfNeeded();
	await target.click();
	const before = await line();
	await page.waitForTimeout(100);
	expect(await line()).toBeCloseTo(before, 2);
	const kept = expect.poll(line);
	await page.keyboard.press("ArrowDown");
	await kept.toBeGreaterThan(0.36);
	for (let i = 0; i < 3; i++) await page.keyboard.press("Enter");
	await expect.poll(line).toBeGreaterThan(0.36);
	await expect.poll(line).toBeLessThan(0.46);
});

test("a picture in the source is its size, and all of it stays", async ({
	page,
}) => {
	const payload = "iVBORw0KGgo".repeat(30_000);
	const text = `one\n\n![图](data:image/png;base64,${payload})\n\ntwo\n`;
	await open(page, text);
	await run(page, (w) => w.a.setMode("source"));
	const content = page.locator(".fo-md-source .cm-content");
	await expect(content).toBeVisible();
	await expect(page.locator(".fo-source-fold")).toHaveCount(1);
	expect((await content.innerText()).length).toBeLessThan(300);
	// The caret steps over it.
	await page.locator(".cm-line", { hasText: "图" }).click();
	await page.keyboard.press("End");
	await page.keyboard.press("ArrowLeft");
	await page.keyboard.press("ArrowLeft");
	await page.keyboard.type("x");
	const next = await markdown(page);
	expect(next.includes(payload)).toBe(true);
	// Not printed in full where it fails.
	expect(next.length - next.indexOf("x")).toBe(
		text.length + 1 - text.indexOf(payload),
	);
	await run(page, (w) => w.a.undo());
	expect((await markdown(page)) === text).toBe(true);
	// Deleted, it goes in one piece.
	await page.locator(".cm-line", { hasText: "图" }).click();
	await page.keyboard.press("End");
	await page.keyboard.press("ArrowLeft");
	await page.keyboard.press("Backspace");
	expect(await markdown(page)).toContain("![图](data:image/png;base64,)");
});

test("the handle is beside the first line, or the middle of what is no text", async ({
	page,
}) => {
	const image = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="240"><rect width="300" height="240"/></svg>')}`;
	await open(
		page,
		`# one\n\n## two\n\n### three\n\n#### four\n\nfive\n\n<span style="font-size:48px">six</span>\n\nsmall <span style="font-size:48px">big</span>\n\n- [ ] seven\n\n> [!NOTE]\n> eight\n\n![](${image})\n\n| a | b |\n| --- | --- |\n| c | d |\n| e | f |\n\n---\n\nend\n`,
	);
	const blocks = page.locator(".fo-blocks > .fo-blk");
	const count = await blocks.count();
	const off: Record<string, number> = {};
	for (let i = 0; i < count; i++) {
		const block = blocks.nth(i);
		await block.scrollIntoViewIfNeeded();
		await block.hover();
		const [name, away] = await block.evaluate((el) => {
			const middle = (box?: DOMRect) =>
				box ? box.top + box.height / 2 : Number.NaN;
			const grip = middle(el.querySelector(".fo-grip")?.getBoundingClientRect());
			const text = el.querySelector(".fo-tb > [data-rich]");
			if (!text)
				return [el.className, grip - middle(el.getBoundingClientRect())];
			const range = document.createRange();
			range.selectNodeContents(text);
			// The tallest letters are what the line is as high as.
			const rects = [...range.getClientRects()].sort(
				(a, b) => b.height - a.height,
			);
			return [el.textContent ?? "", grip - middle(rects[0])];
		});
		off[`${i} ${name}`] = Math.round(Math.abs(Number(away)));
	}
	expect(count).toBeGreaterThan(12);
	expect(Object.entries(off).filter(([, away]) => !(away <= 2))).toEqual([]);
});

test("the handle glides from block to block, and can be pressed at once", async ({
	page,
}) => {
	await page.addInitScript(() => {
		const moves: string[] = [];
		Object.assign(window, { moves });
		const animate = Element.prototype.animate;
		Element.prototype.animate = function (frames, options) {
			const [first] = frames as Keyframe[];
			if (first?.transform && this.matches(".fo-grip > svg"))
				moves.push(String(first.transform));
			return animate.call(this, frames, options);
		};
	});
	await open(page, "one\n\ntwo\n\nthree\n\n---\n\nfour\n");
	const blocks = page.locator(".fo-blocks > .fo-blk");
	const grip = (i: number) => blocks.nth(i).locator(".fo-grip");
	const y = async (i: number) => (await grip(i).boundingBox())?.y ?? Number.NaN;
	const moves = () => run(page, (w) => w.moves as string[]);
	const shown = () =>
		blocks.evaluateAll((all) =>
			all.flatMap((el, i) =>
				getComputedStyle(el.querySelector(".fo-blk-gutter") as Element)
					.opacity === "0"
					? []
					: [i],
			),
		);
	// The first one has nowhere to come from.
	await blocks.nth(0).hover();
	await expect.poll(shown).toEqual([0]);
	expect(await moves()).toEqual([]);
	await blocks.nth(1).hover();
	const away = (await y(0)) - (await y(1));
	expect(away).toBeLessThan(-10);
	await expect.poll(moves).toHaveLength(1);
	const [, down] = /, (.+)px\)/.exec((await moves())[0]) ?? [];
	expect(Number(down)).toBeCloseTo(away, 0);
	await expect.poll(shown).toEqual([1]);
	// To a block without text and back.
	await blocks.nth(3).hover();
	await blocks.nth(2).hover();
	await expect.poll(moves).toHaveLength(3);
	await expect.poll(shown).toEqual([2]);

	// Pressed, it is the block's own; those of selected blocks stay.
	await grip(2).click();
	await expect(blocks.nth(2)).toHaveClass(/selected/);
	await page.keyboard.press("Escape");
});

test("several selected blocks have one handle, as high as the mouse is", async ({
	page,
}) => {
	const long = "很长的一段。".repeat(60);
	await open(page, `one\n\n${long}\n\n---\n\nfour\n\nfive\n`);
	const blocks = page.locator(".fo-blocks > .fo-blk");
	/** Which handles are seen, and how high their middle is. */
	const seen = () =>
		blocks.evaluateAll((all) =>
			all.flatMap((el, i) => {
				const gutter = el.querySelector(".fo-blk-gutter") as Element;
				if (getComputedStyle(gutter).opacity === "0") return [];
				const { top, height } = (
					gutter.querySelector(".fo-grip") as Element
				).getBoundingClientRect();
				return [[i, Math.round(top + height / 2)]];
			}),
		);
	const box = async (i: number) => {
		const found = await blocks.nth(i).boundingBox();
		if (!found) throw new Error("no block");
		return found;
	};
	await blocks.nth(0).locator("[data-rich]").click();
	await page.keyboard.press("ControlOrMeta+a");
	await page.keyboard.press("ControlOrMeta+a");
	await expect(page.locator(".fo-blk.selected")).toHaveCount(5);
	// At once, without the mouse being moved.
	await expect.poll(async () => (await seen()).map(([i]) => i)).toEqual([0]);

	// Along a long paragraph, not only beside its first line.
	const second = await box(1);
	for (const part of [0.3, 0.8]) {
		const y = Math.round(second.y + second.height * part);
		await page.mouse.move(second.x + 200, y);
		await expect.poll(seen).toEqual([[1, y]]);
	}
	// In the margin beside the text, and beside a block without text.
	const third = await box(2);
	const middle = Math.round(third.y + third.height / 2);
	await page.mouse.move(third.x - 60, middle);
	await expect.poll(seen).toEqual([[2, middle]]);

	// Between two blocks.
	const between = Math.round((second.y + second.height + third.y) / 2);
	await page.mouse.move(third.x + 200, between);
	await expect.poll(async () => (await seen()).map(([, y]) => y)).toEqual([
		between,
	]);

	// Down over the handle itself: it does not hold on to its block.
	const grip = await blocks.nth(2).locator(".fo-grip").boundingBox();
	const x = (grip?.x ?? 0) + 8;
	const fourth = await box(3);
	const y = Math.round(fourth.y + fourth.height / 2);
	await page.mouse.move(x, middle);
	await page.mouse.move(x, y, { steps: 12 });
	await expect.poll(seen).toEqual([[3, y]]);

	// Pressed, it is for them all, and waits there while the menu is open.
	await page.mouse.down();
	await page.mouse.up();
	await expect(page.locator(".fo-block-menu")).toBeVisible();
	await expect(page.locator(".fo-blk.selected")).toHaveCount(5);
	await page.mouse.move(second.x + 700, second.y + 20);
	expect(await seen()).toEqual([[3, y]]);
	await page.keyboard.press("Escape");

	// A block that is not selected has its own, and only that is seen.
	await blocks.nth(0).hover();
	await blocks.nth(0).locator(".fo-grip").click();
	await page.keyboard.press("Escape");
	await blocks.nth(0).locator("[data-rich]").click();
	await page.keyboard.press("Escape");
	await page.keyboard.press("Shift+ArrowDown");
	await expect(page.locator(".fo-blk.selected")).toHaveCount(2);
	await blocks.nth(4).hover();
	await expect.poll(async () => (await seen()).map(([i]) => i)).toEqual([4]);
	await blocks.nth(1).hover();
	await expect.poll(async () => (await seen()).map(([i]) => i)).toEqual([1]);
	// One block again: beside its first line, as ever.
	await blocks.nth(1).locator("[data-rich]").click();
	await page.keyboard.press("Escape");
	await expect(page.locator(".fo-blk.selected")).toHaveCount(1);
	const [[at, height]] = await seen();
	expect(at).toBe(1);
	expect(height).toBeLessThan((await box(1)).y + 40);
});

test("the handle does not travel where less motion is asked for", async ({
	page,
}) => {
	await page.emulateMedia({ reducedMotion: "reduce" });
	await open(page, "one\n\ntwo\n");
	const blocks = page.locator(".fo-blocks > .fo-blk");
	await blocks.nth(0).hover();
	await blocks.nth(1).hover();
	expect(
		await blocks
			.nth(1)
			.locator(".fo-grip > svg")
			.evaluate((el) => el.getAnimations().length),
	).toBe(0);
});

test("the handle of a block taller than the window stays in view", async ({
	page,
}) => {
	const code = Array.from({ length: 200 }, (_, i) => `line ${i}`).join("\n");
	await open(page, `one\n\n\`\`\`\n${code}\n\`\`\`\n\ntwo\n`);
	const height = page.viewportSize()?.height ?? 0;
	const block = page.locator(".fo-blk-code");
	for (const top of [100, 1500, 100_000]) {
		await page.locator(".fo-editor-scroller").evaluate((el, to) => {
			el.scrollTop = to;
		}, top);
		await page.mouse.move(640, 300);
		const grip = await block.locator(".fo-grip").boundingBox();
		expect(grip?.y ?? -1).toBeGreaterThan(0);
		expect((grip?.y ?? 0) + (grip?.height ?? 0)).toBeLessThan(height);
	}
});

test("a callout asks which kind it is to be", async ({ page }) => {
	await open(page, "one\n\ntwo\n", `{ toolbar: ["insert"] }`);
	const items = page.locator(".fo-slash-menu .fo-menu-item");
	await rich(page).click();
	await page.keyboard.press("End");
	await page.keyboard.press("Enter");
	await page.keyboard.type("/提示");
	await page.keyboard.press("Enter");
	await expect(items).toHaveText(["说明", "技巧", "警告", "危险"]);
	// Back, and in again.
	await page.locator(".fo-slash-menu .fo-menu-back").click();
	await expect(items.first()).toContainText("提示框");
	await page.keyboard.press("Enter");
	await page.keyboard.press("ArrowDown");
	await page.keyboard.press("ArrowDown");
	await page.keyboard.press("Enter");
	await page.keyboard.type("careful");
	expect(await markdown(page)).toContain("> [!WARNING]\n> careful");

	// By its name it needs no question.
	await page.keyboard.press("Enter");
	await page.keyboard.type("/危险");
	await page.keyboard.press("Enter");
	await page.keyboard.type("stop");
	expect(await markdown(page)).toContain("> [!CAUTION]\n> stop");

	await page.locator(".fo-insert-btn").click();
	const menu = page.locator(".fo-insert-menu");
	await menu.getByText("提示框").click();
	await expect(menu.locator(".fo-menu-item")).toHaveText([
		"说明",
		"技巧",
		"警告",
		"危险",
	]);
	await menu.getByText("技巧").click();
	await expect(menu).toHaveCount(0);
	await page.keyboard.type("nice");
	expect(await markdown(page)).toContain("> [!TIP]\n> nice");
});

test("another view opens where one was", async ({ page }) => {
	const section = (n: number) =>
		`## Part ${n}\n\n${"some words of it ".repeat(20)}\n\n- a\n- b\n`;
	await open(
		page,
		`# T\n\n${Array.from({ length: 20 }, (_, i) => section(i)).join("\n")}`,
	);
	/** Which part is at the top. */
	const top = () =>
		page.evaluate(() => {
			const scroller = [
				...document.querySelectorAll<HTMLElement>(
					".fo-editor-scroller, .fo-source-scroller",
				),
			].map((el) => {
				const edge = el.getBoundingClientRect().top;
				const all = [
					...el.querySelectorAll("h2, .h2, .fo-ln, .cm-line"),
				].filter((each) => /Part \d+/.test(each.textContent ?? ""));
				const passed = all.filter(
					(each) => each.getBoundingClientRect().top <= edge + 8,
				);
				return Number(/Part (\d+)/.exec(passed.at(-1)?.textContent ?? "")?.[1]);
			});
			return scroller;
		});
	await page.locator(".fo-editor-scroller").evaluate((el) => {
		el.scrollTop = el.scrollHeight / 2;
	});
	await page.waitForTimeout(100);
	const [start] = await top();
	expect(start).toBeGreaterThan(5);
	for (const mode of ["source", "split", "preview", "wysiwyg"]) {
		await page.evaluate((next) => {
			// biome-ignore lint/suspicious/noExplicitAny: the page's globals
			(window as any).a.setMode(next);
		}, mode);
		await page.waitForTimeout(400);
		for (const part of await top())
			expect(Math.abs(part - start), `${mode}: ${part}, was ${start}`).toBeLessThan(
				2,
			);
	}
});

test("the size of code is one variable, in every view", async ({ page }) => {
	await open(page, "text\n\n```js\nlet a;\n```\n");
	await page.addStyleTag({ content: ".folio { --fo-code-size: 20px }" });
	const size = (selector: string) =>
		page
			.locator(selector)
			.first()
			.evaluate((el) => getComputedStyle(el).fontSize);
	expect(await size(".fo-code-block textarea")).toBe("20px");
	expect(await size(".fo-code-lang")).toBe("12px");
	await run(page, (w) => w.a.setMode("preview"));
	expect(await size(".fo-preview pre code")).toBe("20px");
});

test("⌘⌥ and a digit is a heading, also where ⌥ writes another character", async ({
	page,
}) => {
	await open(page, "one\n");
	await rich(page).click();
	await rich(page).evaluate((el) =>
		el.dispatchEvent(
			new KeyboardEvent("keydown", {
				key: "£",
				code: "Digit3",
				metaKey: true,
				altKey: true,
				bubbles: true,
				cancelable: true,
			}),
		),
	);
	expect(await markdown(page)).toBe("### one\n");
});

test.describe("behind inline code", () => {
	/** Where the caret is drawn, against the end of the code. */
	const beyond = (page: Page) =>
		page.evaluate(() => {
			const range = getSelection()?.getRangeAt(0);
			const code = document.querySelector(".fo-blocks code");
			if (!range || !code) throw new Error("no caret, or no code");
			return range.getBoundingClientRect().left - code.getBoundingClientRect().right;
		});

	test("the caret is outside at once, and so is what is typed", async ({
		page,
	}) => {
		await open(page, "x\n");
		await rich(page).click();
		await page.keyboard.press(`${MOD}+a`);
		await page.keyboard.type("run `a b`");
		await expect(rich(page).locator("code")).toHaveText("a b");
		expect(await beyond(page)).toBeGreaterThan(-1);
		// Nothing of that is in the document.
		expect(await markdown(page)).toBe("run `a b`\n");
		await page.keyboard.type(" now");
		expect(await markdown(page)).toBe("run `a b` now\n");
		await expect(rich(page).locator("[data-fo-edge]")).toHaveCount(0);
		expect(await rich(page).evaluate((el) => el.textContent)).toBe("run a b now");
	});

	test("also in the middle of a line, and after a deleted letter", async ({
		page,
	}) => {
		await open(page, "ab cd\n");
		await rich(page).click();
		await page.keyboard.press("Home");
		for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight");
		await page.keyboard.type("`x👍🏽`");
		expect(await beyond(page)).toBeGreaterThan(-1);
		await page.keyboard.press("Backspace");
		expect(await markdown(page)).toBe("ab `x`cd\n");
		await page.keyboard.type("y ");
		expect(await markdown(page)).toBe("ab `x`y cd\n");
	});

	test("every other way on goes by the text", async ({ page }) => {
		await open(page, "x\n\nlast\n");
		const begin = async () => {
			await rich(page).click();
			await page.keyboard.press("End");
			await page.keyboard.press("Shift+Home");
			await page.keyboard.type("a `bc`");
			expect(await beyond(page)).toBeGreaterThan(-1);
		};
		await begin();
		await page.keyboard.press("ArrowLeft");
		await page.keyboard.type("-");
		expect(await markdown(page)).toBe("a `b-c`\n\nlast\n");
		await begin();
		await rich(page, 1).click();
		await expect(rich(page).locator("[data-fo-edge]")).toHaveCount(0);
		expect(await markdown(page)).toBe("a `bc`\n\nlast\n");
		await begin();
		await page.keyboard.press("Enter");
		await page.keyboard.type("next");
		expect(await markdown(page)).toBe("a `bc`\n\nnext\n\nlast\n");
		await page.keyboard.press(`${MOD}+z`);
		expect(await markdown(page)).not.toContain("\u200b");
	});

	test("what is composed there is no code", async ({ page, browserName }) => {
		test.skip(browserName !== "chromium", "only its protocol composes");
		await open(page, "x\n");
		await rich(page).click();
		await page.keyboard.press(`${MOD}+a`);
		await page.keyboard.type("`x`");
		const client = await page.context().newCDPSession(page);
		await client.send("Input.imeSetComposition", { text: "ni", selectionStart: 2, selectionEnd: 2 });
		await client.send("Input.insertText", { text: "你好" });
		await expect.poll(() => markdown(page)).toBe("`x`你好\n");
	});
});
