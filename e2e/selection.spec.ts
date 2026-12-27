import { type CDPSession, expect, type Page, test } from "@playwright/test";
import type {} from "../packages/folio/bench/types";

/**
 * Cross-block character selection in the real editor (wave 2, W2). The IME
 * cases are ported from the T6 spike (e2e/ime-spike.spec.ts): Chinese input
 * is simulated over CDP, with keydown(229) sent separately like a real IME
 * in Chromium. What this can and cannot prove: docs/design/ime-spike.md.
 */

interface BlockText {
	id: string;
	text: string;
}
interface Point {
	blockId: string;
	offset: number;
}
interface DeleteRecord {
	path: string;
	blockId: string;
	offset: number;
	removed: string[];
	focusMoved: boolean;
}
type Step = [key: string, marked: string];
interface Probe {
	log: string[];
	deletes: DeleteRecord[];
	clipboard: Record<string, string>;
}
type ProbeWindow = Window & { __probe: Probe };

const TEXTS = [
	"0123456789",
	"abcdefghij",
	"ABCDEFGHIJ",
	"klmnopqrst",
	"KLMNOPQRST",
];
/** Block `i` of TEXTS, untouched. */
const B = (i: number): [string, string] => [`b${i + 1}`, TEXTS[i]];
const NIHAO: Step[] = [
	["n", "n"],
	["i", "ni"],
	["h", "ni h"],
	["a", "ni ha"],
	["o", "ni hao"],
];
const ZHONG: Step[] = [
	["z", "z"],
	["h", "zh"],
	["o", "zho"],
	["n", "zhon"],
	["g", "zhong"],
];

const rich = (page: Page, id: string) =>
	page.locator(`.fo-blk[data-block-id="${id}"] > .fo-blk-body > .fo-tb > [data-rich]`);

async function open(page: Page, texts: string[] = TEXTS, query = "") {
	await page.goto(`/?bench=4&load=manual${query}`);
	await page.waitForFunction(() => Boolean(window.__folioBench));
	// Monospace text makes vertical caret moves land on predictable offsets.
	await page.addStyleTag({
		content: ".fo-rich { font-family: Menlo, Consolas, monospace !important; }",
	});
	await page.evaluate((list) => {
		window.__folioBench!.editor.setBlocks(
			list.map((text, i) => ({
				id: `b${i + 1}`,
				type: "paragraph",
				props: {},
				content: text ? [{ text }] : [],
			})),
			{ history: false },
		);
	}, texts);
	await expect(rich(page, `b${texts.length}`)).toHaveCount(1);
	await page.evaluate(() => {
		const probe: Probe = { log: [], deletes: [], clipboard: {} };
		(window as unknown as ProbeWindow).__probe = probe;
		const list = document.querySelector(".fo-block-list") as HTMLElement;
		list.addEventListener("folio:selectiondelete", (e) => {
			probe.deletes.push((e as CustomEvent<DeleteRecord>).detail);
			probe.log.push("delete");
		});
		for (const type of ["compositionstart", "compositionupdate", "compositionend"])
			document.addEventListener(type, () => probe.log.push(type), true);
		window.__folioBench!.editor.subscribe(() => probe.log.push("change"));
		// Record what the editor writes to the clipboard.
		for (const type of ["copy", "cut"])
			window.addEventListener(
				type,
				(e) => {
					const data = (e as ClipboardEvent).clipboardData;
					if (!data) return;
					probe.clipboard = { kind: type };
					const setData = data.setData.bind(data);
					data.setData = (format: string, value: string) => {
						probe.clipboard[format] = value;
						setData(format, value);
					};
				},
				true,
			);
	});
}

const probe = (page: Page) =>
	page.evaluate(() => (window as unknown as ProbeWindow).__probe);
const lastDelete = async (page: Page) => (await probe(page)).deletes.at(-1);
const clearLog = (page: Page) =>
	page.evaluate(() => {
		(window as unknown as ProbeWindow).__probe.log = [];
	});

const blocks = (page: Page) =>
	page.evaluate(() =>
		window.__folioBench!.editor
			.getBlocks()
			.map((b) => ({ id: b.id, text: (b.content ?? []).map((r) => r.text).join("") })),
	);
const domBlocks = (page: Page) =>
	page.evaluate(() =>
		Array.from(
			document.querySelectorAll<HTMLElement>(".fo-blocks .fo-blk[data-block-id]"),
		).map((el) => ({
			id: el.dataset.blockId ?? "",
			text:
				el.querySelector(":scope > .fo-blk-body > .fo-tb > [data-rich]")
					?.textContent ?? "",
		})),
	);
const selection = (page: Page) =>
	page.evaluate(() => window.__folioBench!.editor.getSelection());
const textSel = async (page: Page) => {
	const s = await selection(page);
	return s?.kind === "text" ? { anchor: s.anchor, focus: s.focus } : null;
};
const select = (page: Page, anchor: Point, focus: Point) =>
	page.evaluate(
		([a, f]) =>
			window.__folioBench!.editor.setSelection({ kind: "text", anchor: a, focus: f }),
		[anchor, focus] as const,
	);
const at = (blockId: string, offset: number): Point => ({ blockId, offset });
/** Text of every range drawn by the Highlight API, in document order. */
const highlights = (page: Page) =>
	page.evaluate(() =>
		Array.from(CSS.highlights.get("fo-selection") ?? [], (r) =>
			(r as Range).toString(),
		),
	);

/** The focused block and its browser selection, as text offsets. */
const nativeSel = (page: Page) =>
	page.evaluate(() => {
		const el = document.activeElement as HTMLElement | null;
		const block = el?.closest<HTMLElement>(".fo-blk[data-block-id]");
		const sel = document.getSelection();
		if (!el?.matches("[data-rich]") || !block || !sel?.anchorNode || !sel.focusNode)
			return null;
		const offset = (node: Node, at: number) => {
			const range = document.createRange();
			range.selectNodeContents(el);
			range.setEnd(node, at);
			return range.toString().length;
		};
		const anchor = offset(sel.anchorNode, sel.anchorOffset);
		const focus = offset(sel.focusNode, sel.focusOffset);
		return {
			id: block.dataset.blockId ?? "",
			anchor,
			focus,
			start: Math.min(anchor, focus),
			end: Math.max(anchor, focus),
		};
	});

