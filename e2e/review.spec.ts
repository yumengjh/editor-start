import { readFileSync } from "node:fs";
import { devices, expect, type Locator, type Page, test } from "@playwright/test";

/*
 * Changes proposed to a document (`editor.review`): shown in the text, decided
 * on one by one, and none of it in the document before that.
 */

const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];
const MOD = process.platform === "darwin" ? "Meta" : "Control";
const dist = new URL("../packages/folio/dist/", import.meta.url);
const TEXT = `# Plan

The meeting is next week.

- [ ] Book the room

Old notes nobody needs.

The last paragraph.
`;

// What moves has tests of its own, at the end.
test.use({ contextOptions: { reducedMotion: "reduce" } });

let errors: string[] = [];
test.beforeEach(() => {
	errors = [];
});
test.afterEach(() => {
	expect(errors).toEqual([]);
});

async function open(page: Page, value = TEXT, options = "{}") {
	page.on("pageerror", (e) => errors.push(e.message));
	await page.route("https://folio.test/**", (route) => {
		const file = new URL(route.request().url()).pathname.slice(1);
		if (!file)
			return route.fulfill({
				contentType: "text/html",
				body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body style="margin:0"><div id="a" style="height:100vh"></div><script type="module">
import { createEditor } from "/folio.standalone.js";
import { makeChanges } from "/review.js";
window.decisions = [];
window.a = createEditor("#a", { locale: "en", defaultValue: ${JSON.stringify(value)}, ...(${options}) });
/** Propose what \`edit\` does to a copy of the blocks. */
window.makeChanges = makeChanges;
window.propose = async (edit, options = {}, id = "one", { by = "Helper", ...more } = {}) => {
	const before = window.a.getBlocks();
	const after = structuredClone(before);
	const at = (text) => after.findIndex((b) => JSON.stringify(b).includes(text));
	edit(after, at);
	const changes = makeChanges(before, after).map((c) => ({ ...c, ...more }));
	const set = { id, by, changes };
	window.sets = [...(window.sets ?? []).filter((s) => s.id !== id), set];
	await window.a.review.show(window.sets, { onDecide: (d) => window.decisions.push([d.set, d.changes.length, d.accepted]), ...options });
};
</script></body></html>`,
			});
		return route.fulfill({
			contentType: file.endsWith(".css") ? "text/css" : "text/javascript",
			body: readFileSync(new URL(file, dist)),
		});
	});
	await page.goto("https://folio.test/");
	await page.locator(".fo-blocks .fo-blk").first().waitFor();
}

// biome-ignore lint/suspicious/noExplicitAny: the page's globals
const run = <T>(page: Page, fn: (w: any) => T) =>
	page.evaluate(`(${fn.toString()})(window)`) as Promise<Awaited<T>>;
const markdown = (page: Page) =>
	run(page, (w) => w.a.getMarkdown() as string);
const state = (page: Page) => run(page, (w) => w.a.review.getState());
/** What is said about the current one: beside the text, or above the bar. */
const card = (page: Page) => page.locator(".fo-review-card.is-current");
/** So wide that there is room beside the text. */
const WIDE = { width: 1600, height: 720 };
const rows = (page: Page) => page.locator(".fo-review-row");
const bar = (page: Page) => page.locator(".fo-review-bar");
const text = (page: Page, content: string) =>
	page.locator(".fo-blocks > .fo-blk .fo-rich", { hasText: content });

/** The switch between just writing, the changes, and how it would be. */
const view = (page: Page, name: "Edit" | "Changes" | "After") =>
	page
		.locator(".fo-review-switch button")
		.filter({ hasText: name, visible: true });
/** Rewrites one block, adds one, removes one. */
const three = (page: Page, options = "{}") =>
	page.evaluate(`window.propose((b, at) => {
		const meeting = at("next week");
		if (meeting >= 0) b[meeting].content = [{ text: b[meeting].content[0].text.replace("next week", "on Friday") }];
		b.splice(at("Book") + 1, 0, { id: "fresh", type: "todo", props: { checked: false }, content: [{ text: "Invite everyone" }] });
		b.splice(at("Old notes"), 1);
	}, ${options})`);

test("changes are in the text and not in the document until they are accepted", async ({
	page,
}) => {
	await open(page);
	const before = await markdown(page);
	await three(page);
	await expect(rows(page)).toHaveCount(3);
	const said = async (tag: string) =>
		(await page.locator(`.is-modified ${tag}`).allTextContents()).join("");
	expect(await said("del")).toBe("next week");
	expect(await said("ins")).toBe("on Friday");
	await expect(page.locator(".is-removed")).toContainText("Old notes");
	await expect(page.locator(".is-added")).toContainText("Invite everyone");
	// What goes and what comes there is one decision.
	await expect(bar(page)).toContainText("1 / 2");
	expect(await markdown(page)).toBe(before);

	await bar(page).getByRole("button", { name: "Accept" }).click();
	expect(await markdown(page)).toBe(before.replace("next week", "on Friday"));
	await expect(bar(page)).toContainText("1 / 1");
	await bar(page).getByRole("button", { name: "Reject" }).click();
	await expect(rows(page)).toHaveCount(0);
	await expect(bar(page)).toHaveCount(0);
	expect(await markdown(page)).toBe(before.replace("next week", "on Friday"));
	expect(await run(page, (w) => w.decisions)).toEqual([
		["one", 1, true],
		["one", 2, false],
	]);
});

test("undoing an accepted change asks again, and redoing it does not", async ({
	page,
}) => {
	await open(page);
	const before = await markdown(page);
	await three(page);
	await run(page, (w) => w.a.review.accept(true));
	const after = await markdown(page);
	expect(after).toContain("on Friday");
	expect(after).toContain("Invite everyone");
	expect(after).not.toContain("Old notes");
	expect(await state(page)).toMatchObject({ count: 0, open: false });
	// All of them were one step.
	await run(page, (w) => w.a.undo());
	expect(await markdown(page)).toBe(before);
	expect(await state(page)).toMatchObject({ count: 2, open: true });
	await run(page, (w) => w.a.redo());
	expect(await markdown(page)).toBe(after);
	expect(await state(page)).toMatchObject({ count: 0 });
	expect(await run(page, (w) => w.decisions.map((d: unknown[]) => d[2]))).toEqual([
		true,
		null,
		true,
	]);
});

test("words written since are never replaced along with all the others", async ({
	page,
}) => {
	await open(page);
	await three(page);
	await run(page, (w) => {
		const block = w.a
			.getBlocks()
			.find((b: object) => JSON.stringify(b).includes("next week"));
		w.a.store.update(block.id, (b: object) => ({
			...b,
			content: [{ text: "The meeting is next month, I asked." }],
		}));
	});
	const conflict = page.locator('[data-review-state="conflict"]');
	await expect(conflict).toHaveCount(1);
	// What there is now is still there to be read, and written.
	await expect(text(page, "next month, I asked")).toBeVisible();
	// In one frame with it, and nothing between them.
	const held = page.locator('.fo-blk[data-review-held="current"]');
	await expect(held).toContainText("next month, I asked");
	await expect(conflict).toHaveAttribute("data-review-held", "below");
	const frame = await held.evaluate((block) => {
		const below = block.parentElement?.querySelector('[data-review-held="below"]');
		if (!below) throw new Error("not next to it");
		const edges = (of: Element, name: string) => {
			const box = of.getBoundingClientRect();
			const style = getComputedStyle(of, name);
			const px = (value: string) => Number.parseFloat(value);
			return {
				left: box.left + px(style.left),
				right: box.right - px(style.right),
				top: box.top + px(style.top),
				bottom: box.bottom - px(style.bottom),
			};
		};
		return [edges(block, "::before"), edges(below, "::after")];
	});
	expect(Math.abs(frame[0].left - frame[1].left)).toBeLessThan(1);
	expect(Math.abs(frame[0].right - frame[1].right)).toBeLessThan(1);
	expect(frame[1].top - frame[0].bottom).toBeLessThanOrEqual(0.5);
	// It is written on each which one it is, and covers none of the text.
	const sides = page.locator(".fo-review-side");
	await expect(sides).toHaveText(["Now", "Change to"]);
	const over = await sides.evaluateAll((all) =>
		all.map((side) => {
			const of = side.closest(".fo-blk, .fo-review-row")!;
			const words = document.createRange();
			words.selectNodeContents(of.querySelector(".fo-rich")!);
			const [tag, box] = [side.getBoundingClientRect(), of.getBoundingClientRect()];
			return { covers: tag.bottom - words.getBoundingClientRect().top, out: box.top - tag.top };
		}),
	);
	for (const { covers, out } of over) {
		expect(covers).toBeLessThan(2);
		expect(out).toBeGreaterThan(5);
	}
	// And a line in the margin goes from the one to the other.
	const joins = page.locator(".fo-review-joins path");
	await expect(joins).toHaveAttribute("d", /^M[\d.-]+ [\d.-]+V[\d.-]+(M[\d.-]+ [\d.-]+H[\d.-]+){2}$/);
	const boxOf = (of: Locator) => of.evaluate((element) => element.getBoundingClientRect().toJSON());
	const [line, now, then] = [await boxOf(joins), await boxOf(held), await boxOf(conflict)];
	expect(line.y).toBeGreaterThan(now.y);
	expect(line.y).toBeLessThan(now.y + now.height);
	expect(line.y + line.height).toBeGreaterThan(then.y);
	expect(line.y + line.height).toBeLessThan(then.y + then.height);
	expect(Math.abs(line.x + line.width - then.x)).toBeLessThan(2);
	await run(page, (w) => w.a.review.accept(true));
	expect(await markdown(page)).toContain("next month, I asked");
	expect(await markdown(page)).toContain("Invite everyone");
	expect(await state(page)).toMatchObject({ count: 1, conflict: true });
	// By itself it can be chosen over them.
	await run(page, (w) => w.a.review.accept());
	expect(await markdown(page)).toContain("on Friday");
	expect(await markdown(page)).not.toContain("I asked");
});

test("both edits of a block are kept when they are to different words", async ({
	page,
}) => {
	await open(page);
	await three(page);
	await run(page, (w) => {
		const block = w.a
			.getBlocks()
			.find((b: object) => JSON.stringify(b).includes("next week"));
		w.a.store.update(block.id, (b: object) => ({
			...b,
			content: [{ text: "Our meeting is next week." }],
		}));
	});
	const both = page.locator('[data-review-state="adjusted"]');
	await expect(both).toBeVisible();
	// Nothing is asked of anyone, so nothing is said about it.
	await expect(both).not.toContainText(/adjusted|conflict/i);
	await run(page, (w) => w.a.review.accept());
	expect(await markdown(page)).toContain("Our meeting is on Friday.");
});

test("writing goes on while changes come, are shown and are accepted", async ({
	page,
}) => {
	await open(page);
	await text(page, "next week").click();
	await page.keyboard.press("End");
	await page.keyboard.type(" Really");
	await three(page);
	await expect(page.locator(".is-added")).toBeVisible();
	await page.keyboard.type(" so.");
	// The block that is being written is not taken away.
	await expect(text(page, "next week. Really so.")).toBeFocused();
	await text(page, "last paragraph").click();
	await page.keyboard.press("End");
	await expect(page.locator(".is-modified")).toBeVisible();
	await bar(page).getByRole("button", { name: "Accept" }).click();
	await page.keyboard.type(" Yes");
	expect(await markdown(page)).toContain("The last paragraph. Yes");
	expect(await markdown(page)).toContain("on Friday. Really so.");
});

test("keys go through the changes, but in text they are for the text", async ({
	page,
}) => {
	await open(page);
	await three(page);
	await expect(rows(page).first()).toBeFocused();
	await page.keyboard.press("Alt+ArrowDown");
	expect(await state(page)).toMatchObject({ index: 1 });
	await page.keyboard.press("Alt+ArrowUp");
	await page.keyboard.press(`${MOD}+Enter`);
	expect(await markdown(page)).toContain("on Friday");
	await page.keyboard.press(`${MOD}+Backspace`);
	expect(await state(page)).toMatchObject({ count: 0 });
	expect(await markdown(page)).toContain("Old notes");

	await run(page, (w) => {
		w.sets = [];
	});
	await three(page);
	await expect(rows(page)).toHaveCount(2);
	await text(page, "Book the room").click();
	await page.keyboard.press(`${MOD}+Enter`);
	expect(await markdown(page)).toContain("- [x] Book the room");
	expect(await state(page)).toMatchObject({ count: 1 });
	// Out of sight, and back.
	await rows(page).first().click();
	await page.keyboard.press("Escape");
	await expect(rows(page)).toHaveCount(0);
	await expect(page.locator('.fo-blk[data-review="removed"]')).toHaveCount(1);
	await view(page, "Changes").click();
	await expect(rows(page)).toHaveCount(2);
});

test("more that comes in leaves the reader where they are", async ({ page }) => {
	await open(page);
	await three(page);
	await bar(page).getByRole("button", { name: "Next change" }).click();
	await page.evaluate(
		`window.propose((b) => { b[0].content = [{ text: "The plan" }]; }, {}, "two")`,
	);
	await expect(bar(page)).toContainText("3 / 3");
	await run(page, (w) => w.a.review.setOpen(false));
	await page.evaluate(
		`window.propose((b, at) => { b[at("last paragraph")].content = [{ text: "The end." }]; }, {}, "three")`,
	);
	expect(await state(page)).toMatchObject({ open: false, count: 4 });
});

test("several sources show theirs together, and are told only of their own", async ({ page }) => {
	await open(page);
	await run(page, async (w) => {
		const make = (id: string, find: string, text: string) => {
			const before = w.a.getBlocks();
			const after = structuredClone(before);
			after.find((b: { content?: { text: string }[] }) => b.content?.[0]?.text.startsWith(find)).content = [{ text }];
			return { id, by: id, changes: w.makeChanges(before, after) };
		};
		w.told = [];
		const show = (sets: unknown[], source?: string) =>
			w.a.review.show(sets, { source, onDecide: (d: { set: string; accepted: boolean }) => w.told.push([source ?? "", d.set, d.accepted]) });
		w.again = () => show([make("b", "The last", "The end.")], "agent");
		await show([make("a", "The meeting", "It is on Monday."), make("a2", "Old notes", "Notes.")]);
		await w.again();
	});
	await expect(rows(page)).toHaveCount(3);
	// Turned down, it does not come back with what another source shows.
	await run(page, (w) => w.a.review.reject());
	await expect(rows(page)).toHaveCount(2);
	await run(page, (w) => w.again());
	await expect(rows(page)).toHaveCount(2);
	expect(await run(page, (w) => w.told)).toEqual([["", "a", false]]);
	// Taken back, it is still that of the first.
	await run(page, (w) => w.a.review.takeBack());
	await expect(rows(page)).toHaveCount(3);
	await run(page, (w) => w.a.review.close("agent"));
	await expect(rows(page)).toHaveCount(2);
	await run(page, (w) => w.again());
	await expect(rows(page)).toHaveCount(3);
	await run(page, (w) => w.a.review.accept(true));
	expect((await run(page, (w) => w.told)).map(String).sort()).toEqual(
		[",a,", ",a,false", ",a,true", ",a2,true", "agent,b,true"],
	);
	expect(await markdown(page)).toContain("The end.");
	await run(page, (w) => w.a.review.close());
	expect(await state(page)).toBeNull();
});

test("the text can be read before and after, without marks", async ({ page }) => {
	await page.setViewportSize({ width: 700, height: 300 });
	await open(page, `${TEXT}\n1. One\n2. Two\n`);
	const before = await markdown(page);
	await page.evaluate(`window.propose((b, at) => {
		b[at("next week")].content = [{ text: "The meeting is on Friday." }];
		b.splice(at("Old notes"), 1);
		b.splice(at("One"), 0, { id: "zero", type: "numbered", props: {}, content: [{ text: "Zero" }] });
		const [last] = b.splice(at("last paragraph"), 1);
		b.splice(1, 0, last);
	})`);
	const shown = () =>
		run(page, () =>
			[...document.querySelectorAll(".fo-blocks > *")].map((row) =>
				(row as HTMLElement).innerText.replace(/\s+/g, " ").trim(),
			),
		);
	await view(page, "After").click();
	await expect(rows(page)).toHaveCount(0);
	await expect(page.locator(".fo-blocks :is(ins, del)")).toHaveCount(0);
	expect(await shown()).toEqual([
		"Plan",
		"The last paragraph.",
		"The meeting is on Friday.",
		"Book the room",
		"1. Zero",
		"2. One",
		"3. Two",
	]);
	expect(await markdown(page)).toBe(before);
	await view(page, "Edit").click();
	expect(await shown()).toEqual([
		"Plan",
		"The meeting is next week.",
		"Book the room",
		"Old notes nobody needs.",
		"The last paragraph.",
		"1. One",
		"2. Two",
	]);
	// Going to and fro moves nothing, also with something new under the title.
	const title = page.locator(".fo-blk-heading");
	const top = (await title.boundingBox())?.y;
	for (const name of ["After", "Edit", "After"] as const) {
		await view(page, name).click();
		expect((await title.boundingBox())?.y).toBe(top);
	}
	// A press on what is new goes to what changed there.
	await page.locator(".fo-review-after", { hasText: "Zero" }).click();
	await expect(page.locator(".is-added.is-current")).toContainText("Zero");
	await view(page, "After").click();
	// Going back is to the changes first.
	await run(page, (w) => w.a.review.leave());
	expect(await state(page)).toMatchObject({ open: true, look: "diff", count: 3 });
	// It was what accepting all of them comes to.
	await run(page, (w) => w.a.review.setLook("after"));
	const read = await shown();
	await run(page, (w) => w.a.review.accept(true));
	expect(await shown()).toEqual(read);
});

test("what no longer fits is not in the text after", async ({ page }) => {
	await open(page);
	await three(page);
	await run(page, (w) => {
		const block = w.a
			.getBlocks()
			.find((b: object) => JSON.stringify(b).includes("next week"));
		w.a.store.update(block.id, (b: object) => ({
			...b,
			content: [{ text: "The meeting is next month, I asked." }],
		}));
	});
	await run(page, (w) => w.a.review.setLook("after"));
	await expect(text(page, "next month, I asked")).toBeVisible();
	await expect(text(page, "Friday")).toHaveCount(0);
	await expect(page.locator(".fo-review-apart")).toContainText("Friday");
	await expect(page.locator(".fo-blocks")).toContainText("Invite everyone");
});

test("reading before and after, a long text stays where it was", async ({
	page,
}) => {
	const long = Array.from({ length: 2000 }, (_, i) => `Line ${i} of many.`);
	await open(page, long.join("\n\n"), "{ virtualize: true }");
	await page.evaluate(`window.propose((b) => {
		for (let i = 1480; i < 1500; i++) b[i] = { ...b[i], id: "new" + i, content: [{ text: "Other " + i }] };
		b[1510].content = [{ text: "Line 1510 of many, changed." }];
	})`);
	await bar(page).getByRole("button", { name: "Next change" }).click();
	const row = page.locator('.fo-blocks [data-review-at]', { hasText: "1510 of many" });
	await expect(row).toBeInViewport();
	const top = () => row.evaluate((el) => el.getBoundingClientRect().top);
	const was = await top();
	await view(page, "After").click();
	await expect(row).toContainText("changed");
	await page.waitForTimeout(200);
	expect(Math.abs((await top()) - was)).toBeLessThan(40);
});

test("of two about the same words one is chosen", async ({ page }) => {
	await open(page);
	await page.evaluate(`(async () => {
		const say = (text, id) => window.propose((b, at) => { b[at("next week")].content = [{ text }]; }, {}, id);
		await say("The meeting is on Friday.", "one");
		await say("The meeting is on Sunday.", "two");
	})()`);
	expect(await state(page)).toMatchObject({ count: 2 });
	await expect(page.locator(".is-modified")).toHaveCount(1);
	const [shown, other] = (await page.locator(".is-modified ins").textContent())?.includes("Friday")
		? ["Friday", "Sunday"]
		: ["Sunday", "Friday"];
	await run(page, (w) => w.a.review.next());
	await expect(page.locator(".is-modified ins")).toContainText(other);
	await run(page, (w) => w.a.review.previous());
	await expect(page.locator(".is-modified ins")).toContainText(shown);
	// To take one is to turn down the other.
	await run(page, (w) => w.a.review.accept());
	expect(await markdown(page)).toContain(`The meeting is on ${shown}.`);
	expect(await state(page)).toMatchObject({ count: 0 });
});

test("paragraphs that become a list have the numbers they will have", async ({
	page,
}) => {
	await open(page, "# Soup\n\nBoil it.\n\nLess salt.\n\nEat.\n");
	await run(page, (w) =>
		w.propose((b: { id: string; type: string; props: object }[]) => {
			const item = (block: object, id: string, text: string) => ({
				...block,
				id,
				type: "numbered",
				props: { indent: 0 },
				content: [{ text }],
			});
			b.splice(
				1,
				2,
				item(b[1], b[1].id, "Boil it well."),
				item(b[1], "n2", "Stir."),
				item(b[1], "n3", "Use less salt."),
			);
		}),
	);
	const numbers = () =>
		page
			.locator(".fo-blocks .fo-marker")
			.evaluateAll((all) =>
				all.map((it) => it.textContent?.trim()).filter(Boolean),
			);
	await expect(rows(page).first()).toBeVisible();
	expect(await numbers()).toEqual(["1.", "2.", "3."]);
	// To what is usual is no change.
	await expect(card(page).first()).toContainText("→");
	await expect(card(page).first()).not.toContainText("Indent");
	await run(page, (w) => w.a.review.accept());
	await expect(rows(page).filter({ hasText: "Stir." })).toBeVisible();
	expect(await numbers()).toEqual(["1.", "2.", "3."]);
});

test("who and why are text, whatever they say", async ({ page }) => {
	await open(page);
	await page.evaluate(`window.propose((b, at) => { b.splice(at("Old notes"), 1); }, {}, "one", { why: "<b id=bad>no</b> **use**" })`);
	await expect(page.locator(".fo-review-why")).toHaveText(
		"Helper：<b id=bad>no</b> **use**",
	);
	await expect(page.locator("#bad")).toHaveCount(0);
});

test("a press on a change selects no block, and moves are shown at both ends", async ({
	page,
}) => {
	await open(page);
	await page.evaluate(`window.propose((b, at) => {
		const [last] = b.splice(at("last paragraph"), 1);
		b.splice(1, 0, last);
	})`);
	await expect(page.locator('[data-review-place="leaves"]')).toHaveCount(1);
	const arrives = page.locator('.is-moved[data-review-place="between"]');
	await arrives.click();
	expect(await run(page, (w) => w.a.getSelection())).toBeNull();
	await bar(page).getByRole("button", { name: "Accept" }).click();
	expect(await markdown(page)).toMatch(/^# Plan\n\nThe last paragraph\./);
	await expect(rows(page)).toHaveCount(0);
});

test("read-only, they are only shown", async ({ page }) => {
	await open(page, TEXT, "{ readOnly: true }");
	const before = await markdown(page);
	await three(page);
	await expect(rows(page)).toHaveCount(3);
	await expect(page.getByRole("button", { name: "Accept" })).toHaveCount(0);
	await run(page, (w) => w.a.review.accept(true));
	expect(await markdown(page)).toBe(before);
});

test("in a long document the next change is found and drawn", async ({
	page,
}) => {
	const long = Array.from({ length: 3000 }, (_, i) => `Line ${i} of many.`);
	await open(page, long.join("\n\n"), '{ virtualize: true }');
	await page.evaluate(`window.propose((b) => {
		b[10].content = [{ text: "Line 10 of many, changed." }];
		b[2900].content = [{ text: "Line 2900 of many, changed." }];
		b.splice(1500, 0, { id: "fresh", type: "paragraph", props: {}, content: [{ text: "In the middle" }] });
	})`);
	const inView = async (content: string) => {
		const row = rows(page).filter({ hasText: content });
		await expect(row).toBeInViewport();
		await expect(row).toHaveClass(/is-current/);
	};
	await inView("Line 10 of");
	await bar(page).getByRole("button", { name: "Next change" }).click();
	await inView("In the middle");
	await bar(page).getByRole("button", { name: "Next change" }).click();
	await inView("Line 2900 of");
	await bar(page).getByRole("button", { name: "Accept" }).click();
	// The next one left, from the start again or the one before.
	await inView("In the middle");
	const lines = (await markdown(page)).split("\n\n");
	expect(lines[2900].trim()).toBe("Line 2900 of many, changed.");
	expect(lines).toHaveLength(3000);
});

test("code is compared by lines, a rewritten text shown twice, a picture beside the other", async ({
	page,
}) => {
	const image = (color: string) =>
		`data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='60' height='40'><rect width='60' height='40' fill='${color}'/></svg>`)}`;
	await open(
		page,
		`Nobody wanted to say it out loud in the end.\n\n\`\`\`js\nlet a = 1;\nlet b = 2;\nrun(a, b);\n\`\`\`\n\n![p](${image("red")})\n`,
	);
	await page.evaluate(`window.propose((b) => {
		b[0].content = [{ text: "Launch moves back by seven days." }];
		b[1].props.code = "let a = 1;\\nlet b = 20;\\nlet c = 3;\\nrun(a, b);";
		b[2].props.src = ${JSON.stringify(image("blue"))};
	})`);
	await expect(page.locator(".fo-versions-both > div")).toHaveText([
		/Nobody wanted/,
		/Launch moves/,
	]);
	await expect(page.locator(".fo-versions-line.is-removed")).toHaveText([
		"let b = 2;",
	]);
	await expect(page.locator(".fo-versions-line.is-added")).toHaveText([
		"let b = 20;",
		"let c = 3;",
	]);
	await expect(page.locator(".fo-versions-pair img")).toHaveCount(2);
	await run(page, (w) => w.a.review.accept(true));
	expect(await markdown(page)).toContain("let c = 3;");
});

test("a version is restored change by change, in the text", async ({ page }) => {
	await open(page);
	await run(page, (w) => w.a.saveVersion("Before"));
	await run(page, (w) => {
		const blocks = w.a.getBlocks().slice();
		blocks[1] = { ...blocks[1], content: [{ text: "Cancelled." }] };
		blocks.splice(3, 1);
		w.a.setBlocks(blocks);
	});
	await run(page, (w) => w.a.openHistory());
	await page.getByRole("button", { name: "Restore some" }).click();
	await expect(page.locator(".fo-versions")).toHaveCount(0);
	await expect(rows(page)).toHaveCount(2);
	const back = page.locator(".is-added", { hasText: "Old notes" });
	await back.hover();
	await back.getByRole("button", { name: "Accept" }).click();
	expect(await markdown(page)).toContain("Old notes nobody needs.");
	expect(await markdown(page)).toContain("Cancelled.");
	await page.getByRole("button", { name: "Stop comparing" }).click();
	await expect(rows(page)).toHaveCount(0);
	expect(await state(page)).toBeNull();
});

test.describe("on a phone", () => {
	test.use(phone);

	test("a tap goes to a change, holding offers all, and writing has the bottom for itself", async ({
		page,
	}) => {
		await open(page);
		await three(page, "{ open: false }");
		await expect(rows(page)).toHaveCount(0);
		await expect(page.locator('.fo-blk[data-review="modified"]')).toHaveCount(1);
		await view(page, "Changes").tap();
		await expect(rows(page)).toHaveCount(3);
		await expect(page.locator(".fo-review-tip")).toHaveText(
			"Hold ✓ or ✕ for all of them",
		);
		await page.locator(".is-added").tap();
		await expect(bar(page)).toContainText("2 / 2");
		await text(page, "last paragraph").tap();
		await expect(bar(page)).toBeHidden();
		await run(page, () => (document.activeElement as HTMLElement).blur());
		await expect(bar(page)).toBeVisible();
		// The text did not move when they were shown.
		const left = (selector: string) =>
			page
				.locator(selector)
				.first()
				.evaluate((el) => {
					const range = document.createRange();
					range.selectNodeContents(el);
					return range.getBoundingClientRect().left;
				});
		expect(
			Math.abs(
				(await left(".is-modified .fo-rich")) -
					(await left(".fo-blocks > .fo-blk-paragraph .fo-rich")),
			),
		).toBeLessThan(1);
		const accept = bar(page).getByRole("button", { name: "Accept" });
		const box = await accept.boundingBox();
		expect(box?.width).toBeGreaterThanOrEqual(44);
		// Said once, until something is touched.
		const tip = page.locator(".fo-review-tip");
		await expect(tip).toHaveCount(0);
		expect(
			await page.evaluate(() => localStorage.getItem("folio:review-tip")),
		).toBe("1");
		// Holding only offers it; letting go is not a press.
		await accept.dispatchEvent("pointerdown", { isPrimary: true, button: 0 });
		const all = page.getByRole("menuitem", { name: "Accept all 2" });
		await expect(all).toBeVisible();
		await accept.dispatchEvent("pointerup", { isPrimary: true });
		await accept.dispatchEvent("click");
		await expect(all).toBeVisible();
		await expect(bar(page)).toContainText("2 / 2");
		// Pressing the button again only puts the menu away.
		await accept.tap();
		await expect(all).toHaveCount(0);
		await expect(bar(page)).toContainText("2 / 2");
		await accept.dispatchEvent("pointerdown", { isPrimary: true, button: 0 });
		await all.tap();
		await expect(bar(page)).toHaveCount(0);
		expect(await markdown(page)).toContain("Invite everyone");
		expect(await markdown(page)).toContain("on Friday");
	});

	test("the line that joins several places has room of its own in the margin", async ({
		page,
	}) => {
		await open(page, Array.from({ length: 8 }, (_, i) => `Line ${i}.`).join("\n\n"));
		const x = (await text(page, "Line 1.").boundingBox())!.x;
		await page.evaluate(
			`window.propose((b) => { for (const i of [1, 5]) b[i].content = [{ text: "Now on Sunday " + i }]; b[3].content = [{ text: "By itself" }]; }, {}, "one", { group: "day" })`,
		);
		await expect(page.locator(".fo-review-joins path")).toHaveAttribute("d", /H/);
		const at = await page.evaluate(() => {
			const left = (selector: string) => document.querySelector(selector)!.getBoundingClientRect().left;
			const mark = document.createRange();
			mark.selectNodeContents(document.querySelector(".fo-review-row .fo-versions-mark")!);
			return { line: left(".fo-review-joins path"), mark: mark.getBoundingClientRect().left, row: left(".fo-review-row"), text: left(".fo-review-row .fo-rich") };
		});
		expect(at.line).toBeGreaterThanOrEqual(2);
		expect(at.mark).toBeGreaterThan(at.line + 1);
		expect(at.row).toBeGreaterThan(at.mark + 5);
		expect(at.text).toBeCloseTo(x, 0);
	});

	test("what is said is above the bar, and above the toolbar while one writes", async ({
		page,
	}) => {
		await open(page, TEXT, "{ keyboardToolbar: true, review: { own: true } }");
		await page.evaluate(
			`window.propose((b, at) => { b[at("next week")].content = [{ text: "The meeting is on Friday." }]; }, {}, "one", { why: "It was said" })`,
		);
		const said = page.locator(".fo-review-card:visible");
		await expect(said).toHaveText("Helper：It was said");
		await rows(page).first().locator(".fo-versions-row-body").tap();
		await expect(said).toContainText("Before：The meeting is next week.");
		const box = (await said.boundingBox())!;
		const dock = (await page.locator(".fo-dock-bar").boundingBox())!;
		expect(box.y + box.height).toBeLessThan(dock.y);
		expect(box.x).toBeGreaterThanOrEqual(0);
		expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
	});

	test("the versions offer it in their menu", async ({ page }) => {
		await open(page);
		await run(page, (w) => w.a.saveVersion("Before"));
		await run(page, (w) => {
			const blocks = w.a.getBlocks().slice();
			blocks.splice(3, 1);
			w.a.setBlocks(blocks);
		});
		await run(page, (w) => w.a.openHistory());
		await page.getByText("Before", { exact: true }).tap();
		await page.locator(".is-version").getByRole("button", { name: "More" }).tap();
		await page.getByText("Restore some").tap();
		await expect(page.locator(".is-added")).toContainText("Old notes");
		await bar(page).getByRole("button", { name: "Accept" }).tap();
		expect(await markdown(page)).toContain("Old notes");
	});
});

/** What the user writes meanwhile, with `review.own`, and what is remembered. */
test.describe("one's own changes", () => {
	const OWN = `{
		review: {
			own: true,
			records: {
				list: async () => structuredClone(window.records ?? []),
				add: async (more) => { window.records = [...(window.records ?? []), ...structuredClone(more)]; },
				remove: async (ids) => { window.records = window.records.filter((r) => !ids.includes(r.id)); },
				onOpen: (close) => { window.closePage = close; },
				onClose: () => { window.closePage = null; },
			},
		},
	}`;
	const mine = (page: Page) => page.locator(".fo-review-row[data-own]");
	const records = (page: Page) =>
		run(page, (w) =>
			(w.records ?? []).map(
				// biome-ignore lint/suspicious/noExplicitAny: plain records
				(r: any) => [r.by ?? (r.own ? "own" : ""), r.change.why ?? "", r.accepted],
			),
		);
	/** Three proposed changes, and a line written at the end. */
	const write = async (page: Page) => {
		await open(page, TEXT, OWN);
		await three(page);
		await text(page, "last paragraph").click();
		await page.keyboard.press("End");
		await page.keyboard.press("Enter");
		await page.keyboard.type("Bring cake.");
	};

	test("a new line is written as ever, and marked once it is left", async ({
		page,
	}) => {
		await write(page);
		// Under the caret it stays a block.
		await expect(mine(page)).toHaveCount(0);
		expect(await markdown(page)).toContain("Bring cake.");
		await page.keyboard.press("Enter");
		await page.keyboard.type("And tea.");
		await expect(mine(page)).toHaveCount(1);
		await run(page, () => (document.activeElement as HTMLElement).blur());
		await expect(mine(page)).toHaveCount(2);
		await expect(mine(page).first()).toHaveClass(/is-added/);
		await expect(mine(page).first()).toContainText("Bring cake.");
		// Both lines are one decision, after the two that were proposed.
		await expect(bar(page)).toContainText("1 / 3");

		// A click selects it, another one goes on writing.
		await mine(page).last().click();
		await expect(bar(page)).toContainText("3 / 3");
		await mine(page).last().click();
		await page.keyboard.type(" And milk.");
		expect(await markdown(page)).toContain("And tea. And milk.");
		// Up into the line before, though it is drawn as a change.
		await page.keyboard.press("ArrowUp");
		await page.keyboard.press("End");
		await page.keyboard.type("!");
		expect(await markdown(page)).toContain("Bring cake.!");
	});

	test("accepted it stays, rejected it goes, and undo asks again", async ({
		page,
	}) => {
		await write(page);
		await run(page, () => (document.activeElement as HTMLElement).blur());
		await mine(page).click();
		const note = card(page).getByRole("textbox", { name: "Add a note" });
		await note.fill("It is a birthday");
		await note.press("Enter");
		await bar(page).getByRole("button", { name: "Reject" }).click();
		await expect(mine(page)).toHaveCount(0);
		expect(await markdown(page)).not.toContain("cake");
		expect(await records(page)).toEqual([["own", "It is a birthday", false]]);

		await run(page, (w) => w.a.undo());
		await expect(mine(page)).toHaveCount(1);
		expect(await records(page)).toEqual([]);
		await mine(page).click();
		await expect(note).toHaveValue("It is a birthday");
		await bar(page).getByRole("button", { name: "Accept" }).click();
		await expect(mine(page)).toHaveCount(0);
		await expect(bar(page)).toContainText("/ 2");
		expect(await markdown(page)).toContain("Bring cake.");
		expect(await records(page)).toEqual([["own", "It is a birthday", true]]);
	});

	test("a changed block keeps its old words to go back to", async ({ page }) => {
		await open(page, TEXT, OWN);
		await three(page);
		await text(page, "last paragraph").click();
		await page.keyboard.press("End");
		await page.keyboard.type(" Really");
		await run(page, () => (document.activeElement as HTMLElement).blur());
		await expect(mine(page).locator("ins")).toHaveText(" Really");
		// Proposed changes are accepted around it, and it is still one's own.
		const before = await markdown(page);
		await bar(page).getByRole("button", { name: "Accept" }).click();
		await expect(mine(page).locator("ins")).toHaveText(" Really");
		await run(page, (w) => w.a.undo());
		expect(await markdown(page)).toBe(before);
		await expect(mine(page)).toHaveCount(1);
		await expect(bar(page)).toContainText("/ 3");
		await run(page, (w) => w.a.review.accept(true));
		await expect(bar(page)).toHaveCount(0);
		const after = await markdown(page);
		expect(after).toContain("The last paragraph. Really");
		expect(after).toContain("on Friday");
	});

	test("rejecting all brings back what was there", async ({ page }) => {
		await open(page, TEXT, OWN);
		const before = await markdown(page);
		await three(page);
		await text(page, "last paragraph").click();
		await page.keyboard.press("End");
		await page.keyboard.type(" Really");
		await page.keyboard.press("Enter");
		await page.keyboard.type("New");
		await run(page, (w) => w.a.review.reject(true));
		await expect(bar(page)).toHaveCount(0);
		expect(await markdown(page)).toBe(before);
		await run(page, (w) => w.a.undo());
		expect(await markdown(page)).toContain("Really");
	});

	test("a block that was removed can come back", async ({ page }) => {
		await open(page, TEXT, OWN);
		const before = await markdown(page);
		await page.evaluate(
			`window.propose((b, at) => { b[at("next week")].content = [{ text: "Another" }]; })`,
		);
		await run(page, (w) => {
			const { store } = w.a;
			// biome-ignore lint/suspicious/noExplicitAny: a block
			const rest = store.state.blocks.filter((b: any) => !JSON.stringify(b).includes("Old notes"));
			store.commit(rest, { focus: null });
		});
		await expect(mine(page)).toHaveClass(/is-removed/);
		await mine(page).click();
		await bar(page).getByRole("button", { name: "Reject" }).click();
		expect(await markdown(page)).toBe(before);
	});

	test("only while changes are shown, and not what comes from elsewhere", async ({
		page,
	}) => {
		await open(page, TEXT, OWN);
		await three(page, "{ open: false }");
		await text(page, "last paragraph").click();
		await page.keyboard.press("End");
		await page.keyboard.type(" Quietly");
		await run(page, () => (document.activeElement as HTMLElement).blur());
		await run(page, (w) => w.a.review.setOpen(true));
		await expect(rows(page)).toHaveCount(3);
		await expect(mine(page)).toHaveCount(0);
		await run(page, (w) => {
			const blocks = structuredClone(w.a.getBlocks());
			blocks[blocks.length - 1].content = [{ text: "From elsewhere" }];
			w.a.setBlocks(blocks);
		});
		await expect(mine(page)).toHaveCount(0);
		// Once all is decided, writing is only writing.
		await run(page, (w) => w.a.review.accept(true));
		await text(page, "From elsewhere").click();
		await page.keyboard.type("x");
		await run(page, () => (document.activeElement as HTMLElement).blur());
		await expect(rows(page)).toHaveCount(0);
	});

	test("what was decided can be looked up, and taken back", async ({ page }) => {
		await write(page);
		await page.evaluate(
			`window.propose((b, at) => { b[at("last paragraph")].content = [{ text: "The very last paragraph." }]; }, {}, "two", { why: "Clearer" })`,
		);
		await run(page, (w) => w.a.review.accept(true));
		await expect(bar(page)).toHaveCount(0);
		const all = await records(page);
		expect(all).toHaveLength(5);
		expect(all).toContainEqual(["Helper", "Clearer", true]);
		expect(all).toContainEqual(["own", "", true]);

		await run(page, (w) => w.a.review.openRecords());
		const list = page.locator(".fo-records");
		await expect(list.locator(".fo-record")).toHaveCount(5);
		await list.getByRole("button", { name: "Helper" }).click();
		await expect(list.locator(".fo-record")).toHaveCount(4);
		await run(page, (w) => w.closePage());
		await expect(page.locator(".fo-records:not([data-leaving])")).toHaveCount(0);

		// From the menu of a block.
		await text(page, "very last").click();
		const id = await run(
			page,
			(w) =>
				w.a.getBlocks().find(
					// biome-ignore lint/suspicious/noExplicitAny: a block
					(b: any) => JSON.stringify(b).includes("very last"),
				).id,
		);
		await run(page, (w) => w.a.blur?.());
		await page.evaluate(`window.a.review.openRecords(${JSON.stringify(id)})`);
		await expect(list.locator(".fo-record")).toHaveCount(1);
		await expect(list.locator(".fo-record-why")).toHaveText("Clearer");
		await list.getByRole("button", { name: "Back to before" }).click();
		await expect(page.locator(".fo-records:not([data-leaving])")).toHaveCount(0);
		expect(await markdown(page)).toContain("The last paragraph.");
		await run(page, (w) => w.a.undo());
		expect(await markdown(page)).toContain("The very last paragraph.");
	});

	test("what the document has already is told, and not remembered", async ({
		page,
	}) => {
		await open(page, TEXT, OWN);
		await page.evaluate(`(async () => {
			const before = window.a.getBlocks();
			const after = structuredClone(before);
			after.at(-1).content = [{ text: "Written on the phone." }];
			const changes = window.makeChanges(before, after);
			window.told = [];
			const options = { onDecide: (decision) => window.told.push([decision.accepted, decision.found ?? false]) };
			window.a.setBlocks(after);
			await window.a.review.show([{ id: "ai", by: "Helper", changes }], options);
		})()`);
		expect(await run(page, (w) => w.told)).toEqual([[true, true]]);
		expect(await records(page)).toEqual([]);

		// Why, once beside the text and with each in the records.
		await page.evaluate(`(async () => {
			const before = window.a.getBlocks();
			const after = structuredClone(before);
			after[0].content = [{ text: "New title" }];
			after.at(-1).content = [{ text: "New end" }];
			await window.a.review.show([{ id: "ai", by: "Helper", why: "Shorter", changes: window.makeChanges(before, after) }]);
		})()`);
		await run(page, (w) => w.a.review.accept(true));
		expect(await records(page)).toEqual([
			["Helper", "Shorter", true],
			["Helper", "Shorter", true],
		]);

		await page.evaluate(`window.records = [{ id: "d", at: Date.now(), by: "Helper", direct: true, accepted: true,
			change: { id: "c", group: "c", after: window.a.getBlocks().at(-1), place: [null] } }]`);
		await run(page, (w) => w.a.review.openRecords());
		await expect(page.locator(".fo-record-head")).toContainText("Done directly");
	});
});

test("what moves has the same number at both ends, and a line for the current one", async ({
	page,
}) => {
	const list = Array.from({ length: 40 }, (_, i) => `Item ${i}.`).join("\n\n");
	await open(page, list);
	await page.evaluate(`window.propose((b, at) => {
		const move = (what, behind) => { const [x] = b.splice(at(what), 1); b.splice(at(behind) + 1, 0, x); };
		move("Item 5.", "Item 0."); move("Item 2.", "Item 7."); move("Item 1.", "Item 35.");
	})`);
	const end = (n: number, place: "leaves" | "between") =>
		page
			.locator(`.fo-review-row[data-review-place="${place}"]`)
			.filter({ has: page.locator(".fo-review-number", { hasText: `${n}` }) });
	for (const [n, text] of [
		[1, "Item 5."],
		[2, "Item 2."],
		[3, "Item 1."],
	] as const) {
		await expect(end(n, "leaves")).toContainText(text);
		await expect(end(n, "between")).toContainText(text);
	}
	const line = page.locator(".fo-review-line path");
	await expect(line).toHaveCount(2);
	const box = (await page.locator(".fo-review-line path").first().boundingBox())!;
	const [from, to] = [
		(await end(1, "leaves").boundingBox())!,
		(await end(1, "between").boundingBox())!,
	];
	expect(Math.abs(box.y - to.y)).toBeLessThan(30);
	expect(Math.abs(box.y + box.height - from.y)).toBeLessThan(30);
	// What is said about it goes to the other end, and back.
	const tag = card(page).locator(".fo-review-move");
	await end(3, "leaves").click();
	await expect(tag).toHaveText("3Moves away from here");
	await tag.click();
	await expect(end(3, "between")).toBeInViewport();
	await expect(end(3, "between")).toHaveClass(/is-current/);
	await expect(tag).toHaveText("3Moves here");
	await tag.click();
	await expect(end(3, "leaves")).toBeInViewport();
	// The others keep their numbers.
	await run(page, (w) => w.a.review.accept());
	await expect(end(3, "leaves")).toHaveCount(0);
	await expect(end(1, "leaves")).toContainText("Item 5.");
	await expect(end(2, "between")).toContainText("Item 2.");
});

test("a block that is changed and moved shows both, and where it goes", async ({
	page,
}) => {
	await open(page);
	await page.evaluate(`(async () => {
		await window.propose((b, at) => { b[at("next week")].content = [{ text: "The meeting is on Friday." }]; }, {}, "one");
		await window.propose((b, at) => { const [x] = b.splice(at("next week"), 1); b.push(x); }, {}, "two");
	})()`);
	const own = page.locator('.fo-review-row[data-review-place="own"]');
	await expect(own).toHaveCount(1);
	await expect(own).toHaveClass(/is-modified/);
	const tag = card(page).locator(".fo-review-move");
	await expect(tag).toHaveText("Moves away from here");
	const arrives = page.locator('.is-moved[data-review-place="between"]');
	await expect(arrives).toContainText("next week");
	// From one end to the other; the row it leaves is marked as well.
	await tag.click();
	await expect(arrives).toHaveClass(/is-current/);
	await expect(own).toHaveClass(/is-linked/);
	await expect(page.locator(".fo-review-line path")).toHaveCount(2);
});

test("one that moves alone needs no number", async ({ page }) => {
	await open(page);
	await page.evaluate(
		`window.propose((b, at) => { const [x] = b.splice(at("last paragraph"), 1); b.splice(1, 0, x); })`,
	);
	await expect(rows(page)).toHaveCount(2);
	await expect(card(page).locator(".fo-review-move")).toHaveText("Moves here");
	await expect(page.locator(".fo-review-number")).toHaveCount(0);
});

const TEN = Array.from({ length: 10 }, (_, i) => `Line ${i}.`).join("\n\n");

test("changes in several places are decided together", async ({ page }) => {
	await page.setViewportSize(WIDE);
	await open(page, Array.from({ length: 60 }, (_, i) => `Line ${i}.`).join("\n\n"));
	await page.evaluate(
		`window.propose((b) => { for (const i of [2, 3, 30, 55]) b[i].content = [{ text: "Now on Sunday " + i }]; }, {}, "one", { group: "day", why: "No car on Saturday" })`,
	);
	expect(await state(page)).toMatchObject({ count: 1 });
	// The two next to each other are one place.
	const tag = page.locator(".fo-review-together");
	await expect(tag).toHaveText("Decided together 1 / 3");
	// They are joined in the margin: out of each frame, and down to the next.
	const joins = page.locator(".fo-review-joins path");
	await expect(joins).toHaveAttribute("d", /^M[\d.-]+ [\d.-]+V[\d.-]+M[\d.-]+ [\d.-]+H[\d.-]+/);
	const line = await joins.evaluate((path) => {
		const box = path.getBoundingClientRect();
		const row = document.querySelector(".fo-review-row.is-current")!.getBoundingClientRect();
		return { out: row.left - box.left, gap: box.right - row.left, top: box.top - row.top, height: box.height, row: row.height };
	});
	expect(line.out).toBeGreaterThan(8);
	expect(Math.abs(line.gap)).toBeLessThan(2);
	expect(line.top).toBeGreaterThan(0);
	expect(line.top).toBeLessThan(line.row);
	expect(line.height).toBeGreaterThan(300);
	await expect(page.locator(".fo-review-row.is-current")).toHaveCount(4);
	await expect(page.locator(".fo-review-why")).toHaveCount(1);
	const at = (i: number) => rows(page).filter({ hasText: `Now on Sunday ${i}` });
	const beside = async (row: Locator) =>
		expect
			.poll(async () =>
				Math.abs(
					((await card(page).boundingBox())?.y ?? -999) - ((await row.boundingBox())?.y ?? 0),
				),
			)
			.toBeLessThan(4);
	await tag.click();
	await expect(at(30)).toBeInViewport();
	await expect(tag).toHaveText("Decided together 2 / 3");
	await beside(at(30));
	await tag.click();
	await expect(at(55)).toBeInViewport();
	await tag.click();
	await expect(at(2)).toBeInViewport();
	await beside(at(2));
	await bar(page).getByRole("button", { name: "Accept" }).click();
	expect((await markdown(page)).match(/Sunday/g)).toHaveLength(4);
	await run(page, (w) => w.a.undo());
	expect(await markdown(page)).not.toContain("Sunday");
	expect(await state(page)).toMatchObject({ count: 1 });
});

test("when more than half changes, one reads first how it would be", async ({
	page,
}) => {
	await open(page, TEN);
	const most = `(b) => { for (let i = 1; i < 8; i++) b[i].content = [{ text: "New " + i }]; }`;
	await page.evaluate(`window.propose(${most}, { look: "auto" })`);
	expect(await state(page)).toMatchObject({ look: "after", count: 7 });
	await expect(page.locator(".fo-review-tip")).toContainText("A lot changes");
	await expect(page.locator(".fo-blocks")).toContainText("New 7");
	expect(await markdown(page)).not.toContain("New");
	// More that comes does not take one elsewhere.
	await view(page, "Changes").click();
	await expect(rows(page)).toHaveCount(7);
	await page.evaluate(
		`window.propose((b) => { b[9].content = [{ text: "Last" }]; }, { look: "auto" }, "two")`,
	);
	expect(await state(page)).toMatchObject({ look: "diff", count: 8 });
	await view(page, "After").click();
	await expect(page.locator(".fo-review-tip")).toHaveCount(0);
	await page.getByRole("button", { name: "Accept all 8" }).click();
	expect(await markdown(page)).toContain("New 7");
	expect(await state(page)).toMatchObject({ count: 0 });
});

test("what has to be decided by itself is not left out in silence", async ({
	page,
}) => {
	await open(page, TEN);
	// Proposed; then one of them was removed, and the same words of another changed.
	await page.evaluate(`(async () => {
		await window.propose((b, at) => {
			b[at("Line 2.")].content = [{ text: "Second line" }];
			b[at("Line 5.")].content = [{ text: "Fifth line" }];
			b[at("Line 8.")].content = [{ text: "Eighth line" }];
		});
		const now = structuredClone(window.a.getBlocks()).filter((b) => !JSON.stringify(b).includes("Line 8."));
		now[5].content = [{ text: "Row five" }];
		window.a.setBlocks(now);
	})()`);
	// It comes back: that is new, not changed.
	const back = page.locator('.fo-review-row[data-review-state="gone"]');
	await expect(back).toHaveClass(/is-added/);
	await expect(back.locator(".fo-review-clash")).toHaveText("!");
	await back.click();
	await expect(card(page)).toContainText("accepting brings it back");
	await view(page, "After").click();
	const blocks = page.locator(".fo-blocks");
	await expect(blocks).toContainText("Second line");
	const apart = page.locator(".fo-review-apart");
	await expect(apart).toHaveCount(2);
	await expect(apart.nth(0)).toContainText("Fifth line");
	await expect(apart.nth(1)).toContainText("Eighth line");
	await expect(page.locator(".fo-review-rest")).toHaveText("2 left for you to choose, not included");
	await expect(apart.nth(0)).toContainText("Edited since: left as it is now");
	await expect(apart.nth(1)).toContainText("Removed since: not brought back");
	// One of them leads to it.
	await apart.nth(1).click();
	await expect(back).toHaveClass(/is-current/);
	expect(await state(page)).toMatchObject({ look: "diff" });
	// All that fits is accepted; then one is with those that are left.
	await view(page, "After").click();
	await page.getByRole("button", { name: "Accept all 1" }).click();
	expect(await state(page)).toMatchObject({ look: "diff", count: 2 });
	expect(await markdown(page)).toContain("Second line");
	expect(await markdown(page)).toContain("Row five");
	expect(await markdown(page)).not.toContain("Eighth");
	await expect(rows(page)).toHaveCount(2);
});

const back = (page: Page) =>
	page.getByRole("button", { name: "Take back the last decision" });
const press = (page: Page, name: "Accept" | "Reject") =>
	bar(page).getByRole("button", { name }).click();

test("a decision can be taken back, also a rejection", async ({ page }) => {
	await open(page);
	const before = await markdown(page);
	await three(page);
	await expect(back(page)).toBeDisabled();
	const x = async () =>
		(await bar(page).getByRole("button", { name: "Accept" }).boundingBox())?.x;
	const stood = await x();
	await press(page, "Reject");
	expect(await state(page)).toMatchObject({ count: 1, decided: 1 });
	// The buttons stay where they are, for the next press.
	expect(await x()).toBeCloseTo(stood as number, 0);
	await back(page).click();
	expect(await state(page)).toMatchObject({ count: 2, decided: 0, index: 0 });
	await press(page, "Accept");
	expect(await markdown(page)).toContain("on Friday");
	await back(page).click();
	expect(await markdown(page)).toBe(before);
	expect(await state(page)).toMatchObject({ count: 2, decided: 0 });
	const decisions = await run(page, (w) => w.decisions);
	expect(decisions.map(([, , accepted]: unknown[]) => accepted)).toEqual([
		false,
		null,
		true,
		null,
	]);
});

test("several decisions can be taken back at once, or one of them", async ({
	page,
}) => {
	await open(page, TEN);
	const before = await markdown(page);
	await page.evaluate(
		`window.propose((b) => { for (const i of [1, 4, 8]) b[i].content = [{ text: "New " + i }]; })`,
	);
	await press(page, "Accept");
	await press(page, "Reject");
	await press(page, "Accept");
	expect(await state(page)).toMatchObject({ count: 0, decided: 3 });
	// The last one: it is still offered for a while.
	const over = page.locator(".fo-review-over");
	await expect(over).toContainText("All decided");
	await over.getByRole("button").click({ button: "right" });
	const items = page.locator(".fo-review-steps .fo-menu-item");
	await expect(items).toHaveCount(4);
	await expect(items.first()).toContainText("Take back all 3");
	await expect(items.nth(2)).toContainText("New 4");
	await items.nth(2).click();
	expect(await state(page)).toMatchObject({ count: 1, decided: 2 });
	await expect(rows(page)).toContainText("New 4");
	await run(page, (w) => w.a.review.takeBack(2));
	expect(await state(page)).toMatchObject({ count: 3, decided: 0 });
	expect(await markdown(page)).toBe(before);
});

test("taking back leaves what was written since", async ({ page }) => {
	await open(page, TEN);
	const say = (from: string, to: string) =>
		page.evaluate(
			`(() => { const now = structuredClone(window.a.getBlocks()); now.find((b) => JSON.stringify(b).includes(${JSON.stringify(from)})).content = [{ text: ${JSON.stringify(to)} }]; window.a.setBlocks(now); })()`,
		);
	await page.evaluate(
		`window.propose((b) => { b[1].content = [{ text: "New one" }]; b[4].content = [{ text: "New four" }]; b[8].content = [{ text: "New eight" }]; })`,
	);
	await press(page, "Accept");
	await press(page, "Accept");
	await say("Line 7.", "Written since");
	await say("New four", "Other words altogether");
	await run(page, (w) => w.a.review.takeBack(2));
	const now = await markdown(page);
	expect(now).toContain("Line 1.");
	expect(now).toContain("Written since");
	expect(now).toContain("Other words altogether");
	expect(await state(page)).toMatchObject({ count: 2, decided: 0 });
	await expect(page.locator(".fo-review-tip")).toContainText(
		"1 edited since, not taken back",
	);
	// Undo does not take back twice.
	await run(page, (w) => w.a.undo());
	expect(await state(page)).not.toBeNull();
});

test("what one wrote can be taken back as well", async ({ page }) => {
	await open(page, TEXT, "{ review: { own: true } }");
	await three(page);
	const line = text(page, "last paragraph");
	await line.click();
	await page.keyboard.press("End");
	await page.keyboard.type(" And mine.");
	await page.locator(".fo-review-row").first().click();
	expect(await state(page)).toMatchObject({ count: 3 });
	const written = await markdown(page);
	expect(written).toContain("And mine.");
	for (const accept of [true, false]) {
		await run(
			page,
			accept ? (w) => w.a.review.accept(true) : (w) => w.a.review.reject(true),
		);
		expect(await state(page)).toMatchObject({ count: 0, decided: 1 });
		await run(page, (w) => w.a.review.takeBack());
		expect(await state(page)).toMatchObject({ count: 3, decided: 0 });
		expect(await markdown(page)).toBe(written);
	}
});

test("one's own changes never conflict with each other", async ({ page }) => {
	await open(page, TEXT, "{ review: { own: true } }");
	await three(page);
	const before = await markdown(page);
	const mine = page.locator(".fo-review-row[data-own]");
	const add = async (into: string, more: string) => {
		await text(page, into).last().click();
		await page.keyboard.press("End");
		await page.keyboard.type(more);
		await page.evaluate(() => (document.activeElement as HTMLElement).blur());
	};
	await add("last paragraph", " One.");
	await expect(mine).toHaveCount(1);
	await view(page, "Edit").click();
	await add("last paragraph", " Two.");
	await view(page, "After").click();
	await expect(page.locator(".fo-review-apart")).toHaveCount(0);
	await expect(page.locator(".fo-blocks")).toContainText("One. Two.");
	await view(page, "Changes").click();
	// Still one, and it goes back to before both.
	await expect(mine).toHaveCount(1);
	await expect(mine).toContainText("One. Two.");
	expect(await state(page)).toMatchObject({ count: 3, conflict: false });
	await mine.click();
	await page.evaluate(() => (document.activeElement as HTMLElement).blur());
	await run(page, (w) => w.a.review.reject());
	expect(await markdown(page)).toBe(before);
});

test.describe("writing in what is proposed", () => {
	const KEEPS = `{ review: { own: true, records: {
		list: async () => window.kept,
		add: async (more) => void (window.kept = [...(window.kept ?? []), ...more]),
		remove: async (ids) => void (window.kept = window.kept.filter((r) => !ids.includes(r.id))),
	} } }`;
	const kept = (page: Page) =>
		run(page, (w) =>
			(w.kept ?? []).map((r: any) => [r.by, r.accepted, Boolean(r.edited), r.change.why]),
		);
	const friday = (page: Page) => rows(page).filter({ hasText: "on Friday" });
	const blur = (page: Page) =>
		page.evaluate(() => (document.activeElement as HTMLElement).blur());
	/** Select it, then press it again: the caret is at its end. */
	const enter = async (page: Page, row = friday(page)) => {
		// The first one is current from the start.
		if (!(await row.getAttribute("class"))?.includes("is-current"))
			await row.click();
		await expect(row).toHaveClass(/is-current/);
		await row.locator(".fo-versions-row-body").click();
	};
	const propose = (page: Page) =>
		page.evaluate(
			`window.propose((b, at) => { b[at("next week")].content = [{ text: "The meeting is on Friday." }]; b.push({ id: "new", type: "paragraph", props: {}, content: [{ text: "Invite everyone" }] }); }, {}, "one", { why: "It was said" })`,
		);

	for (const own of [true, false])
		test(`it stays marked until it is decided${own ? "" : ", also when nothing else is marked"}`, async ({
			page,
		}) => {
			await open(page, TEXT, own ? KEEPS : KEEPS.replace("own: true", "own: false"));
			const before = await markdown(page);
			await propose(page);
			await enter(page);
			await page.keyboard.type(" At ten.");
			await blur(page);
			await expect(friday(page)).toContainText("on Friday. At ten.");
			await expect(card(page)).toContainText("Helper (edited by me)：It was said");
			await expect(friday(page).locator("del").first()).toBeVisible();
			expect(await state(page)).toMatchObject({ count: 2 });
			expect(await kept(page)).toEqual([]);
			expect(await run(page, (w) => w.decisions)).toEqual([]);
			// What one writes in is in the document; all else is as it was.
			expect(await markdown(page)).toBe(
				before.replace("next week.", "on Friday. At ten."),
			);

			await run(page, (w) => w.a.review.reject());
			expect(await markdown(page)).toBe(before);
			expect(await kept(page)).toEqual([["Helper", false, true, "It was said"]]);
			await run(page, (w) => w.a.review.takeBack());
			expect(await kept(page)).toEqual([]);
			await expect(friday(page)).toContainText("At ten.");
			await run(page, (w) => w.a.review.accept());
			expect(await markdown(page)).toContain("on Friday. At ten.");
			expect(await kept(page)).toEqual([["Helper", true, true, "It was said"]]);
			await expect(rows(page)).toHaveCount(1);
		});

	test("looked into only, it is as if nobody had been there", async ({ page }) => {
		await open(page, TEXT, KEEPS);
		const before = await markdown(page);
		await propose(page);
		await enter(page);
		await expect(friday(page)).toHaveCount(0);
		await blur(page);
		await expect(friday(page)).toHaveCount(1);
		await expect(card(page)).toHaveText("Helper：It was said");
		expect(await markdown(page)).toBe(before);
		expect(await state(page)).toMatchObject({ count: 2, decided: 0 });
		expect(await run(page, (w) => w.a.store.state.canUndo)).toBe(false);
		// Something new as well, and the caret goes on to the next.
		await enter(page, rows(page).filter({ hasText: "Invite" }));
		await text(page, "last paragraph").click();
		await expect(rows(page).filter({ hasText: "Invite" })).toHaveCount(1);
		expect(await markdown(page)).toBe(before);
	});

	test("looked into only, it can be accepted, also when one's own is not marked", async ({
		page,
	}) => {
		await open(page, TEXT, KEEPS.replace("own: true", "own: false"));
		await propose(page);
		await enter(page);
		await page.keyboard.press("Escape");
		await expect(friday(page)).toHaveCount(1);
		await expect(card(page)).toHaveText("Helper：It was said");
		await expect(page.locator(".fo-review-card textarea")).toHaveCount(0);
		await page.locator(".fo-review-bar .fo-review-accept").click();
		expect(await markdown(page)).toContain("The meeting is on Friday.");
		expect(await state(page)).toMatchObject({ count: 1, decided: 1 });
	});

	const writing = (page: Page) => page.locator(".fo-blk[data-review-writing]");
	/** Where the first line of a text is. */
	const lineOf = (text: Locator) =>
		text.evaluate((element) => {
			const range = document.createRange();
			range.selectNodeContents(element);
			return range.getClientRects()[0].top;
		});
	/** The words that are coloured, by where their colour lies. */
	const coloured = (page: Page) =>
		writing(page).evaluate((block) => {
			const text = block.querySelector("[data-rich]") as HTMLElement;
			const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
			const boxes = [...block.querySelectorAll(".fo-review-words > i")].map((box) =>
				box.getBoundingClientRect(),
			);
			let found = "";
			while (walker.nextNode()) {
				const node = walker.currentNode as Text;
				for (let i = 0; i < node.length; i++) {
					const range = document.createRange();
					range.setStart(node, i);
					range.setEnd(node, i + 1);
					const at = range.getBoundingClientRect();
					const x = (at.left + at.right) / 2;
					const y = (at.top + at.bottom) / 2;
					if (boxes.some((b) => b.left < x && b.right > x && b.top < y && b.bottom > y))
						found += node.data[i];
				}
			}
			return found;
		});

	test("all around it stays while one writes, and the text where it was", async ({ page }) => {
		await open(page, TEXT, KEEPS);
		await propose(page);
		await page.mouse.move(0, 0);
		const row = friday(page);
		await expect(row).toHaveClass(/is-current/);
		const box = (await row.boundingBox())!;
		const line = await lineOf(row.locator(".fo-rich"));
		const below = await lineOf(text(page, "last paragraph"));
		// Into the words that stay, before what is struck out.
		await row.locator(".fo-rich").click({ position: { x: 30, y: 12 } });
		const block = writing(page);
		await expect(block).toHaveCount(1);
		await expect(block.locator(".fo-review-on")).toHaveClass(/is-modified is-current/);
		expect(await lineOf(block.locator("[data-rich]"))).toBeCloseTo(line, 0);
		const now = (await block.locator(".fo-review-on").boundingBox())!;
		expect(now.x).toBeCloseTo(box.x, 0);
		expect(now.width).toBeCloseTo(box.width, 0);
		expect(Math.abs(now.y - box.y)).toBeLessThanOrEqual(1);
		await expect(card(page)).toContainText("Helper：It was said");
		await expect(card(page).locator(".fo-review-was")).toHaveText("Before：The meeting is next week.");
		await expect(card(page).locator(".fo-review-was del")).toContainText("next week");
		// Nothing of it is in the text: what is below stays where it was.
		expect(await lineOf(text(page, "last paragraph"))).toBeCloseTo(below, 0);
		expect(await coloured(page)).toContain("Friday");

		// The caret is where one pressed, and what one writes there is new as well.
		await page.keyboard.type("XY");
		await expect(block.locator("[data-rich]")).toHaveText(/^The? ?.*XY.*is on Friday\.$/);
		await expect(card(page)).toContainText("(edited by me)：It was said");
		await expect.poll(() => coloured(page)).toContain("XY");
		expect(await lineOf(block.locator("[data-rich]"))).toBeCloseTo(line, 0);
		await blur(page);
		await expect(block).toHaveCount(0);
		await expect(row).toContainText("XY");
	});

	test("a press after what is struck out counts only what is there", async ({ page }) => {
		await open(page, TEXT, KEEPS);
		await propose(page);
		const at = await friday(page)
			.locator("ins")
			.last()
			.evaluate((ins) => {
				const { left, right, top, bottom } = ins.getBoundingClientRect();
				return { x: right - 1, y: (top + bottom) / 2, wide: right - left };
			});
		await page.mouse.click(at.x, at.y);
		await page.keyboard.type("!");
		await expect(writing(page).locator("[data-rich]")).toHaveText("The meeting is on Friday!.");
	});

	test("rewritten, the old text stays above the new one", async ({ page }) => {
		await open(page, TEXT, KEEPS);
		await page.evaluate(
			`window.propose((b, at) => { b[at("next week")].content = [{ text: "Nobody has time before summer, so write letters." }]; }, {}, "one")`,
		);
		const row = page.locator(".fo-review-row");
		const words = row.locator(".fo-versions-part.is-added .fo-rich");
		const line = await lineOf(words);
		const box = (await words.boundingBox())!;
		const wide = await words.evaluate((e) => {
			const range = document.createRange();
			range.selectNodeContents(e);
			return range.getBoundingClientRect().width;
		});
		// At the upper edge, above the letters: still where one pressed.
		await page.mouse.click(box.x + wide + 20, box.y + 1);
		await page.keyboard.type("!");
		await expect(writing(page).locator("[data-rich]")).toHaveText(/letters\.!$/);
		expect(Math.abs((await lineOf(writing(page).locator("[data-rich]"))) - line)).toBeLessThan(1);
		await expect(writing(page).locator(".fo-review-was")).toContainText("next week");
		await expect(card(page).locator(".fo-review-was")).toHaveCount(0);
	});

	test("what is new keeps its colour, and the text its place", async ({ page }) => {
		await open(page, TEXT, KEEPS);
		await page.evaluate(
			`window.propose((b) => { b.push({ id: "new", type: "todo", props: { checked: false }, content: [{ text: "Invite everyone" }] }); }, {}, "one")`,
		);
		const row = rows(page).filter({ hasText: "Invite" });
		const colour = await row.evaluate((e) => getComputedStyle(e).backgroundColor);
		await enter(page, row);
		const block = writing(page);
		const line = await lineOf(block.locator("[data-rich]"));
		await expect(block.locator(".fo-review-on")).toHaveCSS("background-color", colour);
		await page.keyboard.type(" soon");
		expect(await lineOf(block.locator("[data-rich]"))).toBe(line);
		await blur(page);
		// Nothing was said about it: there is no card only for who it was.
		await expect(card(page)).toHaveCount(0);
		expect(await lineOf(row.locator(".fo-rich"))).toBeCloseTo(line, 0);
	});

	test("from what one writes to the note about it, and decided from there", async ({ page }) => {
		await page.setViewportSize(WIDE);
		await open(page, TEXT, KEEPS);
		await propose(page);
		await text(page, "last paragraph").click();
		await page.keyboard.press("End");
		await page.keyboard.type(" Mine.");
		// Only begun: marked and coloured, and what is said is still about the other one.
		await expect(card(page)).toContainText("It was said");
		await expect(writing(page)).toHaveAttribute("data-review-writing", "only");
		expect(await coloured(page)).toContain("Mine.");
		await blur(page);
		const mine = page.locator(".fo-review-row[data-own]");
		await enter(page, mine);
		await expect(writing(page)).toHaveAttribute("data-review-writing", "whole");
		const note = card(page).locator(".fo-review-note");
		await note.click();
		await page.keyboard.type("because");
		await expect(note).toHaveValue("because");
		await expect(mine).toHaveCount(1);
		await mine.locator(".fo-versions-row-body").click();
		await expect(writing(page)).toHaveCount(1);
		await expect(note).toHaveValue("because");
		await card(page).getByRole("button", { name: "Reject" }).click();
		await expect(mine).toHaveCount(0);
		expect(await markdown(page)).not.toContain("Mine.");
	});

	test("in code its new lines are coloured, in a table its cells", async ({ page }) => {
		await open(page, "```js\nlet a = 1;\nlet b = 2;\n```\n\n| a | b |\n| - | - |\n| one | two |\n", KEEPS);
		await page.evaluate(
			`window.propose((b) => {
				b[0].props.code = b[0].props.code.replace("let b = 2;", "let b = 3;");
				b[1].props.rows[1][1] = [{ text: "three" }];
			}, {}, "one")`,
		);
		const code = rows(page).filter({ has: page.locator(".fo-code-block") });
		await enter(page, code);
		await expect(writing(page).locator(".fo-review-words > i")).toHaveCount(1);
		// Both at once: the marks are drawn anew whenever the block is measured.
		const from = (selector: string) =>
			writing(page).evaluate((block, selector) => {
				const mark = block.querySelector(".fo-review-words > i")!.getBoundingClientRect();
				const other = block.querySelectorAll(selector);
				const at = other[selector === ".fo-ln" ? 1 : 0].getBoundingClientRect();
				return { x: mark.x - at.x, y: mark.y - at.y };
			}, selector);
		expect((await from(".fo-ln")).y).toBeCloseTo(0, 0);
		await expect(card(page).locator(".fo-review-was")).toHaveText("Before：let b = 2;");
		await blur(page);
		const table = rows(page).filter({ has: page.locator("table") });
		await enter(page, table);
		await expect(writing(page).locator(".fo-review-words > i")).toHaveCount(1);
		const word = await from('[data-cell="1:1"]');
		expect(word.x).toBeGreaterThanOrEqual(0);
		expect(word.y).toBeGreaterThanOrEqual(0);
		await expect(card(page).locator(".fo-review-cell")).toHaveText("one · btwo");
	});

	const TABLE = "| what | who | state |\n| - | - | - |\n| api | Lin | going |\n| page | Wang | open |\n| test | Zhao | wait |\n";
	const inCell = (page: Page) =>
		page.evaluate(() => document.activeElement?.closest<HTMLElement>("[data-cell]")?.dataset.cell);

	test("one stops writing with a button or Escape, and nothing is decided", async ({ page }) => {
		await open(page, TEXT, KEEPS);
		await propose(page);
		const before = await markdown(page);
		const done = page.locator(".fo-review-done").filter({ visible: true });
		await expect(done).toHaveCount(0);
		const row = friday(page);
		await enter(page, row);
		const middle = async () => {
			const box = (await page.locator(".fo-review-switch").filter({ visible: true }).boundingBox())!;
			return box.x + box.width / 2;
		};
		const at = await middle();
		await expect(done).toHaveText("Done");
		await done.click();
		// Nothing written: as if nobody had been there.
		await expect(writing(page)).toHaveCount(0);
		await expect(done).toHaveCount(0);
		await expect(row).toHaveClass(/is-current/);
		await expect(row).toBeFocused();
		expect(await middle()).toBe(at);
		expect(await markdown(page)).toBe(before);
		// Written in: that stays, still to be decided on.
		await page.keyboard.press("Enter");
		await page.keyboard.type(" Really.");
		await page.keyboard.press("Escape");
		await expect(writing(page)).toHaveCount(0);
		await expect(row).toContainText("Really.");
		await expect(row).toBeFocused();
		await expect(page.locator(".fo-blk.selected")).toHaveCount(0);
		expect((await run(page, (w) => w.decisions)).length).toBe(0);
		// Once more, and the changes are put out of sight.
		await page.keyboard.press("Escape");
		await expect(rows(page)).toHaveCount(0);
	});

	test("Escape closes a menu first", async ({ page }) => {
		await open(page, TEXT, KEEPS);
		await propose(page);
		await enter(page);
		await page.keyboard.type(" /");
		const menu = page.locator(".fo-slash, [role=listbox], .fo-menu").filter({ visible: true }).first();
		await expect(menu).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(menu).toHaveCount(0);
		await expect(writing(page)).toHaveCount(1);
		await page.keyboard.press("Escape");
		await expect(writing(page)).toHaveCount(0);
	});

	test.describe("the order stays, whatever is accepted first", () => {
		/** All there is to read, from the top: the blocks and what is proposed between them. */
		const order = (page: Page) =>
			page.evaluate(() =>
				[...document.querySelectorAll(".fo-blocks :is(.fo-review-row, .fo-blk[data-block-id])")]
					.filter((each) => !each.parentElement?.closest(".fo-review-row"))
					.map((each) => each.querySelector(".fo-rich")?.textContent),
			);
		const ALL = ["Top.", "One a", "One b", "Two a", "Two b", "Three", "End."];
		const three = async (page: Page) => {
			await open(page, "Top.\n\nEnd.\n");
			await page.evaluate(`(async () => {
				const todo = (id, text) => ({ id, type: "todo", props: { checked: false }, content: [{ text }] });
				const { makeChanges } = await import("/review.js");
				const start = window.a.getBlocks();
				const set = (id, ...texts) => ({ id, by: id, changes: makeChanges(start, [start[0], ...texts.map((t, i) => todo(id + i, t)), start[1]]).map((c, i) => ({ ...c, group: "g" + i })) });
				window.sets = [set("one", "One a", "One b"), set("two", "Two a", "Two b"), set("three", "Three")];
				await window.a.review.show(window.sets, { onDecide: (d) => { for (const id of d.changes) window.done = [...(window.done ?? []), d.set + id]; } });
			})()`);
			await expect(rows(page)).toHaveCount(5);
			expect(await order(page)).toEqual(ALL);
		};
		const accept = async (page: Page, text: string) => {
			const row = rows(page).filter({ hasText: text });
			// Pressed once more one would write in it.
			if (!(await row.getAttribute("class"))?.includes("is-current")) await row.click();
			await expect(row).toHaveClass(/is-current/);
			await page.locator(".fo-review-bar").getByRole("button", { name: "Accept" }).click();
			await expect(rows(page).filter({ hasText: text })).toHaveCount(0);
		};
		for (const first of [
			["One a", "One b", "Two a", "Two b", "Three"],
			["Three", "Two b", "Two a", "One b", "One a"],
			["Two a", "One b", "Three", "One a", "Two b"],
		]) {
			test(first.join(", "), async ({ page }) => {
				await three(page);
				for (const text of first) {
					await accept(page, text);
					expect(await order(page)).toEqual(ALL);
				}
			});
			test(`${first.join(", ")}: the host leaves out what is decided`, async ({ page }) => {
				await three(page);
				for (const text of first) {
					await accept(page, text);
					await page.evaluate(`window.a.review.show(
						window.sets.map((s) => ({ ...s, changes: s.changes.filter((c) => !window.done.includes(s.id + c.id)) })).filter((s) => s.changes.length),
						{ onDecide: (d) => { for (const id of d.changes) window.done.push(d.set + id); } })`);
					expect(await order(page)).toEqual(ALL);
				}
			});
		}
		test("all at once", async ({ page }) => {
			await three(page);
			await run(page, (w) => w.a.review.accept(true));
			expect(await order(page)).toEqual(ALL);
		});
		test("one turned down, and taken back", async ({ page }) => {
			await three(page);
			await rows(page).filter({ hasText: "One b" }).click();
			await page.locator(".fo-review-bar").getByRole("button", { name: "Reject" }).click();
			await accept(page, "Two a");
			await accept(page, "One a");
			expect(await order(page)).toEqual(ALL.filter((text) => text !== "One b"));
			await page.locator(".fo-review-bar").getByRole("button", { name: "Take back the last decision" }).click();
			expect(await order(page)).toEqual(ALL.filter((text) => text !== "One b"));
		});
		test("also with one that moves there", async ({ page }) => {
			await open(page, "Top.\n\nEnd.\n\nMoves.\n\nLast.\n");
			await page.evaluate(`window.propose((b) => { const [x] = b.splice(2, 1); b.splice(1, 0, x); }, {}, "one")`);
			await page.evaluate(`window.propose((b) => { b.splice(1, 0, { id: "n", type: "paragraph", props: {}, content: [{ text: "New." }] }); }, {}, "two")`);
			const now = async () => (await order(page)).slice(0, 4);
			expect(await now()).toEqual(["Top.", "Moves.", "New.", "End."]);
			await run(page, (w) => w.a.review.accept());
			expect(await now()).toEqual(["Top.", "Moves.", "New.", "End."]);
			await run(page, (w) => w.a.review.accept());
			expect(await now()).toEqual(["Top.", "Moves.", "New.", "End."]);
		});
	});

	test("what was in a table is said cell by cell, first the one with the caret", async ({ page }) => {
		await page.setViewportSize({ width: 1500, height: 800 });
		await open(page, `Above.\n\n${TABLE}`, KEEPS);
		await page.evaluate(
			`window.propose((b) => {
				const { rows } = b[1].props;
				const say = (r, c, text) => { rows[r][c] = [{ text }]; };
				say(1, 1, "Sun"); say(1, 2, "done"); say(2, 2, "shut"); say(3, 0, "tests"); say(3, 2, "ready");
			}, {}, "one")`,
		);
		const table = rows(page).filter({ has: page.locator("table") });
		await enter(page, table);
		const cells = card(page).locator(".fo-review-cell");
		await writing(page).locator('[data-cell="2:2"]').click();
		await expect(cells).toHaveCount(4);
		// They keep the order of the table; the one with the caret stands out.
		const inOrder = ["api · whoLin", "api · stategoing", "page · stateopen", "Row 4, column 1test", "tests · statewait"];
		const here = card(page).locator(".fo-review-cell.is-here");
		await expect(cells).toHaveText(inOrder.slice(0, 4));
		await expect(here).toHaveText("page · stateopen");
		// Each on a line of its own.
		const tops = await cells.evaluateAll((all) => all.map((cell) => cell.getBoundingClientRect().top));
		expect(new Set(tops).size).toBe(4);
		// To another cell, from the card.
		await cells.first().click();
		expect(await inCell(page)).toBe("1:1");
		await expect(here).toHaveText("api · whoLin");
		await expect(cells).toHaveText(inOrder.slice(0, 4));
		// The rest is there when asked for; the first of a row has no name but its place.
		await card(page).getByRole("button", { name: "1 more" }).click();
		await expect(cells).toHaveCount(5);
		await card(page).getByRole("button", { name: "Show fewer" }).click();
		await expect(cells).toHaveCount(4);
		// One that is not shown comes into sight, at its own place.
		await writing(page).locator('[data-cell="3:2"]').click();
		await expect(cells).toHaveText(inOrder);
		await expect(here).toHaveText("tests · statewait");
		// Where nothing is gone there is none for the caret.
		await writing(page).locator('[data-cell="0:0"]').click();
		await expect(card(page).locator(".is-here")).toHaveCount(0);
	});

	test("a row that is gone from a table is said as one", async ({ page }) => {
		await page.setViewportSize({ width: 1500, height: 800 });
		await open(page, `Above.\n\n${TABLE}`, KEEPS);
		const before = await markdown(page);
		await page.evaluate(`window.propose((b) => { b[1].props.rows.splice(1, 1); }, {}, "one")`);
		const table = rows(page).filter({ has: page.locator("table") });
		// It is that row which is red, and none of those below it.
		await expect(table.locator("td.is-removed")).toHaveText(["api", "Lin", "going"]);
		await expect(table.locator("td.is-modified")).toHaveCount(0);
		await enter(page, table);
		await expect(card(page).locator(".fo-review-cell")).toHaveText("Put backA row that is goneapi, Lin, going");
		// A line where it was, between the two that are there.
		const seam = writing(page).locator(".fo-review-words > i");
		await expect(seam).toHaveCount(1);
		const line = (await seam.boundingBox())!;
		const next = (await writing(page).locator('[data-cell="1:0"]').boundingBox())!;
		expect(Math.abs(line.y + 1 - next.y)).toBeLessThan(2);
		expect(line.width).toBeGreaterThan(200);
		// Put back, and with nothing else changed it is as if it had not been proposed.
		await card(page).getByRole("button", { name: "Put back" }).click();
		await expect(page.locator('[data-cell="1:0"]')).toHaveText("api");
		expect(await inCell(page)).toBe("1:0");
		await expect(page.locator(".fo-review-words > i")).toHaveCount(0);
		// The toolbar of the table is over the text above it.
		await blur(page);
		await expect(rows(page).filter({ has: page.locator("table") })).toHaveCount(0);
		expect(await markdown(page)).toBe(before);
	});

	test("one row and a column are put back, the rest stays proposed", async ({ page }) => {
		await page.setViewportSize({ width: 1500, height: 800 });
		await open(page, `Above.\n\n${TABLE}`, KEEPS);
		await page.evaluate(`window.propose((b) => {
			const { props } = b[1];
			props.rows.splice(1, 1);
			for (const row of props.rows) row.splice(1, 1);
			props.align.splice(1, 1);
			props.rows[1][1] = [{ text: "shut" }];
		}, {}, "one")`);
		await enter(page, rows(page).filter({ has: page.locator("table") }));
		const seams = writing(page).locator(".fo-review-words > i.is-gone");
		await expect(seams).toHaveCount(2);
		const gone = card(page).locator("div.fo-review-cell");
		await expect(gone).toHaveCount(2);
		// Its mark in the table shows which line it is, and does not take the caret.
		const at = await inCell(page);
		await writing(page).locator("i.is-column > button").click();
		await expect(card(page).locator(".is-told")).toContainText("who, Lin, Wang");
		expect(await inCell(page)).toBe(at);
		await gone.filter({ hasText: "column" }).getByRole("button").click();
		await expect(writing(page).locator('[data-cell="0:1"]')).toHaveText("who");
		await expect(seams).toHaveCount(1);
		await gone.getByRole("button").click();
		await expect(seams).toHaveCount(0);
		await expect(writing(page).locator('[data-cell="1:1"]')).toHaveText("Lin");
		// It is one step each, and only what is left is proposed.
		await expect(card(page).locator(".fo-review-cell")).toHaveText(["page · stateopen"]);
		await page.keyboard.press(`${MOD}+z`);
		await expect(seams).toHaveCount(1);
	});

	test.describe("with a finger", () => {
		test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 700 } });
		test("a long card is scrolled, not dragged", async ({ page }) => {
			await open(page, `Above.\n\n${TABLE}`, KEEPS);
			await page.evaluate(`window.propose((b) => {
				const { rows } = b[1].props;
				for (let r = 1; r < 4; r++) for (let c = 0; c < 3; c++) rows[r][c] = [{ text: "new " + r + c }];
			}, {}, "one")`);
			await enter(page, rows(page).filter({ has: page.locator("table") }));
			await writing(page).locator('[data-cell="1:1"]').tap();
			const shown = page.locator(".fo-review-card").filter({ visible: true });
			await shown.locator(".fo-review-more").tap();
			await expect(shown.locator(".fo-review-cell")).toHaveCount(9);
			await page.waitForTimeout(300);
			const box = (await shown.boundingBox())!;
			const client = await page.context().newCDPSession(page);
			const x = box.x + box.width / 2;
			const touch = (type: string, y?: number) =>
				client.send("Input.dispatchTouchEvent", {
					type: type as "touchStart",
					touchPoints: y === undefined ? [] : [{ x, y }],
				});
			for (let swipe = 0; swipe < 4; swipe++) {
				await touch("touchStart", box.y + box.height - 20);
				for (let i = 1; i <= 10; i++) await touch("touchMove", box.y + box.height - 20 - i * 12);
				await touch("touchEnd");
				await page.waitForTimeout(100);
			}
			// To the very last one, and it is where it was.
			await expect(shown.locator(".fo-review-cell").last()).toBeInViewport({ ratio: 0.9 });
			expect(await shown.boundingBox()).toEqual(box);
		});
	});

	test("on a phone only the cell with the caret says how it was", async ({ page }) => {
		await page.setViewportSize({ width: 390, height: 700 });
		await open(page, `Above.\n\n${TABLE}`, KEEPS);
		await page.evaluate(
			`window.propose((b) => { const { rows } = b[1].props; rows[1][2] = [{ text: "done" }]; rows[2][2] = [{ text: "shut" }]; rows[3][2] = [{ text: "ready" }]; }, {}, "one")`,
		);
		await enter(page, rows(page).filter({ has: page.locator("table") }));
		const cells = page.locator(".fo-review-card .fo-review-cell");
		await writing(page).locator('[data-cell="2:2"]').click();
		await expect(cells).toHaveText(["page · stateopen"]);
		// With a way to the others that can be seen.
		const seen = await cells.first().evaluate((cell) => {
			const card = cell.closest(".fo-review-card")!;
			const [box, more] = [card, card.querySelector(".fo-review-more")!].map((of) => of.getBoundingClientRect());
			return more.bottom <= box.bottom && card.scrollHeight <= card.clientHeight + 1;
		});
		expect(seen).toBe(true);
		await writing(page).locator('[data-cell="0:1"]').click();
		await expect(cells).toHaveCount(0);
		await page.getByRole("button", { name: "Before, in 3 places" }).click();
		await expect(cells).toHaveCount(3);
		await cells.nth(2).click();
		expect(await inCell(page)).toBe("3:2");
	});

	test("a to-do is ticked right where it is shown as a change", async ({ page }) => {
		await open(page, "- [ ] Cancel the phone\n- [ ] Pay the rent\n\nThe end.\n", KEEPS);
		const before = await markdown(page);
		await page.evaluate(
			`window.propose((b) => {
				b[0].content = [{ text: "Cancel the internet" }];
				b.splice(2, 0, { id: "new", type: "todo", props: { checked: false }, content: [{ text: "Tell the neighbours" }] });
			}, {}, "one")`,
		);
		const box = (into: string) => page.locator(".fo-blk-todo", { hasText: into }).last().locator(".fo-todo-box");
		const press = async (into: string) => {
			const at = (await box(into).boundingBox())!;
			await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
		};
		// A proposed one, though it is not the current one; and without the caret in it.
		await press("Tell the neighbours");
		await expect(box("Tell the neighbours")).toHaveAttribute("aria-checked", "true");
		await expect(rows(page)).toHaveCount(2);
		expect(await markdown(page)).toContain("- [x] Tell the neighbours");
		// Back again: it is only proposed, as if nobody had been there.
		await press("Tell the neighbours");
		await expect(box("Tell the neighbours")).toHaveAttribute("aria-checked", "false");
		await expect(card(page)).toHaveCount(0);
		expect(await markdown(page)).toBe(before);
		// One's own: ticked, and no longer.
		await press("Pay the rent");
		await expect(rows(page)).toHaveCount(3);
		await rows(page).filter({ hasText: "Pay the rent" }).locator(".fo-rich").click();
		await expect(card(page)).toContainText("Ticked");
		await press("Pay the rent");
		await expect(rows(page)).toHaveCount(2);
		expect(await markdown(page)).toBe(before);
		// Changed and ticked, it is accepted as one.
		await press("Cancel the");
		await page.locator(".fo-review-bar").getByRole("button", { name: "Accept" }).click();
		expect(await markdown(page)).toContain("- [x] Cancel the internet");
		expect((await kept(page)).map((r: unknown[]) => r.slice(0, 3))).toEqual([["Helper", true, true]]);
	});

	test.describe("cards", () => {
		/** Three changes; the second without a reason. */
		const several = (page: Page) =>
			page.evaluate(`window.propose((b, at) => {
				b[at("next week")].content = [{ text: "The meeting is on Friday." }];
				b.splice(at("Old notes"), 1);
				b[at("last paragraph")].content = [{ text: "The very last paragraph." }];
			}, {}, "one").then(() => {
				const [set] = window.sets;
				set.changes[0].why = "It was said"; set.changes[2].why = "It is";
				return window.a.review.show([set]);
			})`);
		const cards = (page: Page) => page.locator(".fo-review-card:visible");
		const ties = (page: Page) => page.locator(".fo-review-ties:not(.fo-review-joins) path:not([d=''])");
		const top = async (at: Locator) => (await at.boundingBox())!.y;

		test("all reasons are beside the text, each with a line to its change", async ({ page }) => {
			await page.setViewportSize(WIDE);
			await open(page, TEXT, KEEPS);
			await several(page);
			await expect(rows(page)).toHaveCount(3);
			await expect(cards(page)).toHaveText(["Helper：It was said", "Helper：It is"]);
			await expect(ties(page)).toHaveCount(2);
			await expect.poll(async () => Math.abs((await top(cards(page).first())) - (await top(rows(page).first())))).toBeLessThan(3);
			// Nothing was said about the second: no card, and no words about who.
			await bar(page).locator(".fo-review-next").click();
			await expect(card(page)).toHaveCount(0);
			await expect(cards(page)).toHaveCount(2);
			// A press on a card goes to its change; its buttons decide on that one.
			await cards(page).last().click();
			await expect(rows(page).last()).toHaveClass(/is-current/);
			await expect(card(page)).toHaveText("Helper：It is");
			await cards(page).first().hover();
			await cards(page).first().getByRole("button", { name: "Accept" }).click();
			expect(await markdown(page)).toContain("on Friday");
			await expect(cards(page)).toHaveCount(1);
		});

		test("cards never cover each other", async ({ page }) => {
			await page.setViewportSize(WIDE);
			await open(page, TEN, KEEPS);
			await page.evaluate(
				`window.propose((b) => { for (const i of [5, 6, 7, 8, 9]) b[i].content = [{ text: "New " + i }]; }, {}, "one").then(() => {
					for (const c of window.sets[0].changes) c.why = "A reason that takes more than a single line beside the text, for " + c.id;
					return window.a.review.show(window.sets);
				})`,
			);
			await expect(cards(page)).toHaveCount(5);
			await bar(page).locator(".fo-review-next").click();
			await bar(page).locator(".fo-review-next").click();
			await expect.poll(async () => Math.abs((await top(card(page))) - (await top(rows(page).nth(2))))).toBeLessThan(3);
			const boxes = await cards(page).evaluateAll((all) => all.map((e) => e.getBoundingClientRect()).sort((a, b) => a.top - b.top).map(({ top, bottom }) => [top, bottom]));
			boxes.slice(1).forEach(([top], i) => { expect(top).toBeGreaterThan(boxes[i][1]); });
		});

		test("one is dragged elsewhere, and its line goes along", async ({ page }) => {
			await page.setViewportSize(WIDE);
			await open(page, TEXT, KEEPS);
			await several(page);
			const at = (await card(page).boundingBox())!;
			const line = await ties(page).first().getAttribute("d");
			await page.mouse.move(at.x + 20, at.y + at.height - 6);
			await page.mouse.down();
			await page.mouse.move(at.x - 60, at.y + 200, { steps: 6 });
			await page.mouse.up();
			const now = (await card(page).boundingBox())!;
			expect(now.x).toBeCloseTo(at.x - 80, 0);
			expect(now.y).toBeGreaterThan(at.y + 150);
			expect(await ties(page).first().getAttribute("d")).not.toBe(line);
			// It stays there, also while another one is the current one.
			await bar(page).locator(".fo-review-next").click();
			expect((await cards(page).first().boundingBox())!.x).toBeCloseTo(now.x, 0);
		});

		test("one that is dragged pushes the others, and they come back", async ({ page }) => {
			await page.setViewportSize(WIDE);
			await open(page, TEN, KEEPS);
			await page.evaluate(
				`window.propose((b) => { for (const i of [2, 4, 6, 8]) b[i].content = [{ text: "New " + i }]; }, {}, "one").then(() => {
					for (const c of window.sets[0].changes) c.why = "A reason for " + c.id;
					return window.a.review.show(window.sets);
				})`,
			);
			await expect(cards(page)).toHaveCount(4);
			const boxes = () =>
				cards(page).evaluateAll((all) =>
					all.map((e) => e.getBoundingClientRect()).map(({ x, top, bottom }) => ({ x, top, bottom })),
				);
			const apart = (all: Array<{ top: number; bottom: number }>) => {
				const sorted = [...all].sort((a, b) => a.top - b.top);
				return Math.min(...sorted.slice(1).map(({ top }, i) => top - sorted[i].bottom));
			};
			const still = async () => {
				let last = "";
				await expect.poll(async () => {
					const now = JSON.stringify(await boxes());
					const same = now === last;
					last = now;
					return same;
				}).toBe(true);
				return boxes();
			};
			const home = await still();
			const x = home[0].x + 20;
			const y = home[0].bottom - 5;
			await page.mouse.move(x, y);
			await page.mouse.down();
			// All the way down, a bit at a time: at rest none is over another.
			for (const by of [20, 45, 70, 100, 140, 180]) {
				await page.mouse.move(x, y + by, { steps: 4 });
				const now = await still();
				expect(now[0].top).toBeCloseTo(home[0].top + by, 0);
				expect(apart(now)).toBeGreaterThanOrEqual(7);
			}
			// Let go there: it stays, and so do the others.
			const down = await still();
			await page.mouse.up();
			expect(await still()).toEqual(down);
			expect(down.slice(1)).not.toEqual(home.slice(1));
			// Taken away, they are back at their changes.
			await page.mouse.down();
			await page.mouse.move(x - 500, y + 180, { steps: 5 });
			await page.mouse.up();
			expect((await still()).slice(1)).toEqual(home.slice(1));
		});

		test("only the current one, when that is wanted", async ({ page }) => {
			await page.setViewportSize(WIDE);
			await open(page, TEXT, '{ review: { cards: "current" } }');
			await several(page);
			await expect(cards(page)).toHaveText(["Helper：It was said"]);
			await bar(page).locator(".fo-review-next").click();
			await expect(cards(page)).toHaveCount(0);
			await bar(page).locator(".fo-review-next").click();
			await expect(cards(page)).toHaveText(["Helper：It is"]);
		});
	});

	test.describe("two change the same block", () => {
		/** By two, each with a text for the block and a reason. */
		const two = (page: Page, first: string, second: string) =>
			page.evaluate(
				`(async () => {
					const say = (text, id, by, why) => window.propose((b, at) => { b[at("next week")].content = [{ text }]; }, {}, id, { by, why });
					await say(${JSON.stringify(first)}, "one", "Ann", "It was said");
					await say(${JSON.stringify(second)}, "two", "Ben", "They get hungry");
				})()`,
			);
		const TOGETHER = [
			"The meeting is on Friday.",
			"The meeting is next week. Bring snacks.",
		] as const;

		test("other words are shown and decided on together", async ({ page }) => {
			await open(page, TEXT, KEEPS);
			const before = await markdown(page);
			await two(page, ...TOGETHER);
			const row = page.locator(".is-modified");
			await expect(row).toHaveCount(1);
			expect(await state(page)).toMatchObject({ count: 1 });
			await expect(row.locator("del")).toHaveText(["next week"]);
			await expect(row.locator("ins")).toHaveText(["on Friday. Bring snacks"]);
			// Who and why, each.
			await expect(card(page).locator(".fo-review-why")).toHaveText([
				"Ann：It was said",
				"Ben：They get hungry",
			]);
			await expect(card(page).locator(".fo-review-others")).toHaveCount(0);

			await bar(page).getByRole("button", { name: "Accept" }).click();
			expect(await markdown(page)).toContain("The meeting is on Friday. Bring snacks.");
			await expect(rows(page)).toHaveCount(0);
			expect((await kept(page)).map((r: unknown[]) => r.slice(0, 3))).toEqual([
				["Ann", true, false],
				["Ben", true, false],
			]);
			// One press, one to take back; both are asked again.
			await page.locator(".fo-review-back").last().click();
			expect(await markdown(page)).toBe(before);
			await expect(row.locator("ins")).toHaveText(["on Friday. Bring snacks"]);
			expect(await state(page)).toMatchObject({ count: 1 });
			expect(await kept(page)).toEqual([]);
			await bar(page).getByRole("button", { name: "Reject" }).click();
			expect(await markdown(page)).toBe(before);
			await expect(rows(page)).toHaveCount(0);
			expect((await kept(page)).map((r: unknown[]) => r[1])).toEqual([false, false]);
		});

		test("one goes on writing in both", async ({ page }) => {
			await open(page, TEXT, KEEPS);
			const before = await markdown(page);
			await two(page, ...TOGETHER);
			await enter(page);
			await blur(page);
			expect(await markdown(page)).toBe(before);
			await expect(card(page).locator(".fo-review-why")).toHaveCount(2);
			await enter(page);
			await page.keyboard.press("End");
			await page.keyboard.type(" Please.");
			await blur(page);
			await expect(rows(page)).toHaveCount(1);
			await expect(card(page).locator(".fo-review-why")).toHaveText([
				"Ann (edited by me)：It was said",
				"Ben (edited by me)：They get hungry",
			]);
			await bar(page).getByRole("button", { name: "Accept" }).click();
			expect(await markdown(page)).toContain("on Friday. Bring snacks. Please.");
			await expect(rows(page)).toHaveCount(0);
			expect((await kept(page)).map((r: unknown[]) => r[0])).toEqual(["Ann", "Ben"]);
		});

		test("the same words: one is chosen, and it says so", async ({ page }) => {
			await open(page, TEXT, KEEPS);
			await two(page, "The meeting is on Friday.", "The meeting is on Sunday.");
			await expect(page.locator(".is-modified")).toHaveCount(1);
			expect(await state(page)).toMatchObject({ count: 2 });
			await expect(page.locator(".fo-review-clash")).toHaveText("!");
			await expect(card(page).locator(".fo-review-choices button b")).toHaveText([
				"change to “The meeting is on Friday…”",
				"change to “The meeting is on Sunday…”",
			]);
			// Without one of them there is nothing to choose.
			await bar(page).getByRole("button", { name: "Reject" }).click();
			await expect(rows(page)).toHaveCount(1);
			await expect(card(page).locator(".fo-review-choices")).toHaveCount(0);
			await expect(page.locator(".fo-review-clash")).toHaveCount(0);
		});

		/** Several versions of one block, from one that proposes them. */
		const versions = (page: Page, more = "") =>
			page.evaluate(`(async () => {
				const before = window.a.getBlocks()[1];
				const say = (option, text, why) => ({ id: option, group: option, option, why, before, after: { ...before, content: [{ text }] }, place: [window.a.getBlocks()[0].id] });
				window.sets = [{ id: "v", by: "Ann", why: "You asked for some", changes: [
					say("Short", "We meet next week."),
					say("Friendly", "The meeting is next week, see you there!", "Warmer"),
					say("Exact", "The meeting is next week, on Monday."),
				] }];
				${more}
				await window.a.review.show(window.sets, { onDecide: (d) => window.decisions.push([d.set, d.changes, d.accepted]) });
			})()`);
		const decisions = (page: Page) => run(page, (w) => w.decisions);

		test("versions of a block: looked at in place, one is taken", async ({ page }) => {
			await open(page, TEXT, KEEPS);
			const before = await markdown(page);
			await versions(page);
			// Also those that would go together are not put together.
			await expect(page.locator(".fo-review-row")).toHaveCount(1);
			await expect(page.locator(".fo-review-clash")).toHaveText("?");
			await expect(card(page)).toContainText("3 versions of this; choose one");
			await expect(card(page).locator(".fo-review-why")).toHaveText("Ann：You asked for some");
			await expect(card(page).locator(".fo-review-choice")).toHaveText(["Short", "FriendlyWarmer", "Exact"]);
			const names = card(page).locator(".fo-review-choice b");
			await expect(names).toHaveText(["Short", "Friendly", "Exact"]);
			await card(page).getByRole("button", { name: "Friendly" }).click();
			await expect(page.locator(".fo-review-row")).toContainText("see you there!");
			expect(await markdown(page)).toBe(before);
			// Nobody chooses for the user.
			await run(page, (w) => w.a.review.accept(true));
			expect(await markdown(page)).toBe(before);
			await view(page, "After").click();
			await expect(page.locator(".fo-review-apart")).toContainText("Short / Friendly / Exact".replaceAll(" / ", ""));
			await page.locator(".fo-review-rest").click();
			await card(page).getByRole("button", { name: "Friendly" }).click();
			await bar(page).getByRole("button", { name: "Accept" }).click();
			expect(await markdown(page)).toContain("next week, see you there!");
			await expect(rows(page)).toHaveCount(0);
			expect((await decisions(page)).sort()).toEqual([
				["v", ["Friendly"], true],
				["v", ["Short", "Exact"], false],
			]);
			await page.evaluate("window.a.review.takeBack(1)");
			await expect(names).toHaveText(["Short", "Friendly", "Exact"]);
			expect(await markdown(page)).toBe(before);
		});

		test("none of the versions, at once and taken back at once", async ({ page }) => {
			await open(page, TEXT, KEEPS);
			await versions(page, `window.sets.push({ id: "z", by: "Ben", changes: [{ id: "z", group: "z", before: window.a.getBlocks()[4], after: { ...window.a.getBlocks()[4], content: [{ text: "The end." }] }, place: [window.a.getBlocks()[3].id] }] });`);
			expect(await state(page)).toMatchObject({ count: 2, index: 0 });
			// They are one place to go to, and to count.
			await card(page).getByRole("button", { name: "Exact" }).click();
			await expect(bar(page).locator(".fo-review-count")).toHaveText("1 / 2");
			await bar(page).locator(".fo-review-next").click();
			await expect(bar(page).locator(".fo-review-count")).toHaveText("2 / 2");
			await expect(page.locator(".fo-review-row.is-current")).toContainText("The last");
			await bar(page).locator(".fo-review-next").click();
			await card(page).getByRole("button", { name: "None of them" }).click();
			await expect(rows(page)).toHaveCount(1);
			await expect(page.locator(".fo-review-row.is-current")).toContainText("The last");
			expect(await decisions(page)).toEqual([["v", ["Short", "Friendly", "Exact"], false]]);
			await page.evaluate("window.a.review.takeBack(1)");
			expect(await state(page)).toMatchObject({ count: 2 });
		});

		test("one turns down a version, and writes in another", async ({ page }) => {
			await open(page, TEXT, KEEPS);
			const before = await markdown(page);
			await versions(page);
			await bar(page).getByRole("button", { name: "Reject" }).click();
			const choices = card(page).locator(".fo-review-choice");
			await expect(choices).toHaveCount(2);
			await card(page).getByRole("button", { name: "Exact" }).click();
			const into = () => page.locator(".fo-review-row .fo-versions-row-body").first().click();
			// To look into it is not to take it.
			await into();
			await expect(choices).toHaveCount(0);
			await blur(page);
			await expect(choices).toHaveCount(2);
			expect(await markdown(page)).toBe(before);
			await into();
			await page.keyboard.press("End");
			await page.keyboard.type(" At ten.");
			// The other one is out of the way, and no conflict.
			expect(await state(page)).toMatchObject({ count: 1 });
			await blur(page);
			await expect(rows(page)).toHaveCount(1);
			await bar(page).getByRole("button", { name: "Accept" }).click();
			expect(await markdown(page)).toContain("on Monday. At ten.");
			await expect(rows(page)).toHaveCount(0);
			expect((await decisions(page)).slice(1).sort()).toEqual([
				["v", ["Exact"], true],
				["v", ["Friendly"], false],
			]);
			// Taken back it is written in still; turned down, there is the other one.
			await page.evaluate("window.a.review.takeBack(1)");
			expect(await state(page)).toMatchObject({ count: 1 });
			await bar(page).getByRole("button", { name: "Reject" }).click();
			expect(await markdown(page)).toBe(before);
			await expect(rows(page)).toHaveCount(1);
			await expect(rows(page)).toContainText("see you there");
		});

		test("to choose for one block leaves what is only next to it", async ({ page }) => {
			await open(page, "Top.\n\nWe need to decide.\n\nEnd.\n", KEEPS);
			const add = `b.splice(1, 1, { id: "new", type: "paragraph", props: {}, content: [{ text: "Tell everyone." }] })`;
			// What goes and what comes there: one, as long as nothing else is known.
			await page.evaluate(`window.propose((b) => { ${add}; }, {}, "one", { by: "Ann" })`);
			expect(await state(page)).toMatchObject({ count: 1 });
			await page.evaluate(`window.propose((b) => { b[1].content = [{ text: "We decide." }]; }, {}, "two", { by: "Ben" })`);
			expect(await state(page)).toMatchObject({ count: 3 });
			await page.locator(".fo-review-row", { has: page.locator(".fo-review-clash") }).click();
			const choices = card(page).locator(".fo-review-choices button");
			await expect(choices.locator("b")).toHaveText(["remove this", "change to “We decide.”"]);
			await choices.last().click();
			// Only that block is in the frame.
			await expect(page.locator(".fo-review-row.is-current")).toHaveCount(1);
			await bar(page).getByRole("button", { name: "Accept" }).click();
			await expect(rows(page)).toHaveCount(1);
			await expect(rows(page)).toContainText("Tell everyone.");
			await expect(rows(page)).toHaveClass(/is-current/);
			await page.evaluate("window.a.review.takeBack(1)");
			expect(await state(page)).toMatchObject({ count: 3 });
			// Also without the other one it stays two: nothing jumps together.
			await choices.last().click();
			await bar(page).getByRole("button", { name: "Reject" }).click();
			expect(await state(page)).toMatchObject({ count: 2 });
			await run(page, (w) => w.a.review.accept(true));
			expect((await markdown(page)).trim()).toBe("Top.\n\nTell everyone.\n\nEnd.");
		});

		test("after a choice the next one is the current one", async ({ page }) => {
			await open(page, "Top.\n\nOne.\n\nTwo.\n\nThree.\n\nFour.\n", KEEPS);
			await page.evaluate(`(async () => {
				const say = (id, ...all) => window.propose((b) => { for (const [i, text] of all) b[i].content = [{ text }]; }, {}, id);
				await say("one", [1, "One, new."], [2, "Two, new."], [3, "Three, new."], [4, "Four, new."]);
				await say("two", [2, "Two, other."]);
			})()`);
			await bar(page).locator(".fo-review-next").click();
			await card(page).locator(".fo-review-choices button").last().click();
			await bar(page).getByRole("button", { name: "Accept" }).click();
			await expect(page.locator(".fo-review-row.is-current")).toContainText("Three");
		});

		test("what was put together on purpose is chosen together, and says so", async ({ page }) => {
			await open(page, "Top.\n\nWe need to decide.\n\nEnd.\n", KEEPS);
			await page.evaluate(`(async () => {
				await window.propose((b) => { b.splice(1, 1); b[1].content = [{ text: "The end." }]; }, {}, "one", { by: "Ann", group: "both" });
				await window.propose((b) => { b[1].content = [{ text: "We decide." }]; }, {}, "two", { by: "Ben" });
			})()`);
			await page.locator(".fo-review-row", { has: page.locator(".fo-review-clash") }).click();
			await expect(card(page).locator(".fo-review-choices button b")).toHaveText([
				"remove this, and 1 more",
				"change to “We decide.”",
			]);
		});

		test("a block cannot go to two places", async ({ page }) => {
			await open(page, "Top.\n\nFirst.\n\nSecond.\n\nMoves.\n", KEEPS);
			await page.evaluate(`(async () => {
				await window.propose((b) => { b.splice(1, 0, b.pop()); }, {}, "one", { by: "Ann" });
				await window.propose((b) => { b.splice(2, 0, b.pop()); }, {}, "two", { by: "Ben" });
			})()`);
			await view(page, "After").click();
			await expect(page.locator(".fo-blocks").getByText("Moves.", { exact: true })).toHaveCount(1);
			await expect(page.locator(".fo-review-apart .fo-review-choice")).toHaveText([
				"move it below “Top.”",
				"move it below “First.”",
			]);
			await page.locator(".fo-review-rest").click();
			await card(page).locator(".fo-review-choices button").last().click();
			await bar(page).getByRole("button", { name: "Accept" }).click();
			await expect(rows(page)).toHaveCount(0);
			expect((await markdown(page)).trim()).toBe("Top.\n\nFirst.\n\nMoves.\n\nSecond.");
		});

		test("one ticks what the other removes: both views say so, and one is chosen", async ({ page }) => {
			await open(page, "- [ ] Tell the team\n- [ ] Pay the rent\n\nThe end.\n", KEEPS);
			const before = await markdown(page);
			await page.evaluate(`(async () => {
				await window.propose((b) => { b[2].content = [{ text: "The very end." }]; }, {}, "zero", { by: "Cat" });
				await window.propose((b) => { b.splice(0, 1); }, {}, "one", { by: "Ann", why: "It is there twice" });
				await window.propose((b) => { b[0].props.checked = true; }, {}, "two", { by: "Ben", why: "It is done" });
			})()`);
			const choices = card(page).locator(".fo-review-choices button");
			// The one that is not chosen for the user is not in what one reads.
			await view(page, "After").click();
			await expect(page.locator(".fo-blocks")).toContainText("Tell the team");
			await expect(page.locator(".fo-blocks")).toContainText("The very end.");
			const apart = page.locator(".fo-review-apart");
			await expect(apart).toHaveCount(1);
			await expect(apart).toContainText("2 changes here; only one of them can be");
			await expect(apart.locator(".fo-review-choice")).toHaveText(["remove this", "tick it"]);
			await expect(page.locator(".fo-review-rest")).toHaveText("1 left for you to choose, not included");
			await expect(page.getByRole("button", { name: "Accept all 1" })).toBeVisible();
			// It leads there, where the same is said.
			await apart.click();
			expect(await state(page)).toMatchObject({ look: "diff" });
			await expect(page.locator(".fo-review-row.is-current")).toBeInViewport();
			await expect(page.locator(".fo-review-row.is-current .fo-review-clash")).toHaveText("!");
			await expect(choices.locator("b")).toHaveText(["remove this", "tick it"]);
			await expect(choices.first()).toHaveAttribute("aria-pressed", "true");
			// The other one, in its place; the order stays.
			await choices.last().click();
			await expect(page.locator(".fo-review-row.is-current")).toHaveClass(/is-modified/);
			await expect(choices.locator("b")).toHaveText(["remove this", "tick it"]);
			await expect(choices.last()).toHaveAttribute("aria-pressed", "true");
			// All that fits leaves it for the user.
			await run(page, (w) => w.a.review.accept(true));
			expect(await markdown(page)).toContain("- [ ] Tell the team");
			expect(await state(page)).toMatchObject({ count: 2 });
			await choices.last().click();
			await bar(page).getByRole("button", { name: "Accept" }).click();
			expect(await markdown(page)).toContain("- [x] Tell the team");
			await expect(rows(page)).toHaveCount(0);
			expect((await kept(page)).map((r: unknown[]) => r.slice(0, 2)).sort()).toEqual([
				["Ann", false],
				["Ben", true],
				["Cat", true],
			]);
			// One decision, one to take back: there are two again.
			await page.evaluate("window.a.review.takeBack(1)");
			expect(await state(page)).toMatchObject({ count: 2 });
			expect(await markdown(page)).toBe(before.replace("The end.", "The very end."));
			await expect(choices).toHaveCount(2);
		});

		test("what belongs to other places brings those along", async ({ page }) => {
			await open(page, TEXT, KEEPS);
			await page.evaluate(`(async () => {
				await window.propose((b, at) => {
					b[at("next week")].content = [{ text: "The meeting is on Friday." }];
					b[at("last paragraph")].content = [{ text: "The last paragraph, on Friday." }];
				}, {}, "one", { by: "Ann", group: "day" });
				await window.propose((b, at) => { b[at("next week")].content = [{ text: "The meeting is next week. Bring snacks." }]; }, {}, "two", { by: "Ben" });
			})()`);
			await expect(rows(page)).toHaveCount(2);
			expect(await state(page)).toMatchObject({ count: 1 });
			await bar(page).getByRole("button", { name: "Accept" }).click();
			expect(await markdown(page)).toContain("on Friday. Bring snacks.");
			expect(await markdown(page)).toContain("The last paragraph, on Friday.");
			await expect(rows(page)).toHaveCount(0);
		});
	});

	test("without room beside the text it is said at the bottom", async ({ page }) => {
		await page.setViewportSize(WIDE);
		await open(page, TEXT, KEEPS);
		await propose(page);
		await expect(card(page)).toHaveClass(/is-beside/);
		await expect(card(page).getByRole("button", { name: "Accept" })).toBeVisible();
		await page.setViewportSize({ width: 900, height: 700 });
		await expect(card(page)).toHaveCount(1);
		await expect(card(page)).toHaveClass(/is-below/);
		await expect(card(page)).toHaveText("Helper：It was said");
		const over = (await card(page).boundingBox())!;
		const under = (await page.locator(".fo-review-bar").boundingBox())!;
		expect(over.y + over.height).toBeLessThan(under.y);
		await enter(page);
		await expect(card(page).locator(".fo-review-was")).toBeVisible();
		await page.setViewportSize(WIDE);
		await expect(card(page)).toHaveClass(/is-beside/);
	});

	test("undo goes back through it, and asks again", async ({ page }) => {
		await open(page, TEXT, KEEPS);
		const before = await markdown(page);
		await propose(page);
		await enter(page, rows(page).filter({ hasText: "Invite" }));
		await page.keyboard.type(" soon");
		await blur(page);
		expect(await markdown(page)).toContain("Invite everyone soon");
		await run(page, (w) => w.a.review.reject());
		expect(await markdown(page)).toBe(before);
		await run(page, (w) => w.a.undo());
		await expect(rows(page).filter({ hasText: "Invite everyone soon" })).toHaveCount(1);
		expect(await kept(page)).toEqual([]);
		await run(page, (w) => w.a.undo());
		await blur(page);
		await expect(rows(page).filter({ hasText: "Invite" })).toHaveCount(1);
		expect(await markdown(page)).toBe(before);
		expect(await state(page)).toMatchObject({ count: 2 });
		await run(page, (w) => w.a.review.accept(true));
		expect(await markdown(page)).toContain("Invite everyone");
		expect((await kept(page)).map((r: unknown[]) => r[2])).toEqual([false, false]);
	});

	test("more that comes in, and leaving, keep what was written", async ({ page }) => {
		await open(page, TEXT, KEEPS);
		await propose(page);
		await enter(page);
		await page.keyboard.type(" At ten.");
		await blur(page);
		// The host shows all that waits again, this one with it.
		await run(page, (w) =>
			w.a.review.show([...w.sets], { onDecide: (d: any) => w.decisions.push([d.set, d.edited, d.accepted]) }),
		);
		await expect(friday(page)).toHaveCount(1);
		await expect(friday(page)).toContainText("At ten.");
		expect(await state(page)).toMatchObject({ count: 2 });
		await run(page, (w) => w.a.review.close());
		expect(await markdown(page)).toContain("on Friday. At ten.");
		expect(await markdown(page)).not.toContain("Invite");
		expect(await run(page, (w) => w.decisions)).toEqual([["one", ["c1"], true]]);
	});

	test("written back to what was there, it is turned down", async ({ page }) => {
		await open(page, TEXT, KEEPS);
		const before = await markdown(page);
		await propose(page);
		await enter(page);
		await page.keyboard.press("ControlOrMeta+a");
		await page.keyboard.type("The meeting is next week.");
		await blur(page);
		await expect(rows(page)).toHaveCount(1);
		expect(await markdown(page)).toBe(before);
		expect((await kept(page)).map((r: unknown[]) => r.slice(0, 2))).toEqual([["Helper", false]]);
	});

	test("read-only, or in conflict, it cannot be written in", async ({ page }) => {
		await open(page, TEXT, KEEPS);
		await propose(page);
		await run(page, (w) => {
			const block = w.a.getBlocks().find((b: object) => JSON.stringify(b).includes("next week"));
			w.a.store.update(block.id, (b: object) => ({ ...b, content: [{ text: "Another day." }] }));
		});
		await enter(page);
		await page.keyboard.type("x");
		expect(await markdown(page)).toContain("Another day.");
		expect(await markdown(page)).not.toContain("Friday");
	});
});

