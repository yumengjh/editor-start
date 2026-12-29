import { readFileSync } from "node:fs";
import { devices, expect, type Page, test } from "@playwright/test";

/*
 * What plugins show at places in the text (packages/folio/src/annotate.ts):
 * reading what is selected, drawing words and numbers, cards beside the text
 * and at the bottom, and pointing at things.
 */

const dist = new URL("../packages/folio/dist/", import.meta.url);
const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];

const TEXT = `# Plan

The first sentence. The second one is longer than the first. The third.

Another paragraph here.

| a | b |
| - | - |
| one | two |
| three | four |

\`\`\`js
const a = 1;
const b = 2;
\`\`\`

Last words.
`;

async function open(page: Page, value = TEXT, options = "{}") {
	await page.route("http://folio.test/**", (route) => {
		const file = new URL(route.request().url()).pathname.slice(1);
		if (!file)
			return route.fulfill({
				contentType: "text/html",
				body: `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body style="margin:0"><div id="a" style="height:100vh"></div><script type="module">
import { createEditor } from "/folio.standalone.js";
window.a = createEditor("#a", { versions: false, settings: { outline: false, width: "narrow" }, defaultValue: ${JSON.stringify(value)}, ...(${options}) });
window.ids = () => window.a.getBlocks().map((b) => b.id);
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
const run = <T>(page: Page, fn: (w: any, arg?: any) => T, arg?: unknown) =>
	page.evaluate(`(${fn.toString()})(window, ${JSON.stringify(arg)})`) as Promise<T>;
const rich = (page: Page, index: number) =>
	page.locator(".fo-blocks > .fo-blk > .fo-blk-body > .fo-tb > [data-rich]").nth(index);
const badge = (page: Page, label: string) =>
	page.locator(".fo-annotations > button", { hasText: label });

/** A card with a field, as a plugin would draw it; says how often it was drawn. */
const annotate = (page: Page, more = {}) =>
	run(
		page,
		(w, more) => {
			const ids = w.ids();
			w.said ??= "";
			w.drawn ??= 0;
			w.a.annotate("demo", [
				{
					id: "one",
					label: "1",
					title: "Mark 1",
					places: [{ kind: "text", block: ids[1], from: 20, to: 60 }],
					current: true,
					onOpen: () => {
						w.opened = (w.opened ?? 0) + 1;
					},
					card: {
						render(el: HTMLElement, { where }: { where: string }) {
							w.drawn++;
							const field = document.createElement("textarea");
							field.value = w.said;
							field.oninput = () => {
								w.said = field.value;
							};
							el.append(where, field);
							return {
								update: () => {
									w.updated = (w.updated ?? 0) + 1;
								},
								destroy: () => {
									w.drawn--;
								},
							};
						},
					},
					...more,
				},
			]);
		},
		more,
	);
const painted = (page: Page, look: string) =>
	run(
		page,
		(_, look) =>
			// biome-ignore lint/suspicious/noExplicitAny: not in every TypeScript's DOM
			[...((CSS as any).highlights.get(`fo-annotation-${look}`) ?? [])].map(String),
		look,
	);

test("getRange tells what is selected, however it was", async ({ page }) => {
	await open(page);
	const range = () => run(page, (w) => w.a.getRange());
	expect(await range()).toBeNull();
	const ids = await run(page, (w) => w.ids() as string[]);
	await rich(page, 1).click();
	await page.keyboard.press("Home");
	for (let i = 0; i < 3; i++) await page.keyboard.press("Shift+ArrowRight");
	expect((await range()).places).toEqual([
		{ kind: "text", block: ids[1], from: 0, to: 3 },
	]);
	expect((await range()).rect.width).toBeGreaterThan(5);
	await run(page, (w) => {
		const ids = w.ids();
		w.a.setSelection({
			kind: "text",
			anchor: { blockId: ids[1], offset: 4 },
			focus: { blockId: ids[2], offset: 7 },
		});
	});
	const across = (await range()).places;
	expect(across).toHaveLength(2);
	expect(across[0]).toMatchObject({ block: ids[1], from: 4 });
	expect(across[1]).toMatchObject({ block: ids[2], from: 0, to: 7 });
	await run(page, (w) =>
		w.a.setSelection({ kind: "blocks", anchor: w.ids()[2], focus: w.ids()[3] }),
	);
	expect((await range()).places).toEqual([
		{ kind: "block", block: ids[2] },
		{ kind: "block", block: ids[3] },
	]);
	await run(page, (w) => w.a.setSelection(null));
	await page.locator('[data-cell="1:1"] [data-rich]').click();
	await page.keyboard.press("Home");
	await page.keyboard.press("Shift+ArrowRight");
	expect((await range()).places).toEqual([
		{ kind: "cells", block: ids[3], from: [1, 1], to: [1, 1] },
	]);
});

test("words are drawn, and the number and the card move nothing", async ({ page }) => {
	await page.setViewportSize({ width: 1300, height: 900 });
	await open(page);
	const before = await page.locator(".fo-blocks").innerHTML();
	const box = await rich(page, 3).boundingBox();
	await annotate(page);
	await expect(badge(page, "1")).toBeVisible();
	const card = page.locator(".fo-review-beside .fo-annotation-card");
	await expect(card).toContainText("beside");
	expect(await painted(page, "current")).toEqual([
		"The second one is longer than the first.",
	]);
	expect(await page.locator(".fo-blocks").innerHTML()).toBe(before);
	expect(await rich(page, 3).boundingBox()).toEqual(box);
	expect(await run(page, (w) => w.a.getMarkdown())).toContain("The second one");
	// The card stands beside its words, to the right of the text.
	const words = await rich(page, 1).boundingBox();
	const at = await card.boundingBox();
	expect(at?.x).toBeGreaterThan((words?.x ?? 0) + (words?.width ?? 0));
	await badge(page, "1").click();
	expect(await run(page, (w) => w.opened)).toBe(1);
	await run(page, (w) => w.a.annotate("demo", []));
	await expect(page.locator(".fo-annotations")).toHaveCount(0);
	expect(await painted(page, "current")).toEqual([]);
});

test("what one writes in a card stays there while others come and go", async ({ page }) => {
	await page.setViewportSize({ width: 1300, height: 900 });
	await open(page);
	await annotate(page);
	const field = page.locator(".fo-annotation-card textarea");
	await field.click();
	await page.keyboard.type("half a");
	const markdown = await run(page, (w) => w.a.getMarkdown());
	await annotate(page);
	// Changes that are proposed meanwhile share the column.
	await run(page, (w) => {
		const block = w.a.getBlocks()[2];
		const after = { ...block, content: [{ text: "Quite another paragraph." }] };
		return w.a.review.show([
			{ id: "s", by: "AI", changes: [{ id: "c", why: "shorter", before: block, after }] },
		]);
	});
	await expect(page.locator(".fo-review-beside .fo-review-card")).toHaveCount(2);
	await expect(field).toBeFocused();
	await page.keyboard.type(" word");
	await run(page, (w) => w.a.review.close());
	await expect(page.locator(".fo-review-beside .fo-review-card")).toHaveCount(1);
	await expect(field).toBeFocused();
	await page.keyboard.press("Backspace");
	await expect(field).toHaveValue("half a wor");
	expect(await run(page, (w) => [w.drawn, w.said])).toEqual([1, "half a wor"]);
	expect(await run(page, (w) => w.a.getMarkdown())).toBe(markdown);
});

test("cards make way for one another, and can be dragged but not by a field", async ({ page }) => {
	await page.setViewportSize({ width: 1300, height: 900 });
	await open(page);
	await run(page, (w) => {
		const block = w.ids()[1];
		const card = (words: string) => ({
			render: (el: HTMLElement) => {
				el.innerHTML = `<p>${words}</p><p>…</p><p>…</p><textarea></textarea>`;
			},
		});
		w.a.annotate("demo", [
			{ id: "a", label: "1", places: [{ kind: "text", block, from: 0, to: 5 }], card: card("one"), current: true },
			{ id: "b", label: "2", places: [{ kind: "text", block, from: 6, to: 12 }], card: card("two") },
		]);
	});
	const cards = page.locator(".fo-annotation-card");
	await expect(cards).toHaveCount(2);
	await expect
		.poll(async () => {
			const [a, b] = [await cards.nth(0).boundingBox(), await cards.nth(1).boundingBox()];
			return (b?.y ?? 0) - (a?.y ?? 0) - (a?.height ?? 0);
		})
		.toBeGreaterThanOrEqual(7);
	const numbers = page.locator(".fo-annotations > button");
	const [a, b] = [await numbers.nth(0).boundingBox(), await numbers.nth(1).boundingBox()];
	// Each is at the end of its words, not in the margin, and above the letters.
	const ends = await page.evaluate(() => {
		const text = document.querySelectorAll(".fo-blocks [data-rich]")[1].firstChild as Text;
		return [5, 12].map((to) => {
			const range = document.createRange();
			range.setStart(text, to - 1);
			range.setEnd(text, to);
			const { right, top } = range.getBoundingClientRect();
			return { right, top };
		});
	});
	for (const [i, box] of [a, b].entries()) {
		expect(Math.abs((box?.x ?? 0) - ends[i].right)).toBeLessThanOrEqual(6);
		expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(ends[i].top + 6);
	}
	const cell = page.locator('[data-cell="1:1"]');
	await run(page, (w) => {
		// biome-ignore lint/suspicious/noExplicitAny: as it is
		const block = w.a.getBlocks().find((b: any) => b.type === "table").id;
		w.a.annotate("cells", [{ id: "c", label: "9", places: [{ kind: "cells", block, from: [1, 1], to: [1, 1] }] }]);
	});
	const nine = await badge(page, "9").boundingBox();
	expect((nine?.x ?? 0) - ((await cell.boundingBox())?.x ?? 0)).toBeLessThan(80);
	// By itself only the current one has a line.
	const lines = page.locator(".fo-review-ties path.is-annotation");
	await expect(lines.nth(0)).toHaveCSS("stroke-opacity", "0.6");
	await expect(lines.nth(1)).toHaveCSS("stroke-opacity", "0");
	const from = await cards.nth(0).boundingBox();
	const press = async (selector: string) => {
		const box = await cards.nth(0).locator(selector).first().boundingBox();
		await page.mouse.move((box?.x ?? 0) + 8, (box?.y ?? 0) + 8);
		await page.mouse.down();
		await page.mouse.move((box?.x ?? 0) - 40, (box?.y ?? 0) + 60, { steps: 5 });
		await page.mouse.up();
	};
	await press("textarea");
	expect((await cards.nth(0).boundingBox())?.x).toBe(from?.x);
	await press("p");
	await expect
		.poll(async () => (await cards.nth(0).boundingBox())?.x)
		.toBeLessThan((from?.x ?? 0) - 30);
});

test("pointing writes nothing, and says what is there", async ({ page }) => {
	await open(page);
	const before = await run(page, (w) => w.a.getMarkdown());
	await run(page, (w) => {
		w.points = [];
		w.a.pick({
			onPoint: (place: unknown) => w.points.push(place),
			onSelect: (range: { places: unknown[] }) => w.points.push(range.places),
			onLeave: () => {
				w.points.push("left");
				w.a.pick(null);
			},
		});
	});
	await expect(page.locator("[data-picking]")).toHaveCount(1);
	const ids = await run(page, (w) => w.ids() as string[]);
	const taken = () => run(page, (w) => w.points.splice(0));
	await rich(page, 1).click({ position: { x: 60, y: 10 } });
	const [point] = await taken();
	expect(point).toMatchObject({ kind: "text", block: ids[1] });
	expect(point.from).toBe(point.to);
	expect(point.from).toBeGreaterThan(2);
	await page.keyboard.type("nothing");
	await page.keyboard.press("Enter");
	await page.locator('[data-cell="2:0"]').click();
	expect(await taken()).toEqual([
		{ kind: "cells", block: ids[3], from: [2, 0], to: [2, 0] },
	]);
	await page.locator(".fo-ln").nth(1).click({ force: true });
	expect(await taken()).toEqual([
		{ kind: "text", block: ids[4], from: 13, to: 25 },
	]);
	// Dragging selects, as ever.
	const box = await rich(page, 2).boundingBox();
	await page.mouse.move((box?.x ?? 0) + 2, (box?.y ?? 0) + 12);
	await page.mouse.down();
	await page.mouse.move((box?.x ?? 0) + 90, (box?.y ?? 0) + 12, { steps: 6 });
	await page.mouse.up();
	await expect.poll(() => run(page, (w) => w.points.length)).toBe(1);
	const [[words, ...more]] = await taken();
	expect(more).toEqual([]);
	expect(words).toMatchObject({ kind: "text", block: ids[2], from: 0 });
	expect(words.to).toBeGreaterThan(4);
	await page.keyboard.press("Escape");
	expect(await taken()).toEqual(["left"]);
	expect(await run(page, (w) => w.a.getMarkdown())).toBe(before);
	await expect(page.locator("[data-picking], [data-quiet]")).toHaveCount(0);
	await rich(page, 3).click();
	await page.keyboard.press("End");
	await page.keyboard.type("!");
	expect(await run(page, (w) => w.a.getMarkdown())).toContain("Last words.!");
});

test("a long document: they are drawn as one gets there", async ({ page }) => {
	const long = Array.from({ length: 900 }, (_, i) => `Paragraph ${i}.`).join("\n\n");
	await open(page, long, "{ virtualize: true }");
	await run(page, (w) =>
		w.a.annotate("demo", [
			{ id: "far", label: "7", places: [{ kind: "text", block: w.ids()[700], from: 0, to: 9 }] },
		]),
	);
	await expect(badge(page, "7")).toBeHidden();
	await run(page, (w) => w.a.scrollToBlock(w.ids()[700]));
	await expect(badge(page, "7")).toBeVisible();
	await expect.poll(() => painted(page, "mark")).toEqual(["Paragraph"]);
});

test.describe("on a phone", () => {
	test.use({ ...phone });
	test("the card is at the bottom, clear of its words, and a tap points", async ({ page }) => {
		await open(page, `${"Before.\n\n".repeat(14)}${TEXT}`, "{ toolbar: false }");
		await run(page, (w) => {
			const block = w.a.getBlocks()[15].id;
			w.a.annotate("demo", [
				{
					id: "one",
					label: "1",
					places: [{ kind: "text", block, from: 0, to: 19 }],
					current: true,
					card: {
						render: (el: HTMLElement, { where }: { where: string }) => {
							el.innerHTML = `<b>${where}</b><textarea rows="4"></textarea>`;
						},
					},
				},
			]);
		});
		const card = page.locator(".fo-annotation-controls .fo-annotation-card");
		await expect(card).toContainText("below");
		await expect
			.poll(async () => {
				const words = await rich(page, 15).boundingBox();
				const at = await card.boundingBox();
				return (at?.y ?? 0) - (words?.y ?? 0);
			})
			.toBeGreaterThan(30);
		await run(page, (w) => {
			w.a.annotate("demo", []);
			w.points = [];
			w.a.pick({
				onPoint: (place: unknown) => w.points.push(place),
				onSelect() {},
				onLeave() {},
			});
		});
		await expect(page.locator("[data-picking]")).toHaveCount(1);
		await rich(page, 15).tap();
		await expect.poll(() => run(page, (w) => w.points.length)).toBe(1);
		// Nothing has the focus, so no keyboard comes up.
		expect(await run(page, () => document.activeElement?.tagName)).toBe("BODY");
	});
});

test.describe("many numbers on a phone", () => {
	test.use(phone);
	test("the page cannot be scrolled sideways, also when they are gone", async ({
		page,
	}) => {
		const line = "The wind is strong by the sea today, and we walk to the light. ";
		await open(page, Array.from({ length: 24 }, (_, i) => line.repeat(1 + (i % 4))).join("\n\n"));
		const mark = (count: number, blocks = 24) =>
			run(
				page,
				(w, [count, blocks]) => {
					const all = w.a.getBlocks().slice(0, blocks);
					w.a.annotate(
						"demo",
						Array.from({ length: count }, (_, i) => {
							const { id, content } = all[i % all.length];
							const from = (i * 5) % (content[0].text.length - 4);
							return {
								id: `m${i}`,
								label: String(i + 1),
								title: `Mark ${i + 1}`,
								places: [{ kind: "text", block: id, from, to: from + 4 }],
							};
						}),
					);
				},
				[count, blocks],
			);
		const over = () =>
			page.locator("[data-scroller]").evaluate((el) => el.scrollWidth - el.clientWidth);
		for (const count of [40, 1200]) {
			await mark(count);
			await expect(page.locator(".fo-annotations > button")).toHaveCount(count);
			await page.waitForTimeout(200);
			expect(await over()).toBe(0);
		}
		// Turned on its side, then upright: none stays where it was.
		await page.setViewportSize({ width: 844, height: 390 });
		await page.waitForTimeout(200);
		expect(await over()).toBe(0);
		await page.setViewportSize({ width: 390, height: 664 });
		await page.waitForTimeout(200);
		expect(await over()).toBe(0);
		// The words of most are deleted, and their numbers only hidden.
		await run(page, (w) => {
			const [first] = w.ids();
			for (const id of w.ids()) if (id !== first) w.a.store.remove?.(id);
		});
		await page.waitForTimeout(200);
		expect(await over()).toBe(0);
	});
});