/** Put the caret in a block (through the API) and wait for it. */
async function caret(page: Page, id: string, offset: number) {
	await page.evaluate(
		([blockId, position]) =>
			window.__folioBench!.editor.store.focus(blockId, position),
		[id, offset] as const,
	);
	await expect(rich(page, id)).toBeFocused();
}

/** Viewport point of text offset `offset` in block `id`. */
async function point(page: Page, id: string, offset: number) {
	return rich(page, id).evaluate((el, target) => {
		const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
		let pos = 0;
		while (walker.nextNode()) {
			const node = walker.currentNode as Text;
			if (target <= pos + node.data.length) {
				const range = document.createRange();
				range.setStart(node, target - pos);
				range.collapse(true);
				const r = range.getBoundingClientRect();
				return { x: r.left + 1, y: r.top + r.height / 2 };
			}
			pos += node.data.length;
		}
		const r = el.getBoundingClientRect();
		return { x: r.left + 2, y: r.top + r.height / 2 };
	}, offset);
}

async function shiftClick(page: Page, at: { x: number; y: number }) {
	await page.keyboard.down("Shift");
	await page.mouse.click(at.x, at.y);
	await page.keyboard.up("Shift");
}

/** After pending composition commits settle, the model and the DOM both equal `expected`. */
async function expectDoc(page: Page, expected: Array<[string, string]>) {
	const want = expected.map(([id, text]) => ({ id, text }));
	await expect.poll(() => blocks(page)).toEqual(want);
	await expect.poll(() => domBlocks(page)).toEqual(want);
}

/** `expected` with ids replaced by position checks only for new blocks (ids from newId()). */
async function expectTexts(page: Page, expected: string[]) {
	await expect
		.poll(async () => (await blocks(page)).map((b: BlockText) => b.text))
		.toEqual(expected);
}

function count(log: string[], name: string) {
	return log.filter((entry) => entry === name).length;
}

function keyOf(ch: string) {
	if (ch === " ") return { key: " ", code: "Space", keyCode: 32 };
	const up = ch.toUpperCase();
	return { key: ch, code: `Key${up}`, keyCode: up.charCodeAt(0) };
}

/*
 * Key events leave out nativeVirtualKeyCode: with it set, full Chromium in new
 * headless mode on macOS emits thousands of keydown "Unidentified" events.
 */

/** keydown as Chromium reports a key the IME consumed: key "Process", keyCode 229. */
async function imeKeyDown(cdp: CDPSession, ch: string) {
	await cdp.send("Input.dispatchKeyEvent", {
		type: "rawKeyDown",
		key: "Process",
		code: keyOf(ch).code,
		windowsVirtualKeyCode: 229,
	});
}

async function keyUp(cdp: CDPSession, ch: string) {
	const { key, code, keyCode } = keyOf(ch);
	await cdp.send("Input.dispatchKeyEvent", {
		type: "keyUp",
		key,
		code,
		windowsVirtualKeyCode: keyCode,
	});
}

async function setComposition(cdp: CDPSession, text: string) {
	await cdp.send("Input.imeSetComposition", {
		text,
		selectionStart: text.length,
		selectionEnd: text.length,
	});
}

/** Feed composition steps (each wrapped in keydown(229) / keyup with `keys`), then commit. */
async function compose(
	cdp: CDPSession,
	steps: Step[],
	opts: { keys: boolean; commit?: string },
) {
	for (const [ch, marked] of steps) {
		if (opts.keys) await imeKeyDown(cdp, ch);
		await setComposition(cdp, marked);
		if (opts.keys) await keyUp(cdp, ch);
	}
	if (opts.commit !== undefined) {
		if (opts.keys) await imeKeyDown(cdp, " ");
		await cdp.send("Input.insertText", { text: opts.commit });
		if (opts.keys) await keyUp(cdp, " ");
	}
}

const undo = (page: Page) => page.keyboard.press("ControlOrMeta+z");