test("undo takes back a rejection too, and then there is nothing left to take back", async ({
	page,
}) => {
	await open(page);
	await three(page);
	await press(page, "Reject");
	await page.locator(".fo-review-row").first().focus();
	await page.keyboard.press("ControlOrMeta+z");
	expect(await state(page)).toMatchObject({ count: 2, decided: 0 });
	await press(page, "Accept");
	await run(page, (w) => w.a.undo());
	expect(await state(page)).toMatchObject({ count: 2, decided: 0 });
	await expect(back(page)).toBeDisabled();
});

test("a few changes are shown one by one, and so are many unless asked", async ({
	page,
}) => {
	await open(page, TEN);
	const say = (to: number, options: string) =>
		page.evaluate(
			`window.propose((b) => { for (let i = 0; i < ${to}; i++) b[i].content = [{ text: "New " + i }]; }, ${options})`,
		);
	await say(4, `{ look: "auto" }`);
	expect(await state(page)).toMatchObject({ look: "diff" });
	await run(page, (w) => w.a.review.close());
	await say(9, "{}");
	expect(await state(page)).toMatchObject({ look: "diff" });
});

/** Whether one just writes, or reviews, can be told, and changed at any time. */
test("the switch says whether what is written is marked", async ({ page }) => {
	await open(page, TEXT, "{ review: { own: true } }");
	const mine = page.locator(".fo-review-row[data-own]");
	const over = page.locator(".fo-review-over");
	const write = async (into: string, more: string) => {
		await text(page, into).last().click();
		await page.keyboard.press("ControlOrMeta+ArrowRight");
		await page.keyboard.type(more);
	};
	const stop = () =>
		page.evaluate(() => (document.activeElement as HTMLElement).blur());
	await write("last paragraph", "x");
	await expect(page.locator(".fo-review-switch")).toHaveCount(0);
	await stop();
	await three(page);
	await expect(rows(page)).toHaveCount(3);
	await expect(view(page, "Changes")).toHaveAttribute("aria-pressed", "true");
	await write("last paragraph", "y");
	// While one writes: the caret stays, and what comes now is not marked.
	await view(page, "Edit").click();
	await expect(rows(page)).toHaveCount(0);
	await page.keyboard.type("z");
	await expect(text(page, "last paragraph")).toContainText("yz");
	await view(page, "Changes").click();
	await expect(rows(page)).toHaveCount(3);
	await stop();
	await expect(mine).toHaveCount(1);
	await expect(mine).toContainText("yz");
	// All are decided: one just writes again.
	await run(page, (w) => w.a.review.accept(true));
	await expect(over).toContainText("Back to writing, nothing is marked");
	await expect(page.locator(".fo-review-switch")).toHaveCount(0);
	await write("Book the room", "z");
	await stop();
	await expect(mine).toHaveCount(0);
	await expect(over).toHaveCount(0);
});

