import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";

/*
 * `editor.measure()`: where words are, for who cannot see the page. What it says
 * has to be where the editor shows them.
 */

const dist = new URL("../packages/folio/dist/", import.meta.url);
const SVG =
	'<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="#f80"/></svg>';

async function open(page: Page, value: string, options = "{}") {
	page.on("pageerror", (error) => {
		throw error;
	});
	await page.route("http://folio.test/**", (route) => {
		const name = new URL(route.request().url()).pathname.slice(1);
		if (!name)
			return route.fulfill({
				contentType: "text/html",
				body: `<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body style="margin:0"><div id="a" style="height:100vh"></div><script type="module">
import { createEditor } from "/folio.standalone.js";
window.a = createEditor("#a", { locale: "zh", versions: false, defaultValue: ${JSON.stringify(value)}, ...(${options}) });
</script></body></html>`,
			});
		return route.fulfill({
			contentType: name.endsWith(".svg")
				? "image/svg+xml"
				: name.endsWith(".css")
					? "text/css"
					: "text/javascript",
			body: name.endsWith(".svg") ? SVG : readFileSync(new URL(name, dist)),
		});
	});
	await page.goto("http://folio.test/");
	await page.locator(".fo-blk").first().waitFor();
}

interface Box {
	x: number;
	y: number;
	w: number;
	h: number;
}
interface Editor {
	getBlocks(): { id: string; type: string; content?: { text: string }[] }[];
	setMode(mode: string): void;
	measure(options?: object): Promise<{
		width: number;
		blocks: { id: string; box: Box; line: number; text: string }[];
		find(near: object): { box: Box; lines: Box[] } | string;
		map(): string;
	}>;
}
type Window = { a: Editor };

/** Of these words: as it is told, and as they are in the editor, from the top of their block. */
const both = (page: Page, words: string) =>
	page.evaluate(async (words) => {
		const { a } = window as unknown as Window;
		const layout = await a.measure();
		const row = [...document.querySelectorAll<HTMLElement>(".fo-blk")].find(
			(each) => each.textContent?.includes(words),
		);
		const block = row?.dataset.blockId ?? "";
		const told = layout.find({ block, text: words });
		if (!row || typeof told === "string") throw new Error(String(told));
		const range = document.createRange();
		const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
		let from = 0;
		while (walker.nextNode()) {
			const at = walker.currentNode.textContent?.indexOf(words) ?? -1;
			if (at < 0) continue;
			range.setStart(walker.currentNode, at);
			range.setEnd(walker.currentNode, at + words.length);
			from = 1;
			break;
		}
		if (!from) throw new Error("not in one piece");
		const list = document.querySelector(".fo-blocks") as HTMLElement;
		const frame = list.getBoundingClientRect();
		const unit = frame.width / 100;
		const rect = range.getBoundingClientRect();
		const { line = 0 } = layout.blocks.find(({ id }) => id === block) ?? {};
		return {
			told: { ...told.box, y: told.box.y - line },
			seen: {
				x: (rect.left - frame.left) / unit,
				y: (rect.top - row.getBoundingClientRect().top) / unit,
				w: rect.width / unit,
				h: rect.height / unit,
			},
			lines: [told.lines.length, range.getClientRects().length],
			width: [layout.width, frame.width],
		};
	}, words);

const LONG =
	"开头是一段很长的文字，写到这里还没有写完，所以会换到下一行去，再接着写一些别的东西，直到第三行才停下来，这样就能看出换行的地方对不对。The quick brown fox jumps over the lazy dog, and it does so twice for good measure.";
const DOCUMENT = `# 标题在这里

${LONG}

- 第一项
  - 里面的一项
  - 里面的另一项

1. 数一
2. 数二

> 引用的一句话

普通的 **粗体字** 和别的

- [ ] 待办的事

| 甲 | 乙 |
| --- | --- |
| 周五之前 | 交 |

最后一段
`;

for (const width of [1280, 390])
	test(`words are where the editor shows them, ${width} wide`, async ({
		page,
	}) => {
		await page.setViewportSize({ width, height: 800 });
		await open(page, DOCUMENT);
		for (const words of [
			"标题在这里",
			"还没有写完",
			"第三行",
			"lazy dog",
			"里面的另一项",
			"数二",
			"引用的",
			"粗体字",
			"待办的事",
			"周五之前",
			"最后一段",
		]) {
			const { told, seen, lines, width: wide } = await both(page, words);
			expect(wide[0]).toBeCloseTo(wide[1], 0);
			expect(lines[0], words).toBe(lines[1]);
			// Over two lines the browser counts the space at the end of the first.
			if (lines[0] > 1) continue;
			const near = 500 / wide[1];
			for (const side of ["x", "y", "w"] as const)
				expect(Math.abs(told[side] - seen[side]), `${words} ${side}`).toBeLessThan(
					side === "y" ? near * 2 : near,
				);
		}
	});

test("it is unseen, and works for what is not on the page", async ({ page }) => {
	await open(
		page,
		`${Array.from({ length: 1500 }, (_, i) => `第 ${i} 段。`).join("\n\n")}\n\n![](/a.svg)`,
	);
	const said = await page.evaluate(async () => {
		const { a } = window as unknown as Window;
		const all = a.getBlocks();
		const { id } = all[1200];
		const image = all[all.length - 1].id;
		const before = document.querySelectorAll("*").length;
		const layout = await a.measure({ around: [id, image] });
		const after = document.querySelectorAll("*").length;
		a.setMode("source");
		await new Promise((done) => setTimeout(done, 300));
		const other = await a.measure({
			blocks: [{ id: "new", type: "paragraph", props: {}, content: [{ text: "还没有的一段" }] }],
			width: 343,
		});
		return {
			grown: after - before,
			count: layout.blocks.length,
			text: layout.blocks.find((each) => each.id === id)?.text,
			picture: layout.blocks[layout.blocks.length - 1].box,
			other: [other.width, other.map()],
		};
	});
	expect(said.grown).toBe(0);
	expect(said.count).toBe(20);
	expect(said.text).toBe("第 1200 段。");
	// Twice as wide as high, though nobody has seen it yet.
	expect(said.picture.h).toBeGreaterThan(20);
	expect(said.other[0]).toBe(343);
	expect(said.other[1]).toMatch(/^\[new\] paragraph, x 1–\d+, y .*还没有的一段/);
});