test.describe("entering a cross-block selection", () => {
	test("dragging out of the start block switches to an editor-managed selection drawn with the Highlight API", async ({
		page,
	}) => {
		await open(page);
		const from = await point(page, "b1", 4);
		const inside = await point(page, "b1", 7);
		const to = await point(page, "b3", 3);
		await page.mouse.move(from.x, from.y);
		await page.mouse.down();
		await page.mouse.move(inside.x, inside.y, { steps: 3 });
		// Still inside the start block: the browser's own selection.
		expect(await selection(page)).toBeNull();
		expect(await nativeSel(page)).toMatchObject({ id: "b1", anchor: 4, focus: 7 });
		await page.mouse.move(to.x, to.y, { steps: 6 });
		expect(await textSel(page)).toEqual({ anchor: at("b1", 4), focus: at("b3", 3) });
		await page.mouse.up();
		await expect.poll(() => highlights(page)).toEqual(["456789", "abcdefghij", "ABC"]);
		// Focus and a collapsed, invisible native caret wait at the range start.
		await expect
			.poll(() => nativeSel(page))
			.toEqual({ id: "b1", anchor: 4, focus: 4, start: 4, end: 4 });
		await expect(page.locator(".fo-block-list")).toHaveAttribute("data-text-selection", "");
		expect(await rich(page, "b1").evaluate((el) => getComputedStyle(el).caretColor)).toBe(
			"rgba(0, 0, 0, 0)",
		);
	});

	test("moving back into the start block returns to the browser's selection", async ({
		page,
	}) => {
		await open(page);
		const from = await point(page, "b1", 4);
		const away = await point(page, "b3", 3);
		const back = await point(page, "b1", 8);
		await page.mouse.move(from.x, from.y);
		await page.mouse.down();
		await page.mouse.move(away.x, away.y, { steps: 6 });
		expect(await selection(page)).not.toBeNull();
		await page.mouse.move(back.x, back.y, { steps: 6 });
		expect(await selection(page)).toBeNull();
		await page.mouse.up();
		expect(await nativeSel(page)).toMatchObject({ id: "b1", anchor: 4, focus: 8 });
		await expect.poll(() => highlights(page)).toEqual([]);
		await page.keyboard.type("X");
		await expectDoc(page, [["b1", "0123X89"], B(1), B(2), B(3), B(4)]);
	});

	test("Shift+click in another block selects from the caret to the click", async ({
		page,
	}) => {
		await open(page);
		await caret(page, "b3", 3);
		const to = await point(page, "b5", 5);
		await shiftClick(page, to);
		expect(await textSel(page)).toEqual({ anchor: at("b3", 3), focus: at("b5", 5) });
		await expect.poll(() => highlights(page)).toEqual(["DEFGHIJ", "klmnopqrst", "KLMNO"]);
		// The floating format toolbar sits above the selected text, as for a native selection.
		await expect(page.locator(".fo-inline-toolbar")).toBeVisible();
		// A second Shift+click moves the focus end, here before the anchor.
		const back = await point(page, "b1", 2);
		await shiftClick(page, back);
		expect(await textSel(page)).toEqual({ anchor: at("b3", 3), focus: at("b1", 2) });
		await expect.poll(() => nativeSel(page)).toMatchObject({ id: "b1", start: 2, end: 2 });
		await page.keyboard.type("x");
		await expectDoc(page, [["b1", "01xDEFGHIJ"], B(3), B(4)]);
	});

	test("Shift+Arrow crosses block boundaries into a managed selection and back", async ({
		page,
	}) => {
		await open(page);
		await caret(page, "b2", 3);
		await page.keyboard.press("Shift+ArrowRight");
		expect(await selection(page)).toBeNull();
		expect(await nativeSel(page)).toMatchObject({ id: "b2", anchor: 3, focus: 4 });
		await page.keyboard.press("Shift+ArrowDown"); // one-line block: leaves it
		expect(await textSel(page)).toEqual({ anchor: at("b2", 3), focus: at("b3", 4) });
		await page.keyboard.press("Shift+ArrowDown");
		await page.keyboard.press("Shift+ArrowRight");
		expect(await textSel(page)).toEqual({ anchor: at("b2", 3), focus: at("b4", 5) });
		await expect.poll(() => highlights(page)).toEqual(["defghij", "ABCDEFGHIJ", "klmno"]);
		await page.keyboard.press("Shift+ArrowUp");
		expect(await textSel(page)).toEqual({ anchor: at("b2", 3), focus: at("b3", 5) });
		await page.keyboard.press("Shift+ArrowUp"); // back in the anchor block
		expect(await selection(page)).toBeNull();
		expect(await nativeSel(page)).toMatchObject({ id: "b2", anchor: 3, focus: 5 });

		// Shift+Left at a block start crosses as well; focus goes to the range start (b2).
		await caret(page, "b3", 0);
		await page.keyboard.press("Shift+ArrowLeft");
		await page.keyboard.press("Shift+ArrowLeft");
		expect(await textSel(page)).toEqual({ anchor: at("b3", 0), focus: at("b2", 9) });
		await expect.poll(() => nativeSel(page)).toMatchObject({ id: "b2", start: 9, end: 9 });
		await page.keyboard.type("x");
		await expectDoc(page, [B(0), ["b2", "abcdefghixABCDEFGHIJ"], B(3), B(4)]);
		expect(await lastDelete(page)).toMatchObject({
			path: "keydown-printable",
			focusMoved: false,
		});
	});

	test("the API sets one; plain arrows collapse it to either end", async ({ page }) => {
		await open(page);
		await select(page, at("b1", 4), at("b3", 3));
		await expect.poll(() => nativeSel(page)).toEqual({
			id: "b1",
			anchor: 4,
			focus: 4,
			start: 4,
			end: 4,
		});
		await page.keyboard.press("ArrowRight");
		expect(await selection(page)).toBeNull();
		await expect.poll(() => nativeSel(page)).toEqual({
			id: "b3",
			anchor: 3,
			focus: 3,
			start: 3,
			end: 3,
		});
		await select(page, at("b1", 4), at("b3", 3));
		await page.keyboard.press("ArrowLeft");
		await expect.poll(() => nativeSel(page)).toEqual({
			id: "b1",
			anchor: 4,
			focus: 4,
			start: 4,
			end: 4,
		});
		// A range inside one block is the browser's selection.
		await page.evaluate(() =>
			window.__folioBench!.editor.setSelection({
				kind: "text",
				anchor: { blockId: "b2", offset: 1 },
				focus: { blockId: "b2", offset: 4 },
			}),
		);
		expect(await selection(page)).toBeNull();
		await expect.poll(() => nativeSel(page)).toMatchObject({ id: "b2", start: 1, end: 4 });
	});

	test("Esc turns it into a block selection; Cmd/Ctrl+A twice still selects every block", async ({
		page,
	}) => {
		await open(page);
		await select(page, at("b2", 4), at("b4", 3));
		await page.keyboard.press("Escape");
		expect(await selection(page)).toEqual({ kind: "blocks", anchor: "b2", focus: "b4" });
		await expect(page.locator(".fo-blk.selected")).toHaveCount(3);
		await expect(page.locator(".fo-block-list")).toBeFocused();

		await caret(page, "b2", 3);
		await page.keyboard.press("ControlOrMeta+a"); // first: this block, natively
		expect(await selection(page)).toBeNull();
		expect(await nativeSel(page)).toMatchObject({ id: "b2", start: 0, end: 10 });
		await page.keyboard.press("ControlOrMeta+a"); // second: every block
		expect(await selection(page)).toEqual({ kind: "blocks", anchor: "b1", focus: "b5" });
		await expect(page.getByText("已选中 5 个块")).toBeVisible();
		// Typing on a block selection does nothing.
		await page.keyboard.type("Q");
		await expectDoc(page, TEXTS.map((_, i) => B(i)));

		// Cmd/Ctrl+A on a cross-block text selection selects every block too.
		await select(page, at("b2", 4), at("b4", 3));
		await page.keyboard.press("ControlOrMeta+a");
		expect(await selection(page)).toEqual({ kind: "blocks", anchor: "b1", focus: "b5" });
	});

	const grip = (page: Page, id: string) =>
		page.locator(`.fo-blk[data-block-id="${id}"] .fo-grip`);
	async function clickGrip(page: Page, id: string, shift = false) {
		await rich(page, id).hover();
		await grip(page, id).click(shift ? { modifiers: ["Shift"] } : {});
	}
	const range = (anchor: string, focus: string) => ({
		kind: "blocks",
		anchor,
		focus,
	});

	test("clicking a handle on selected text selects every block the text is in", async ({
		page,
	}) => {
		await open(page);
		// Any of the blocks, whichever way the text was selected.
		for (const [from, to, id] of [
			[at("b2", 4), at("b4", 3), "b3"],
			[at("b4", 3), at("b2", 4), "b2"],
			[at("b2", 4), at("b4", 3), "b4"],
		] as const) {
			await select(page, from, to);
			await clickGrip(page, id);
			expect(await selection(page)).toEqual(range("b2", "b4"));
			expect(await highlights(page)).toEqual([]);
			await page.keyboard.press("Escape");
		}
		// The handle of another block takes that one alone.
		await select(page, at("b2", 4), at("b4", 3));
		await clickGrip(page, "b5");
		expect(await selection(page)).toEqual(range("b5", "b5"));
		await page.keyboard.press("Escape");

		// So does turning them into something else, once more to turn them back.
		await select(page, at("b2", 4), at("b4", 3));
		const types = () =>
			page.evaluate(() =>
				window.__folioBench!.editor.getBlocks().map((b) => b.type),
			);
		await clickGrip(page, "b3");
		await page.locator(".fo-turn-grid").getByTitle("待办列表").click();
		expect(await types()).toEqual(["paragraph", "todo", "todo", "todo", "paragraph"]);
		expect(await selection(page)).toEqual(range("b2", "b4"));
		await clickGrip(page, "b3");
		await page.locator(".fo-turn-grid .on").click();
		expect(await types()).toEqual(Array(5).fill("paragraph"));

		// The menu acts on all of them.
		await select(page, at("b2", 4), at("b4", 3));
		await clickGrip(page, "b3");
		await page.getByRole("menuitem", { name: "删除" }).click();
		await expectDoc(page, [B(0), B(4)]);
	});

	test("Shift+click on a handle, or on text with blocks selected, extends the blocks", async ({
		page,
	}) => {
		await open(page);
		await clickGrip(page, "b2");
		await clickGrip(page, "b4", true);
		expect(await selection(page)).toEqual(range("b2", "b4"));
		await expect(page.getByRole("menuitem")).toHaveCount(0);
		await expect(page.locator(".fo-block-list")).toBeFocused();
		// The first block stays, also when the range turns around.
		await clickGrip(page, "b1", true);
		expect(await selection(page)).toEqual(range("b2", "b1"));

		await shiftClick(page, await point(page, "b5", 4));
		expect(await selection(page)).toEqual(range("b2", "b5"));
		expect(await page.evaluate(() => String(getSelection()))).toBe("");
		await expect(page.locator(".fo-block-list")).toBeFocused();

		// From a caret, and from selected text.
		await rich(page, "b3").click();
		expect(await selection(page)).toBeNull();
		await clickGrip(page, "b4", true);
		expect(await selection(page)).toEqual(range("b3", "b4"));
		await select(page, at("b2", 4), at("b3", 3));
		await clickGrip(page, "b5", true);
		expect(await selection(page)).toEqual(range("b2", "b5"));
	});

	test("a drag from the margin beside the text selects blocks", async ({
		page,
	}) => {
		await open(page);
		const top = await point(page, "b2", 0);
		const bottom = await point(page, "b4", 5);
		const box = await page.locator(".fo-block-list").boundingBox();
		if (!box) throw new Error("no list");
		for (const x of [box.x - 50, box.x + box.width + 50]) {
			await page.mouse.move(x, top.y);
			await page.mouse.down();
			await page.mouse.move(x, top.y + 3);
			expect(await selection(page)).toBeNull();
			await page.mouse.move(bottom.x, bottom.y, { steps: 5 });
			await page.mouse.up();
			expect(await selection(page)).toEqual(range("b2", "b4"));
			expect(await page.evaluate(() => String(getSelection()))).toBe("");
			await expect(page.locator(".fo-block-list")).toBeFocused();

			await shiftClick(page, { x, y: (await point(page, "b5", 0)).y });
			expect(await selection(page)).toEqual(range("b2", "b5"));
			await expect(page.locator(".fo-block-list")).toBeFocused();
			// A plain click there lets go.
			await page.mouse.click(x, top.y);
			expect(await selection(page)).toBeNull();
		}
	});

	test("without the Highlight API the selection is painted with an overlay", async ({
		page,
	}) => {
		await page.addInitScript(() => {
			// biome-ignore lint/performance/noDelete: simulate a browser without the API
			delete (CSS as { highlights?: unknown }).highlights;
		});
		await open(page);
		await select(page, at("b1", 4), at("b3", 3));
		await expect(page.locator(".fo-selection-overlay > div")).toHaveCount(3);
		await page.keyboard.press("ArrowLeft");
		await expect(page.locator(".fo-selection-overlay > div")).toHaveCount(0);
	});
});