test("the switch leaves the text where it is", async ({ page }) => {
	await open(page);
	await run(page, (w) =>
		w.a.setMarkdown(
			Array.from({ length: 60 }, (_, i) => `Paragraph ${i}.`).join("\n\n"),
		),
	);
	await page.evaluate(`window.propose((b, at) => {
		for (const n of [2, 30, 32]) b[at("Paragraph " + n + ".")].content = [{ text: "Changed " + n + ", and so much longer than it was before that it takes more than one line of the page, wherever it is shown to somebody who reads it on a screen of the usual width." }];
	})`);
	await text(page, "Paragraph 31.").evaluate((element) =>
		element.scrollIntoView({ block: "center" }),
	);
	const top = async () =>
		(await text(page, "Paragraph 31.").boundingBox())?.y as number;
	for (const name of ["Edit", "Changes", "Edit", "After", "Changes"] as const) {
		await view(page, name).click();
		await page.waitForTimeout(100);
		await expect(text(page, "Paragraph 31.")).toBeInViewport();
		expect(await top()).toBeGreaterThan(100);
	}
	// The one that is there is the one to go on with.
	await view(page, "Edit").click();
	await view(page, "Changes").click();
	await expect(bar(page)).toContainText("2 / 3");
});

/** Where something is about to change is shown before it does. */
test.describe("in motion", () => {
	test.use({ contextOptions: { reducedMotion: "no-preference" } });
	const framed = (page: Page) => page.locator(".fo-review-frame");
	const slot = (page: Page) => page.locator(".fo-review-slot");
	const moving = (page: Page) =>
		page.evaluate(
			() =>
				document.querySelector(".fo-blocks")?.getAnimations({ subtree: true })
					.length ?? 0,
		);
	const long = (page: Page) =>
		page.evaluate(() => {
			(window as any).a.setMarkdown(
				Array.from({ length: 60 }, (_, i) => `Paragraph ${i}.`).join("\n\n"),
			);
		});

	test("frames run around the places, clear of each other; then it is there", async ({
		page,
	}) => {
		await open(page);
		await three(page);
		await expect(slot(page)).toHaveCount(1);
		await expect(framed(page)).toHaveCount(3);
		await expect(rows(page)).toHaveCount(0);
		await page.waitForTimeout(700);
		const boxes = await framed(page).evaluateAll((all) =>
			all
				.map((element) => element.getBoundingClientRect())
				.map(({ top, bottom }) => ({ top, bottom }))
				.sort((a, b) => a.top - b.top),
		);
		for (let i = 1; i < boxes.length; i++)
			expect(boxes[i].top - boxes[i - 1].bottom).toBeGreaterThan(5);
		await expect(rows(page)).toHaveCount(3);
		await expect(framed(page)).toHaveCount(0);
		await expect.poll(() => moving(page)).toBe(0);
		// Shown once more they are just there.
		await three(page);
		await expect(rows(page)).toHaveCount(3);
		await expect(framed(page)).toHaveCount(0);
		await bar(page).getByRole("button", { name: "Accept" }).click();
		await expect.poll(() => moving(page)).toBe(0);
		expect(await markdown(page)).toContain("on Friday");
	});

	test("next to a paragraph that is itself changed, a place opens as well", async ({
		page,
	}) => {
		await open(page);
		await three(page);
		await expect(rows(page)).toHaveCount(3);
		await page.evaluate(
			`window.propose((b, at) => { b.splice(at("next week") + 1, 0, { ...structuredClone(b[1]), id: "new", content: [{ text: "Bring your notes." }] }); }, {}, "two")`,
		);
		await expect(slot(page)).toHaveCount(1);
		await expect(slot(page)).toHaveCount(0);
		await expect(
			rows(page).filter({ hasText: "Bring your notes." }),
		).toBeInViewport();
	});

	test("what is about to happen is told by its kind, from the start", async ({
		page,
	}) => {
		await open(page);
		await page.evaluate(`(async () => {
			await window.propose((b, at) => { b[at("next week")].content = [{ text: "The meeting is on Friday." }]; }, {}, "one");
		})()`);
		await expect(rows(page)).toHaveCount(1);
		// Each colour a mark has while the move is on its way, and what it says.
		await page.evaluate(() => {
			const w = window as unknown as { marks: Set<string> };
			w.marks = new Set();
			const look = () => {
				for (const each of document.querySelectorAll<HTMLElement>(".fo-blk[data-review]"))
					w.marks.add(each.dataset.review ?? "");
				requestAnimationFrame(look);
			};
			look();
		});
		await page.evaluate(
			`window.propose((b, at) => { const [x] = b.splice(at("next week"), 1); b.push(x); }, {}, "two")`,
		);
		await expect(slot(page)).toHaveClass(/is-moved/);
		await expect(slot(page)).toContainText("Will move here");
		await expect(slot(page)).toContainText("next week");
		await expect(rows(page).locator(".fo-review-tell")).toHaveText("Will move");
		await expect(rows(page).locator(".fo-review-frame")).toHaveClass(/is-moved/);
		await expect(rows(page)).toHaveCount(2);
		const marks = await page.evaluate(() => [
			...(window as unknown as { marks: Set<string> }).marks,
		]);
		expect(marks.filter((mark) => /^(after|before)$/.test(mark))).toEqual([]);
	});

	test("the one that came last stays in view when more come", async ({
		page,
	}) => {
		await open(page);
		await page.evaluate(
			`window.propose((b) => { b[0].content = [{ text: "Weekend plans" }]; }, {}, "zero")`,
		);
		await expect(rows(page)).toHaveCount(1);
		const say = (text: string, id: string) =>
			page.evaluate(
				`window.propose((b, at) => { b[at("next week")].content = [{ text: ${JSON.stringify(text)} }]; }, {}, "${id}")`,
			);
		const row = page.locator(".is-modified").nth(1);
		await say("The meeting is on Friday.", "one");
		await expect(row).toContainText("Friday");
		await say("The meeting is next week. Bring snacks.", "two");
		await expect(row).toContainText("snacks");
		await page.evaluate(
			`window.propose((b) => { b.push({ ...structuredClone(b[1]), id: "new", content: [{ text: "Something new." }] }); }, {}, "three")`,
		);
		await expect(page.locator(".is-added")).toContainText("Something new.");
		await expect(row).toContainText("snacks");
	});

	test("several in a row are announced as one, and come from the top", async ({
		page,
	}) => {
		await open(page, TEN);
		await page.evaluate(() => {
			const w = window as unknown as { came: string[] };
			w.came = [];
			new MutationObserver(() => {
				for (const row of document.querySelectorAll<HTMLElement>(".fo-review-row")) {
					const key = row.dataset.reviewKey ?? "";
					if (!w.came.includes(key)) w.came.push(key);
				}
			}).observe(document.body, { childList: true, subtree: true });
		});
		await page.evaluate(`window.propose((b) => {
			const fresh = [1, 2, 3].map((i) => ({ ...structuredClone(b[0]), id: "new" + i, content: [{ text: "Fresh " + i }] }));
			for (const i of [1, 2, 3]) b[i].content = [{ text: "New " + i }];
			b.splice(6, 2);
			b.splice(5, 0, ...fresh);
		})`);
		await expect(slot(page)).toHaveCount(1);
		await expect(slot(page)).toContainText("3 new blocks here");
		await expect(page.locator(".fo-review-tell")).toHaveText([
			"3 blocks will change",
			"2 blocks will be removed",
		]);
		await expect(rows(page)).toHaveCount(8);
		const came = await page.evaluate(
			() => (window as unknown as { came: string[] }).came,
		);
		const shown = await rows(page).evaluateAll((all) =>
			(all as HTMLElement[]).map(({ dataset }) => dataset.reviewKey),
		);
		expect(came).toEqual(shown);
	});

	test("the line of a move ends where its rows came to rest", async ({
		page,
	}) => {
		await open(page);
		await page.evaluate(
			`window.propose((b, at) => { const [x] = b.splice(at("last paragraph"), 1); b.splice(1, 0, x); b.splice(3, 0, { ...structuredClone(x), id: "new", content: [{ text: "Something new." }] }); })`,
		);
		await expect(slot(page).filter({ hasText: "Will move here" })).toHaveCount(1);
		// Already then, it leads to the place that is kept for it.
		await expect
			.poll(async () => {
				const line = await page
					.locator(".fo-review-line path")
					.first()
					.boundingBox({ timeout: 300 })
					.catch(() => null);
				const to = await page
					.locator(".fo-review-slot.is-moved")
					.boundingBox({ timeout: 300 })
					.catch(() => null);
				return line && to ? Math.abs(line.y - to.y - 15) < 8 : false;
			})
			.toBe(true);
		await expect(rows(page)).toHaveCount(3);
		const path = page.locator(".fo-review-line path").first();
		const at = (place: string) =>
			page.locator(`.is-moved[data-review-place="${place}"]`).boundingBox();
		await expect
			.poll(async () => {
				const box = await path.boundingBox();
				const to = await at("between");
				const from = await at("leaves");
				if (!box || !to || !from) return false;
				// Its box is a little larger than the line.
				return (
					Math.abs(box.y - to.y - 15) < 6 &&
					Math.abs(box.y + box.height - from.y - 15) < 6
				);
			})
			.toBe(true);
	});

	test("nobody has to wait to decide", async ({ page }) => {
		await open(page);
		await three(page);
		await expect(slot(page)).toHaveCount(1);
		await bar(page).getByRole("button", { name: "Accept" }).click();
		expect(await markdown(page)).toContain("on Friday");
		await expect(rows(page)).toHaveCount(2);
		await expect(framed(page)).toHaveCount(0);
	});

	test("put away, only the marks pulse; the places do when it is opened", async ({
		page,
	}) => {
		await open(page);
		await three(page, "{ open: false }");
		await expect(page.locator('.fo-blk[data-coming="mark"]')).not.toHaveCount(0);
		await expect(framed(page)).toHaveCount(0);
		await expect(page.locator(".fo-blk[data-coming]")).toHaveCount(0);
		await page.evaluate("window.a.review.setOpen(true)");
		await expect(framed(page)).toHaveCount(3);
		await expect(rows(page)).toHaveCount(0);
		await expect(rows(page)).toHaveCount(3);
		await expect(framed(page)).toHaveCount(0);
	});

	test("what is not on the screen waits until one gets there", async ({
		page,
	}) => {
		await open(page);
		await long(page);
		await page.evaluate(`window.propose((b, at) => {
			b[at("Paragraph 1.")].content = [{ text: "Paragraph one." }];
			b.splice(at("Paragraph 30.") + 1, 0, { ...structuredClone(b[2]), id: "new", content: [{ text: "Between." }] });
			b[at("Paragraph 55.")].content = [{ text: "Paragraph fifty-five." }];
		})`);
		await expect(framed(page)).toHaveCount(1);
		await expect(rows(page)).toHaveCount(1);
		await page.waitForTimeout(400);
		await expect(framed(page)).toHaveCount(0);
		// By scrolling: a place opens, and is filled.
		await text(page, "Paragraph 30.").evaluate((element) =>
			element.scrollIntoView({ block: "center" }),
		);
		await expect(slot(page)).toBeInViewport();
		await expect(slot(page)).toHaveCount(0);
		await expect(rows(page).filter({ hasText: "Between." })).toBeInViewport();
		// By the button.
		await bar(page).getByRole("button", { name: "Previous change" }).click();
		await expect(framed(page)).toHaveCount(1);
		await expect(framed(page)).toBeInViewport();
		await expect(rows(page).filter({ hasText: "fifty-five" })).toBeInViewport();
	});

	test("a place behind the buttons is not one that was seen", async ({
		page,
	}) => {
		await open(page);
		await long(page);
		const hidden = await page.evaluate(() => {
			const bottom = innerHeight - 60;
			return [...document.querySelectorAll(".fo-blocks > .fo-blk")].findIndex(
				(element) => element.getBoundingClientRect().bottom > bottom,
			);
		});
		await page.evaluate(`window.propose((b) => {
			b[1].content = [{ text: "Paragraph one." }];
			b.splice(${hidden} + 1, 0, { ...structuredClone(b[2]), id: "new", content: [{ text: "Between." }] });
		})`);
		await expect(rows(page)).toHaveCount(1);
		await expect(slot(page)).toHaveCount(0);
		await page.mouse.move(400, 300);
		await page.mouse.wheel(0, 200);
		await expect(slot(page)).toHaveCount(1);
		await expect(rows(page).filter({ hasText: "Between." })).toBeInViewport();
	});
});