test.describe("commands over a cross-block selection", () => {
	test("typing a printable key deletes at keydown, the browser inserts it; one undo restores", async ({
		page,
	}) => {
		await open(page);
		await select(page, at("b1", 4), at("b3", 3));
		await page.keyboard.type("XY");
		await expectDoc(page, [["b1", "0123XYDEFGHIJ"], B(3), B(4)]);
		expect(await lastDelete(page)).toMatchObject({
			path: "keydown-printable",
			blockId: "b1",
			removed: ["b2", "b3"],
			focusMoved: false,
		});
		expect(await nativeSel(page)).toMatchObject({ id: "b1", start: 6, end: 6 });
		await undo(page);
		await expectDoc(page, TEXTS.map((_, i) => B(i)));
	});

	test("keys that produce no text leave the selection alone", async ({ page }) => {
		await open(page);
		const cdp = await page.context().newCDPSession(page);
		await select(page, at("b1", 4), at("b3", 3));
		for (const key of ["Shift", "Alt", "Control", "Meta", "F2"])
			await page.keyboard.press(key);
		await cdp.send("Input.dispatchKeyEvent", {
			type: "rawKeyDown",
			key: "Unidentified",
			windowsVirtualKeyCode: 0,
		});
		// Keys an IME takes without composing may arrive as keyCode 229 too.
		const taken = [
			["ShiftLeft", 8],
			["Space", 2],
			["Escape", 0],
			["ArrowDown", 0],
			["CapsLock", 0],
		] as const;
		for (const [code, modifiers] of taken) {
			const event = { key: "Process", code, windowsVirtualKeyCode: 229, modifiers };
			await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...event });
			await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...event });
		}
		expect((await probe(page)).deletes).toEqual([]);
		expect(await textSel(page)).toEqual({ anchor: at("b1", 4), focus: at("b3", 3) });
		await expectDoc(page, TEXTS.map((_, i) => B(i)));
	});

	for (const key of ["Backspace", "Delete"] as const) {
		test(`${key} deletes the selection and merges the end remainder into the start block`, async ({
			page,
		}) => {
			await open(page);
			await select(page, at("b4", 2), at("b2", 5)); // backward
			await page.keyboard.press(key);
			await expectDoc(page, [B(0), ["b2", "abcdemnopqrst"], B(4)]);
			expect(await lastDelete(page)).toMatchObject({
				path: key.toLowerCase(),
				blockId: "b2",
				removed: ["b3", "b4"],
			});
			await page.keyboard.type("!");
			await expectDoc(page, [B(0), ["b2", "abcde!mnopqrst"], B(4)]);
		});
	}

	test("Enter deletes the selection, then splits the start block, as one undo step", async ({
		page,
	}) => {
		await open(page);
		await select(page, at("b1", 4), at("b3", 3));
		await page.keyboard.press("Enter");
		await expectTexts(page, ["0123", "DEFGHIJ", TEXTS[3], TEXTS[4]]);
		const ids = (await blocks(page)).map((b) => b.id);
		expect(ids[0]).toBe("b1");
		await expect(rich(page, ids[1])).toBeFocused();
		expect(await nativeSel(page)).toMatchObject({ id: ids[1], start: 0, end: 0 });
		expect((await lastDelete(page))?.path).toBe("enter");
		await undo(page);
		await expectDoc(page, TEXTS.map((_, i) => B(i)));
	});

	test("copy and cut write Markdown, HTML and the internal format; paste replaces a selection", async ({
		page,
	}) => {
		await open(page);
		await select(page, at("b1", 7), at("b3", 2));
		await page.keyboard.press("ControlOrMeta+c");
		const copied = (await probe(page)).clipboard;
		expect(copied).toMatchObject({
			kind: "copy",
			"text/plain": "789\n\nabcdefghij\n\nAB",
			"text/html": "<p>789</p>\n<p>abcdefghij</p>\n<p>AB</p>",
		});
		expect(
			JSON.parse(copied["application/x-folio-blocks"]).map(
				(b: { content: Array<{ text: string }> }) => b.content.map((r) => r.text).join(""),
			),
		).toEqual(["789", "abcdefghij", "AB"]);
		await expectDoc(page, TEXTS.map((_, i) => B(i)));
		expect(await selection(page)).not.toBeNull();

		await page.keyboard.press("ControlOrMeta+x");
		expect((await probe(page)).clipboard).toMatchObject({
			kind: "cut",
			"text/plain": "789\n\nabcdefghij\n\nAB",
		});
		await expectDoc(page, [["b1", "0123456CDEFGHIJ"], B(3), B(4)]);
		expect((await lastDelete(page))?.path).toBe("cut");

		// Paste over another cross-block selection: replaced, the copied paragraphs become blocks.
		await select(page, at("b4", 2), at("b5", 3));
		await page.keyboard.press("ControlOrMeta+v");
		await expectTexts(page, ["0123456CDEFGHIJ", "kl789", "abcdefghij", "ABNOPQRST"]);
		expect((await blocks(page))[1].id).toBe("b4");
		expect((await lastDelete(page))?.path).toBe("paste");
		// Deletion and paste are one undo step.
		await undo(page);
		await expectDoc(page, [["b1", "0123456CDEFGHIJ"], B(3), B(4)]);

		// The round trip: pasting the copied range at a caret restores the cut text.
		await caret(page, "b1", 7);
		await page.keyboard.press("ControlOrMeta+v");
		await expectTexts(page, ["0123456789", "abcdefghij", "ABCDEFGHIJ", TEXTS[3], TEXTS[4]]);
	});

	test("format shortcuts and the toolbar apply marks to every block in the range", async ({
		page,
	}) => {
		await open(page);
		const markdown = () => page.evaluate(() => window.__folioBench!.editor.getMarkdown());
		await select(page, at("b1", 4), at("b3", 3));
		await page.keyboard.press("ControlOrMeta+b");
		await expect
			.poll(markdown)
			.toBe("0123**456789**\n\n**abcdefghij**\n\n**ABC**DEFGHIJ\n\nklmnopqrst\n\nKLMNOPQRST\n");
		// The selection stays, and the toolbar shows the range as bold.
		expect(await textSel(page)).toEqual({ anchor: at("b1", 4), focus: at("b3", 3) });
		const bold = page.locator(".fo-format-toolbar").getByRole("button", { name: /粗体/ });
		await expect(bold).toHaveAttribute("aria-pressed", "true");
		await bold.click();
		await expect.poll(markdown).toBe(`${TEXTS.join("\n\n")}\n`);
		await page.locator(".fo-format-toolbar").getByRole("button", { name: /斜体/ }).click();
		await expect
			.poll(markdown)
			.toBe("0123*456789*\n\n*abcdefghij*\n\n*ABC*DEFGHIJ\n\nklmnopqrst\n\nKLMNOPQRST\n");
		// One undo per formatting command.
		await undo(page);
		await expect.poll(markdown).toBe(`${TEXTS.join("\n\n")}\n`);
	});
});

test.describe("formatting whole selected blocks", () => {
	const markdown = (page: Page) =>
		page.evaluate(() => window.__folioBench!.editor.getMarkdown());
	const tool = (page: Page, name: RegExp) =>
		page.locator(".fo-format-toolbar").getByRole("button", { name });

	test("the toolbar formats all of their text, one undo each, and they stay selected", async ({
		page,
	}) => {
		await open(page);
		await select(page, at("b1", 4), at("b3", 3));
		await page.keyboard.press("Escape");
		await expect(page.locator(".fo-blk.selected")).toHaveCount(3);
		const rest = "klmnopqrst\n\nKLMNOPQRST\n";
		for (const [name, open, close] of [
			[/粗体/, "**", "**"],
			[/斜体/, "*", "*"],
			[/下划线/, "<u>", "</u>"],
			[/删除线/, "~~", "~~"],
		] as const) {
			await expect(tool(page, name)).toBeEnabled();
			await tool(page, name).click();
			const marked = [0, 1, 2].map((i) => `${open}${TEXTS[i]}${close}\n\n`);
			await expect.poll(() => markdown(page)).toBe(marked.join("") + rest);
			await expect(tool(page, name)).toHaveAttribute("aria-pressed", "true");
			await expect(page.locator(".fo-blk.selected")).toHaveCount(3);
			await undo(page);
			await expect.poll(() => markdown(page)).toBe(`${TEXTS.join("\n\n")}\n`);
			await expect(tool(page, name)).toHaveAttribute("aria-pressed", "false");
		}
		// A link is of a part of one text.
		await expect(tool(page, /链接/)).toBeDisabled();
	});

	test("the shortcuts too, for one block; a second time takes it off", async ({
		page,
	}) => {
		await open(page);
		await rich(page, "b2").click();
		await page.keyboard.press("Escape");
		await expect(page.locator(".fo-blk.selected")).toHaveCount(1);
		await page.keyboard.press("ControlOrMeta+b");
		await expect.poll(() => markdown(page)).toContain("\n\n**abcdefghij**\n\n");
		await page.keyboard.press("ControlOrMeta+b");
		await page.keyboard.press("ControlOrMeta+Shift+x");
		await expect.poll(() => markdown(page)).toContain("\n\n~~abcdefghij~~\n\n");
	});

	test("without text among them there is nothing to format", async ({ page }) => {
		await open(page);
		await page.evaluate(() => {
			const { editor } = window.__folioBench!;
			editor.setMarkdown("一\n\n---\n\n二\n");
			const [, line] = editor.getBlocks();
			editor.setSelection({ kind: "blocks", anchor: line.id, focus: line.id });
		});
		await expect(tool(page, /粗体/)).toBeDisabled();
		await page.evaluate(() => {
			const { editor } = window.__folioBench!;
			const [first, , last] = editor.getBlocks();
			editor.setSelection({ kind: "blocks", anchor: first.id, focus: last.id });
		});
		await tool(page, /粗体/).click();
		await expect.poll(() => markdown(page)).toBe("**一**\n\n---\n\n**二**\n");
	});
});