test.describe("the page is closed in the middle of a proposed change", () => {
	/** A host that keeps what is still to be decided on, and shows it again. */
	const again = (page: Page) =>
		page.evaluate(`(async () => {
			const { sets, decided = [] } = JSON.parse(localStorage.asked);
			window.decisions = [];
			await window.a.review.show(
				sets.map((set) => ({ ...set, changes: set.changes.filter(({ id }) => !decided.includes(id)) })),
				{ onDecide: (d) => window.decisions.push([d.set, d.changes.length, d.accepted, Boolean(d.edited), Boolean(d.found)]) },
			);
		})()`);
	/** The first one is current from the start: pressed, one writes in it. */
	const enter = (page: Page) =>
		page.locator(".is-modified.is-current .fo-versions-row-body").first().click();
	const begin = async (page: Page, more = "{}") => {
		await open(page, TEXT, `{ storageKey: "held" }`);
		await page.evaluate(`window.propose((b, at) => {
			const meeting = at("next week");
			b[meeting].content = [{ text: "The meeting is on Friday." }];
			b.splice(at("Old notes"), 1);
			b[at("last paragraph")].content = [{ text: "The very last paragraph." }];
		}, {}, "one", ${more})`);
		await expect(rows(page)).toHaveCount(3);
		await page.evaluate("void (localStorage.asked = JSON.stringify({ sets: window.sets }))");
	};
	const saved = async (page: Page) => {
		// The editor saves by itself, half a second after something changed.
		await page.waitForTimeout(900);
		await page.reload();
		await page.locator(".fo-blocks .fo-blk").first().waitFor();
	};

	for (const [how, more] of [
		["one of several", "{}"],
		["all of them together", '{ group: "all" }'],
	])
		test(`nothing was written: all of it is asked again (${how})`, async ({
			page,
		}) => {
			await begin(page, more);
			const before = await markdown(page);
			await enter(page);
			await expect.poll(() => markdown(page)).not.toBe(before);
			await saved(page);
			expect(await markdown(page)).not.toBe(before);
			await again(page);
			await expect(rows(page)).toHaveCount(3);
			expect(await markdown(page)).toBe(before);
			expect(await run(page, (w) => w.decisions)).toEqual([]);
			// And that is what is saved from then on.
			await saved(page);
			expect(await markdown(page)).toBe(before);
		});

	test("something was written: it is there, and can be accepted or not", async ({
		page,
	}) => {
		await begin(page);
		const before = await markdown(page);
		await enter(page);
		await page.keyboard.type(" Mine.");
		await expect.poll(() => markdown(page)).toContain("Mine.");
		await saved(page);
		await again(page);
		expect(await markdown(page)).toContain("Friday. Mine.");
		expect(await run(page, (w) => w.decisions)).toEqual([]);
		await expect(bar(page)).toContainText("/ 3");
		await run(page, (w) => w.a.review.reject());
		expect(await markdown(page)).toBe(before);
		expect(await run(page, (w) => w.decisions)).toEqual([
			["one", 1, false, true, false],
		]);
	});
});