test.describe("IME over a cross-block selection", () => {
	test("keydown(229) deletes before the composition starts; deletion and commit are one undo step", async ({
		page,
	}) => {
		await open(page);
		const cdp = await page.context().newCDPSession(page);
		await select(page, at("b1", 4), at("b3", 3));
		await clearLog(page);

		await imeKeyDown(cdp, "n");
		// Deleted and merged before the IME has produced anything.
		expect(await domBlocks(page)).toEqual([
			{ id: "b1", text: "0123DEFGHIJ" },
			{ id: "b4", text: TEXTS[3] },
			{ id: "b5", text: TEXTS[4] },
		]);
		expect(await nativeSel(page)).toMatchObject({ id: "b1", start: 4, end: 4 });
		await setComposition(cdp, "n");
		await keyUp(cdp, "n");
		await compose(cdp, NIHAO.slice(1), { keys: true });

		// Mid-composition: the marked text sits at the start point; the model is untouched.
		expect((await domBlocks(page))[0]).toEqual({ id: "b1", text: "0123ni haoDEFGHIJ" });
		expect((await blocks(page))[0]).toEqual({ id: "b1", text: "0123DEFGHIJ" });

		await imeKeyDown(cdp, " ");
		await cdp.send("Input.insertText", { text: "你好" });
		await keyUp(cdp, " ");
		await expectDoc(page, [["b1", "0123你好DEFGHIJ"], B(3), B(4)]);
		expect(await nativeSel(page)).toMatchObject({ id: "b1", start: 6, end: 6 });
		expect(await lastDelete(page)).toMatchObject({
			path: "keydown-ime",
			blockId: "b1",
			removed: ["b2", "b3"],
			focusMoved: false,
		});
		const { log } = await probe(page);
		expect(count(log, "compositionstart")).toBe(1);
		expect(count(log, "compositionend")).toBe(1);
		expect(log.indexOf("delete")).toBeLessThan(log.indexOf("compositionstart"));
		// Two document changes: the deletion, then the composed text after compositionend.
		expect(count(log, "change")).toBe(2);
		expect(log.lastIndexOf("change")).toBeGreaterThan(log.indexOf("compositionend"));

		await undo(page);
		await expectDoc(page, TEXTS.map((_, i) => B(i)));
	});

	test("compositionstart fallback deletes when no keydown(229) arrives", async ({ page }) => {
		await open(page);
		const cdp = await page.context().newCDPSession(page);
		await select(page, at("b1", 4), at("b3", 3));
		await clearLog(page);
		await compose(cdp, NIHAO.slice(0, 1), { keys: false });
		expect(await domBlocks(page)).toEqual([
			{ id: "b1", text: "0123nDEFGHIJ" },
			{ id: "b4", text: TEXTS[3] },
			{ id: "b5", text: TEXTS[4] },
		]);
		await compose(cdp, NIHAO.slice(1), { keys: false, commit: "你好" });
		await expectDoc(page, [["b1", "0123你好DEFGHIJ"], B(3), B(4)]);
		expect(await nativeSel(page)).toMatchObject({ id: "b1", start: 6, end: 6 });
		expect(await lastDelete(page)).toMatchObject({
			path: "compositionstart",
			focusMoved: false,
		});
		const { log } = await probe(page);
		// The deletion ran inside the compositionstart handler, and the composition carried on.
		expect(log.indexOf("compositionstart")).toBeLessThan(log.indexOf("delete"));
		expect(log.indexOf("delete")).toBeLessThan(log.indexOf("compositionupdate"));
		expect(count(log, "compositionstart")).toBe(1);
	});

	test("text inserted without a keydown (emoji picker, dictation) goes through the beforeinput fallback", async ({
		page,
	}) => {
		await open(page);
		const cdp = await page.context().newCDPSession(page);
		await select(page, at("b1", 4), at("b3", 3));
		await cdp.send("Input.insertText", { text: "😀" });
		await expectDoc(page, [["b1", "0123😀DEFGHIJ"], B(3), B(4)]);
		expect((await lastDelete(page))?.path).toBe("beforeinput");
		expect(await nativeSel(page)).toMatchObject({ id: "b1", start: 6, end: 6 });
		await undo(page);
		await expectDoc(page, TEXTS.map((_, i) => B(i)));
	});

	test("a backward drag moves the caret to the range start; IME input then replaces the selection", async ({
		page,
	}) => {
		await open(page);
		const cdp = await page.context().newCDPSession(page);
		const from = await point(page, "b4", 6);
		const to = await point(page, "b2", 2);
		await page.mouse.move(from.x, from.y);
		await page.mouse.down();
		await page.mouse.move(to.x, to.y, { steps: 8 });
		await page.mouse.up();
		expect(await textSel(page)).toEqual({ anchor: at("b4", 6), focus: at("b2", 2) });
		await expect
			.poll(() => nativeSel(page))
			.toEqual({ id: "b2", anchor: 2, focus: 2, start: 2, end: 2 });
		await compose(cdp, NIHAO, { keys: true, commit: "你好" });
		await expectDoc(page, [B(0), ["b2", "ab你好qrst"], B(4)]);
		expect(await lastDelete(page)).toMatchObject({
			path: "keydown-ime",
			blockId: "b2",
			removed: ["b3", "b4"],
			focusMoved: false,
		});
	});

	test("composition at block boundaries", async ({ page }) => {
		await open(page);
		const cdp = await page.context().newCDPSession(page);
		// From the very end of b1 to the very start of b3: b2 goes, b3 is merged whole.
		await select(page, at("b1", 10), at("b3", 0));
		await compose(cdp, NIHAO, { keys: true, commit: "你好" });
		await expectDoc(page, [["b1", "0123456789你好ABCDEFGHIJ"], B(3), B(4)]);
		// Whole blocks, start of b4 to end of b5: the start block is empty when the IME starts.
		await select(page, at("b4", 0), at("b5", 10));
		await compose(cdp, ZHONG, { keys: true, commit: "中" });
		await expectDoc(page, [
			["b1", "0123456789你好ABCDEFGHIJ"],
			["b4", "中"],
		]);
		// A caret (no selection) at the start and at the end of a block.
		await caret(page, "b4", 0);
		await compose(
			cdp,
			[
				["w", "w"],
				["e", "we"],
				["n", "wen"],
			],
			{ keys: true, commit: "文" },
		);
		await expectDoc(page, [
			["b1", "0123456789你好ABCDEFGHIJ"],
			["b4", "文中"],
		]);
		await caret(page, "b1", 22);
		await compose(
			cdp,
			[
				["l", "l"],
				["e", "le"],
			],
			{ keys: true, commit: "了" },
		);
		await expectDoc(page, [
			["b1", "0123456789你好ABCDEFGHIJ了"],
			["b4", "文中"],
		]);
	});

	test("composition in empty blocks and across an empty end block", async ({ page }) => {
		await open(page, ["", "abc", ""]);
		const cdp = await page.context().newCDPSession(page);
		await caret(page, "b1", 0);
		await compose(cdp, NIHAO, { keys: true, commit: "你好" });
		await expectDoc(page, [
			["b1", "你好"],
			["b2", "abc"],
			["b3", ""],
		]);
		await select(page, at("b1", 2), at("b3", 0));
		await compose(cdp, ZHONG, { keys: true, commit: "中" });
		await expectDoc(page, [["b1", "你好中"]]);
	});

	test("a partial commit followed by more composition lands in order", async ({ page }) => {
		await open(page);
		const cdp = await page.context().newCDPSession(page);
		await select(page, at("b2", 2), at("b4", 8));
		await clearLog(page);
		await compose(cdp, [...NIHAO, ["m", "ni hao m"], ["a", "ni hao ma"]], { keys: true });
		await cdp.send("Input.insertText", { text: "你好" }); // commit the first word…
		await setComposition(cdp, "ma"); // …and keep composing the rest
		await cdp.send("Input.insertText", { text: "吗" });
		await expectDoc(page, [B(0), ["b2", "ab你好吗st"], B(4)]);
		expect(count((await probe(page)).log, "compositionstart")).toBe(2);
	});

	test("cancelling the composition leaves the selection deleted; one undo brings it back", async ({
		page,
	}) => {
		await open(page);
		const cdp = await page.context().newCDPSession(page);
		await select(page, at("b1", 4), at("b3", 3));
		await compose(cdp, NIHAO.slice(0, 2), { keys: true });
		await setComposition(cdp, ""); // Esc in the IME
		await expectDoc(page, [["b1", "0123DEFGHIJ"], B(3), B(4)]);
		await expect.poll(() => nativeSel(page)).toMatchObject({ id: "b1", start: 4, end: 4 });
		await undo(page);
		await expectDoc(page, TEXTS.map((_, i) => B(i)));
	});

	test("Enter reported with keyCode 229 after a commit (as Safari does) does not split the block", async ({
		page,
	}) => {
		await open(page);
		const cdp = await page.context().newCDPSession(page);
		await caret(page, "b2", 3);
		await compose(cdp, NIHAO, { keys: false, commit: "你好" });
		await cdp.send("Input.dispatchKeyEvent", {
			type: "rawKeyDown",
			key: "Enter",
			code: "Enter",
			windowsVirtualKeyCode: 229,
		});
		await cdp.send("Input.dispatchKeyEvent", {
			type: "keyUp",
			key: "Enter",
			code: "Enter",
			windowsVirtualKeyCode: 13,
		});
		await expectDoc(page, [B(0), ["b2", "abc你好defghij"], B(2), B(3), B(4)]);
	});

	test("a change to the composing block from outside waits until the composition ends", async ({
		page,
	}) => {
		await open(page);
		const cdp = await page.context().newCDPSession(page);
		await caret(page, "b2", 5);
		await clearLog(page);
		await compose(cdp, ZHONG, { keys: true });
		// E.g. a programmatic edit: the model changes now, the composing DOM does not.
		await page.evaluate(() =>
			window.__folioBench!.editor.store.update("b2", (b) => ({
				...b,
				content: [{ text: `R${(b.content ?? []).map((r) => r.text).join("")}` }],
			})),
		);
		expect((await domBlocks(page))[1]).toEqual({ id: "b2", text: "abcdezhongfghij" });
		expect((await blocks(page))[1]).toEqual({ id: "b2", text: "Rabcdefghij" });
		await compose(
			cdp,
			[
				["w", "zhong w"],
				["e", "zhong we"],
				["n", "zhong wen"],
			],
			{ keys: true, commit: "中文" },
		);
		// The composed text goes in at the composition start of the new value.
		await expectDoc(page, [B(0), ["b2", "Rabcd中文efghij"], B(2), B(3), B(4)]);
		expect(count((await probe(page)).log, "compositionstart")).toBe(1);
	});
});

for (const order of ["webkit", "gecko"] as const) {
	test(`event order simulation (${order}): the composed text is read after the browser writes it`, async ({
		page,
	}) => {
		await open(page);
		await caret(page, "b2", 5);
		const changes: string[] = await page.evaluate(async (engine) => {
			const seen: string[] = [];
			const editor = window.__folioBench!.editor;
			const off = editor.subscribe(() =>
				seen.push(
					(editor.getBlocks()[1].content ?? []).map((r) => r.text).join(""),
				),
			);
			const el = document.querySelector(
				'.fo-blk[data-block-id="b2"] [data-rich]',
			) as HTMLElement;
			const text = el.firstChild as Text;
			const fire = (e: Event) => el.dispatchEvent(e);
			const input = (inputType: string, data: string, isComposing: boolean) =>
				fire(new InputEvent("input", { bubbles: true, inputType, data, isComposing }));
			fire(new CompositionEvent("compositionstart", { bubbles: true, data: "" }));
			text.insertData(5, "ni hao");
			input("insertCompositionText", "ni hao", true);
			if (engine === "webkit") {
				// compositionend while the DOM still holds the marked text, then the commit.
				fire(new CompositionEvent("compositionend", { bubbles: true, data: "你好" }));
				text.replaceData(5, 6, "你好");
				input("insertFromComposition", "你好", false);
			} else {
				// Commit first, compositionend, then a final input with isComposing false.
				text.replaceData(5, 6, "你好");
				fire(new CompositionEvent("compositionend", { bubbles: true, data: "你好" }));
				input("insertCompositionText", "你好", false);
			}
			await new Promise((resolve) => setTimeout(resolve, 50));
			off();
			return seen;
		}, order);
		// The marked pinyin never reached the model: exactly one change, with the committed text.
		expect(changes).toEqual(["abcde你好fghij"]);
		await expectDoc(page, [B(0), ["b2", "abcde你好fghij"], B(2), B(3), B(4)]);
	});
}