for (const [where, use] of [
	["a phone", phone],
	["a computer", { viewport: { width: 1440, height: 800 } }],
] as const)
	test.describe(`from one change to the next, on ${where}`, () => {
		test.use({ ...use, contextOptions: { reducedMotion: "no-preference" } });
		test("the text moves once, and to where nothing covers it", async ({
			page,
		}) => {
			const long = Array.from(
				{ length: 40 },
				(_, i) => `Number ${i}. ${"The wind is strong by the sea today. ".repeat(1 + ((i * 7) % 5))}`,
			).join("\n\n");
			await open(page, long);
			await page.evaluate(`window.propose((b) => {
				for (const i of [3, 17, 18, 30]) b[i].content = [{ text: b[i].content[0].text + "And it rains." }];
				b.splice(25, 0, { id: "n", type: "paragraph", props: {}, content: [{ text: "New. ".repeat(20) }] });
			})`);
			const current = page.locator(".fo-review-row.is-current");
			await expect(current).toHaveCount(1);
			for (let left = 4; left; left--) {
				/** Every place the text is painted at, until the change is there. */
				await page.evaluate(() => {
					const port = document.querySelector("[data-scroller]") as HTMLElement;
					const all: number[] = [];
					Object.assign(window, { tops: all, over: false });
					const look = () => {
						// After everything else of this frame.
						setTimeout(() => {
							const top = Math.round(port.scrollTop);
							if (all[all.length - 1] !== top) all.push(top);
						});
						if (!(window as unknown as { over: boolean }).over) requestAnimationFrame(look);
					};
					look();
				});
				await page.waitForTimeout(60);
				await bar(page).getByRole("button", { name: "Accept", exact: true }).click();
				await expect(bar(page)).toContainText(`1 / ${left}`);
				await expect(current).toHaveCount(1);
				await page.waitForTimeout(400);
				const tops = await run(page, (w) => {
					w.over = true;
					return w.tops as number[];
				});
				expect(tops.length).toBeLessThanOrEqual(2);
				const row = await current.boundingBox();
				const over = await bar(page).boundingBox();
				if (!row || !over) throw new Error("not there");
				expect(row.y).toBeGreaterThan(0);
				expect(row.y + row.height).toBeLessThanOrEqual(over.y);
			}
		});
	});