test("in a 10,000-block document, a drag from the top auto-scrolls far down; Backspace deletes the range", async ({
	page,
}) => {
	const SIZE = 10_000;
	await page.goto(`/?bench=${SIZE}&seed=1`);
	await page.waitForFunction(() => window.__folioBench?.status === "ready");
	const scroller = page.locator(".fo-editor-scroller");
	const first = page.locator('.fo-blocks-virtual [data-virtual-index="0"] [data-rich]').first();
	await expect(first).toBeVisible();
	const box = await first.boundingBox();
	const port = await scroller.boundingBox();
	if (!box || !port) throw new Error("The editor is missing");
	const ids = await page.evaluate(() => window.__folioBench!.editor.getBlocks().map((b) => b.id));
	const range = () =>
		page.evaluate(() => {
			const r = window.__folioBench!.editor.store.textRange();
			return r ? { startIndex: r.startIndex, endIndex: r.endIndex, start: r.start } : null;
		});
	await page.mouse.move(box.x + 4, box.y + box.height / 2);
	await page.mouse.down();
	await page.mouse.move(box.x + 40, port.y + port.height / 2, { steps: 6 });
	// Hold the pointer at the bottom edge: the editor scrolls and keeps extending the range.
	await page.mouse.move(box.x + 40, port.y + port.height - 4, { steps: 4 });
	await expect.poll(async () => (await range())?.endIndex ?? 0, { timeout: 20_000 }).toBeGreaterThan(150);
	// Then far down at once (wheel while dragging): the range follows into newly mounted blocks.
	await page.mouse.wheel(0, 120_000);
	await expect.poll(async () => (await range())?.endIndex ?? 0, { timeout: 20_000 }).toBeGreaterThan(1_000);
	await page.mouse.up();
	const selected = await range();
	if (!selected) throw new Error("No text selection");
	expect(selected.startIndex).toBe(0);
	expect(selected.start.blockId).toBe(ids[0]);
	const endId = ids[selected.endIndex];
	// Both ends stay mounted; the visible part of the range is drawn.
	await expect(page.locator(`[data-block-id="${ids[0]}"]`)).toHaveCount(1);
	await expect(page.locator(`[data-block-id="${endId}"]`)).toHaveCount(1);
	await expect.poll(async () => (await highlights(page)).length).toBeGreaterThan(3);
	expect(await page.locator(".fo-blocks-virtual [data-virtual-index]").count()).toBeLessThan(200);

	await page.keyboard.press("Backspace");
	await expect
		.poll(() => page.evaluate(() => window.__folioBench!.editor.getBlocks().length))
		.toBe(SIZE - selected.endIndex);
	const after = await page.evaluate(() => {
		const editor = window.__folioBench!.editor;
		return {
			first: editor.getBlocks()[0].id,
			second: editor.getBlocks()[1].id,
			selection: editor.getSelection(),
		};
	});
	expect(after.first).toBe(ids[0]);
	expect(after.second).toBe(ids[selected.endIndex + 1]);
	expect(after.selection).toBeNull();
	await expect(page.locator(`[data-block-id="${ids[0]}"] [data-rich]`)).toBeFocused();
	await undo(page);
	await expect
		.poll(() => page.evaluate(() => window.__folioBench!.editor.getBlocks().length))
		.toBe(SIZE);
});
