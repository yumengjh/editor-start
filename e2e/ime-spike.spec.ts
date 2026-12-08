import { type CDPSession, expect, type Page, test } from "@playwright/test";

/**
 * IME × editor-managed cross-block selection spike (wave 1, T6), run against
 * prototypes/ime-selection/index.html by playwright.spike.config.ts.
 *
 * Chinese input is simulated over CDP: Input.imeSetComposition drives the
 * composition and Input.insertText commits it. Both reach the renderer through
 * the same IPC that a platform IME uses, but the OS IME itself is skipped, so
 * keydown(229) has to be sent separately (Input.dispatchKeyEvent) to imitate the
 * real key sequence. What this can and cannot prove: docs/design/ime-spike.md.
 */

interface Point {
	id: string;
	offset: number;
}
interface BlockText {
	id: string;
	text: string;
}
interface LogEntry {
	t: number;
	kind: string;
	msg: string;
	detail: string;
}
interface SpikeState {
	mode: "native" | "managed" | "composing";
	composing: { id: string; from: number; deferred: string[] } | null;
	pendingCommit: boolean;
	lastDelete: {
		path: string;
		id: string;
		offset: number;
		removed: string[];
		focusMoved: boolean;
		dom: string;
	} | null;
	lastCommit: {
		id: string;
		text: string | null;
		from?: number;
		deferred: number;
		rendered?: boolean;
		trigger: string;
		lost?: string;
	} | null;
	lastClipboard: {
		kind: string;
		text: string;
		html: string;
		json: string;
		custom: boolean;
	} | null;
}
type SpikeWindow = Window & {
	spike: Record<string, (...args: unknown[]) => unknown>;
};
type Step = [key: string, marked: string];

const TEXTS = [
	"0123456789",
	"abcdefghij",
	"ABCDEFGHIJ",
	"klmnopqrst",
	"KLMNOPQRST",
];
/** Block `i` of TEXTS, untouched: [id, text]. */
const B = (i: number): [string, string] => [`b${i + 1}`, TEXTS[i]];
/** "nihao" as macOS Pinyin shows it in the marked text. */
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

// e2e/ is also scanned by the main playwright.config.ts (http baseURL): only run under the spike config.
test.skip(
	({ baseURL }) => !baseURL?.startsWith("file:"),
	"run with playwright.spike.config.ts",
);

// Keep the prototype's event log of every failed test (and print it with SPIKE_LOG=1).
test.afterEach(async ({ page }, info) => {
	if (info.status === info.expectedStatus && !process.env.SPIKE_LOG) return;
	const log = await logOf(page).catch(() => [] as LogEntry[]);
	const text = log
		.map(
			(e) =>
				`${e.t.toFixed(1).padStart(9)}  ${e.kind.padEnd(7)} ${e.msg}  ${e.detail}`,
		)
		.join("\n");
	await info.attach("event-log", { body: text, contentType: "text/plain" });
	if (process.env.SPIKE_LOG)
		console.log(`--- ${info.title} [${info.project.name}]\n${text}`);
});

function call<T = unknown>(
	page: Page,
	method: string,
	...args: unknown[]
): Promise<T> {
	return page.evaluate(
		([name, list]) => (window as unknown as SpikeWindow).spike[name](...list),
		[method, args] as const,
	) as Promise<T>;
}

async function open(page: Page, query = "", texts: string[] = TEXTS) {
	await page.goto(`index.html${query}`);
	// Monospace text makes vertical caret moves land on predictable offsets.
	await page.addStyleTag({
		content: ".blk { font-family: Menlo, Consolas, monospace !important; }",
	});
	await call(page, "reset", texts);
}

const blocks = (page: Page) => call<BlockText[]>(page, "blocks");
const domBlocks = (page: Page) => call<BlockText[]>(page, "dom");
const state = (page: Page) => call<SpikeState>(page, "state");
const logOf = (page: Page) => call<LogEntry[]>(page, "log");
const point = (page: Page, id: string, offset: number) =>
	call<{ x: number; y: number }>(page, "point", id, offset);
const select = (page: Page, anchor: Point, focus: Point) =>
	call(page, "setSelection", anchor, focus);
const nativeSel = (page: Page) =>
	call<{
		id: string;
		anchor: number;
		focus: number;
		start: number;
		end: number;
	} | null>(page, "native");

/** After pending commits settle, the model and the DOM both equal `expected`. */
async function expectDoc(page: Page, expected: Array<[string, string]>) {
	await call(page, "settle");
	const want = expected.map(([id, text]) => ({ id, text }));
	expect(await blocks(page)).toEqual(want);
	expect(await domBlocks(page)).toEqual(want);
}

/** Counts and first positions of the composition landmarks in the page log. */
function landmarks(log: LogEntry[]) {
	const names = log.map((e) =>
		["delete", "commit", "warn"].includes(e.kind) ? e.kind : e.msg,
	);
	return {
		count: (name: string) => names.filter((n) => n === name).length,
		first: (name: string) => names.indexOf(name),
	};
}

function keyOf(ch: string) {
	if (ch === " ") return { key: " ", code: "Space", keyCode: 32 };
	const up = ch.toUpperCase();
	return { key: ch, code: `Key${up}`, keyCode: up.charCodeAt(0) };
}

/*
 * Key events below deliberately leave out nativeVirtualKeyCode: with it set, the
 * full Chromium build in new headless mode on macOS keeps emitting thousands of
 * keydown "Unidentified" (keyCode 0) events per second after the key goes down.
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

/**
 * Feed composition steps, then commit `commit` if given. With `keys`, each
 * keystroke is wrapped in keydown(229) / keyup like a real IME in Chromium;
 * without, only composition events arrive (as with CDP alone).
 */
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
		if (opts.keys) await imeKeyDown(cdp, " "); // space picks the first candidate
		await cdp.send("Input.insertText", { text: opts.commit });
		if (opts.keys) await keyUp(cdp, " ");
	}
}

test.describe("managed cross-block selection", () => {
	test("dragging out of the start block switches to a managed selection drawn with the Highlight API", async ({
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
		expect(await call(page, "selection")).toBeNull();
		expect(await nativeSel(page)).toMatchObject({
			id: "b1",
			anchor: 4,
			focus: 7,
		});
		await page.mouse.move(to.x, to.y, { steps: 6 });
		expect(await call(page, "selection")).toEqual({
			anchor: { id: "b1", offset: 4 },
			focus: { id: "b3", offset: 3 },
		});
		await page.mouse.up();
		expect(await call(page, "highlights")).toEqual([
			"456789",
			"abcdefghij",
			"ABC",
		]);
		// Keyboard focus and a collapsed, invisible native caret wait at the range start.
		expect(await nativeSel(page)).toEqual({
			id: "b1",
			anchor: 4,
			focus: 4,
			start: 4,
			end: 4,
		});
		await expect(page.locator("#editor")).toHaveClass(/managed/);
		const caretColor = await page
			.locator('.blk[data-id="b1"]')
			.evaluate((el) => getComputedStyle(el).caretColor);
		expect(caretColor).toBe("rgba(0, 0, 0, 0)");
		expect(
			await page.evaluate(() => CSS.highlights.has("spike-selection")),
		).toBe(true);
	});

	test("moving back into the start block returns to a native selection", async ({
		page,
	}) => {
		await open(page);
		const from = await point(page, "b1", 4);
		const away = await point(page, "b3", 3);
		const back = await point(page, "b1", 8);
		await page.mouse.move(from.x, from.y);
		await page.mouse.down();
		await page.mouse.move(away.x, away.y, { steps: 6 });
		expect(await call(page, "selection")).not.toBeNull();
		await page.mouse.move(back.x, back.y, { steps: 6 });
		expect(await call(page, "selection")).toBeNull();
		await page.mouse.up();
		expect(await nativeSel(page)).toMatchObject({
			id: "b1",
			anchor: 4,
			focus: 8,
		});
		expect(await call(page, "highlights")).toEqual([]);
		await page.keyboard.type("X");
		await expectDoc(page, [["b1", "0123X89"], B(1), B(2), B(3), B(4)]);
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
		expect(await call(page, "selection")).toEqual({
			anchor: { id: "b4", offset: 6 },
			focus: { id: "b2", offset: 2 },
		});
		expect(await nativeSel(page)).toEqual({
			id: "b2",
			anchor: 2,
			focus: 2,
			start: 2,
			end: 2,
		});
		await compose(cdp, NIHAO, { keys: true, commit: "你好" });
		await expectDoc(page, [B(0), ["b2", "ab你好qrst"], B(4)]);
		expect((await state(page)).lastDelete).toMatchObject({
			path: "keydown-ime",
			id: "b2",
			removed: ["b3", "b4"],
			focusMoved: false,
		});
	});

	test("typing a printable key deletes at keydown, then the browser inserts the character", async ({
		page,
	}) => {
		await open(page);
		await select(page, { id: "b1", offset: 4 }, { id: "b3", offset: 3 });
		await page.keyboard.type("XY");
		await expectDoc(page, [["b1", "0123XYDEFGHIJ"], B(3), B(4)]);
		expect((await state(page)).lastDelete).toMatchObject({
			path: "keydown-printable",
			removed: ["b2", "b3"],
			focusMoved: false,
		});
		expect(await nativeSel(page)).toMatchObject({ id: "b1", start: 6, end: 6 });
		// The prototype only deleted; the "X" itself came from the browser's native insertText.
		const log = await logOf(page);
		const del = log.findIndex((e) => e.kind === "delete");
		const native = log.findIndex(
			(e, i) =>
				i > del &&
				e.msg === "beforeinput" &&
				e.detail.startsWith('insertText data="X"'),
		);
		expect(del).toBeGreaterThan(-1);
		expect(native).toBeGreaterThan(del);
	});

	test("keys that produce no text leave the selection alone", async ({
		page,
	}) => {
		await open(page);
		const cdp = await page.context().newCDPSession(page);
		await select(page, { id: "b1", offset: 4 }, { id: "b3", offset: 3 });
		for (const key of ["Shift", "Alt", "Control", "Meta"])
			await page.keyboard.press(key);
		// Full Chromium in new headless mode emits keydown "Unidentified" (keyCode 0) around CDP calls.
		await cdp.send("Input.dispatchKeyEvent", {
			type: "rawKeyDown",
			key: "Unidentified",
			windowsVirtualKeyCode: 0,
		});
		// Keys an IME takes without composing may arrive as keyCode 229 / "Process" too: Shift
		// (Windows IMEs switch Chinese/English with it), Ctrl+Space, Esc, arrows.
		const taken = [
			["ShiftLeft", 8],
			["Space", 2],
			["Escape", 0],
			["ArrowDown", 0],
		] as const;
		for (const [code, modifiers] of taken) {
			const event = {
				key: "Process",
				code,
				windowsVirtualKeyCode: 229,
				modifiers,
			};
			await cdp.send("Input.dispatchKeyEvent", {
				type: "rawKeyDown",
				...event,
			});
			await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...event });
		}
		expect((await state(page)).lastDelete).toBeNull();
		expect(await call(page, "selection")).toEqual({
			anchor: { id: "b1", offset: 4 },
			focus: { id: "b3", offset: 3 },
		});
		await expectDoc(
			page,
			TEXTS.map((_, i) => B(i)),
		);
	});

	for (const key of ["Backspace", "Delete"] as const) {
		test(`${key} deletes the selection and merges the end remainder into the start block`, async ({
			page,
		}) => {
			await open(page);
			await select(page, { id: "b4", offset: 2 }, { id: "b2", offset: 5 }); // backward
			await page.keyboard.press(key);
			await expectDoc(page, [B(0), ["b2", "abcdemnopqrst"], B(4)]);
			expect((await state(page)).lastDelete).toMatchObject({
				path: key.toLowerCase(),
				id: "b2",
				removed: ["b3", "b4"],
			});
			await page.keyboard.type("!");
			await expectDoc(page, [B(0), ["b2", "abcde!mnopqrst"], B(4)]);
		});
	}

	test("Enter deletes the selection, then splits the start block", async ({
		page,
	}) => {
		await open(page);
		await select(page, { id: "b1", offset: 4 }, { id: "b3", offset: 3 });
		await page.keyboard.press("Enter");
		await expectDoc(page, [["b1", "0123"], ["n1", "DEFGHIJ"], B(3), B(4)]);
		expect(await nativeSel(page)).toMatchObject({ id: "n1", start: 0, end: 0 });
		expect((await state(page)).lastDelete?.path).toBe("enter");
	});

	test("copy and cut write Markdown, HTML and the internal format; paste replaces a selection", async ({
		page,
	}) => {
		await open(page);
		await select(page, { id: "b1", offset: 7 }, { id: "b3", offset: 2 });
		await page.keyboard.press("ControlOrMeta+c");
		const copied = (await state(page)).lastClipboard;
		expect(copied).toMatchObject({
			kind: "copy",
			text: "789\n\nabcdefghij\n\nAB",
			html: "<p>789</p><p>abcdefghij</p><p>AB</p>",
			custom: true,
		});
		expect(JSON.parse(copied?.json ?? "{}").blocks).toEqual([
			{ type: "paragraph", text: "789", partial: true },
			{ type: "paragraph", text: "abcdefghij", partial: false },
			{ type: "paragraph", text: "AB", partial: true },
		]);
		await expectDoc(
			page,
			TEXTS.map((_, i) => B(i)),
		);
		expect(await call(page, "selection")).not.toBeNull();

		await page.keyboard.press("ControlOrMeta+x");
		expect((await state(page)).lastClipboard).toMatchObject({
			kind: "cut",
			text: "789\n\nabcdefghij\n\nAB",
		});
		await expectDoc(page, [["b1", "0123456CDEFGHIJ"], B(3), B(4)]);
		expect((await state(page)).lastDelete?.path).toBe("cut");

		await select(page, { id: "b4", offset: 2 }, { id: "b5", offset: 3 });
		await page.keyboard.press("ControlOrMeta+v");
		await expectDoc(page, [
			["b1", "0123456CDEFGHIJ"],
			["b4", "kl789"],
			["n1", "abcdefghij"],
			["n2", "ABNOPQRST"],
		]);
		expect((await state(page)).lastDelete?.path).toBe("paste");
	});

	test("Shift+Arrow crosses block boundaries into a managed selection and back", async ({
		page,
	}) => {
		await open(page);
		await call(page, "caret", "b2", 3);
		await page.keyboard.press("Shift+ArrowRight");
		expect(await call(page, "selection")).toBeNull();
		expect(await nativeSel(page)).toMatchObject({
			id: "b2",
			anchor: 3,
			focus: 4,
		});
		await page.keyboard.press("Shift+ArrowDown"); // one-line block: leaves it
		expect(await call(page, "selection")).toEqual({
			anchor: { id: "b2", offset: 3 },
			focus: { id: "b3", offset: 4 },
		});
		await page.keyboard.press("Shift+ArrowDown");
		await page.keyboard.press("Shift+ArrowRight");
		expect(await call(page, "selection")).toEqual({
			anchor: { id: "b2", offset: 3 },
			focus: { id: "b4", offset: 5 },
		});
		expect(await call(page, "highlights")).toEqual([
			"defghij",
			"ABCDEFGHIJ",
			"klmno",
		]);
		await page.keyboard.press("Shift+ArrowUp");
		expect(await call(page, "selection")).toEqual({
			anchor: { id: "b2", offset: 3 },
			focus: { id: "b3", offset: 5 },
		});
		await page.keyboard.press("Shift+ArrowUp"); // back in the anchor block
		expect(await call(page, "selection")).toBeNull();
		expect(await nativeSel(page)).toMatchObject({
			id: "b2",
			anchor: 3,
			focus: 5,
		});

		// Shift+Left at a block start crosses as well; focus goes to the range start (b2).
		await call(page, "caret", "b3", 0);
		await page.keyboard.press("Shift+ArrowLeft");
		await page.keyboard.press("Shift+ArrowLeft");
		expect(await call(page, "selection")).toEqual({
			anchor: { id: "b3", offset: 0 },
			focus: { id: "b2", offset: 9 },
		});
		expect(await nativeSel(page)).toMatchObject({ id: "b2", start: 9, end: 9 });
		await page.keyboard.type("x");
		await expectDoc(page, [B(0), ["b2", "abcdefghixABCDEFGHIJ"], B(3), B(4)]);
	});

	test("plain arrows collapse the selection; Cmd/Ctrl+A twice selects every block", async ({
		page,
	}) => {
		await open(page);
		await select(page, { id: "b1", offset: 4 }, { id: "b3", offset: 3 });
		await page.keyboard.press("ArrowRight");
		expect(await call(page, "selection")).toBeNull();
		expect(await nativeSel(page)).toEqual({
			id: "b3",
			anchor: 3,
			focus: 3,
			start: 3,
			end: 3,
		});
		await select(page, { id: "b1", offset: 4 }, { id: "b3", offset: 3 });
		await page.keyboard.press("ArrowLeft");
		expect(await nativeSel(page)).toEqual({
			id: "b1",
			anchor: 4,
			focus: 4,
			start: 4,
			end: 4,
		});

		await call(page, "caret", "b2", 3);
		await page.keyboard.press("ControlOrMeta+a"); // first: this block, natively
		expect(await call(page, "selection")).toBeNull();
		expect(await nativeSel(page)).toMatchObject({
			id: "b2",
			start: 0,
			end: 10,
		});
		await page.keyboard.press("ControlOrMeta+a"); // second: every block
		expect(await call(page, "highlights")).toEqual(TEXTS);
		await page.keyboard.type("Q");
		await expectDoc(page, [["b1", "Q"]]);
	});

	test("without the Highlight API the selection is painted with an overlay", async ({
		page,
	}) => {
		await open(page, "?overlay=1");
		await select(page, { id: "b1", offset: 4 }, { id: "b3", offset: 3 });
		expect(await call(page, "overlayRects")).toBe(3);
		expect(
			await page.evaluate(() => CSS.highlights.has("spike-selection")),
		).toBe(false);
		expect(await call(page, "highlights")).toEqual([
			"456789",
			"abcdefghij",
			"ABC",
		]);
	});
});

test.describe("IME over a cross-block selection", () => {
	for (const dom of ["rerender", "minimal"] as const) {
		test(`keydown(229) deletes before the composition starts (start block DOM: ${dom})`, async ({
			page,
		}) => {
			await open(page, `?dom=${dom}`);
			const cdp = await page.context().newCDPSession(page);
			await select(page, { id: "b1", offset: 4 }, { id: "b3", offset: 3 });
			await call(page, "clearLog");

			await imeKeyDown(cdp, "n");
			// Deleted and merged before the IME has produced anything.
			expect(await domBlocks(page)).toEqual([
				{ id: "b1", text: "0123DEFGHIJ" },
				{ id: "b4", text: TEXTS[3] },
				{ id: "b5", text: TEXTS[4] },
			]);
			expect(await nativeSel(page)).toMatchObject({
				id: "b1",
				start: 4,
				end: 4,
			});
			await setComposition(cdp, "n");
			await keyUp(cdp, "n");
			await compose(cdp, NIHAO.slice(1), { keys: true });

			// Mid-composition: the marked text sits at the start point; the model is untouched.
			expect((await domBlocks(page))[0]).toEqual({
				id: "b1",
				text: "0123ni haoDEFGHIJ",
			});
			expect((await blocks(page))[0]).toEqual({
				id: "b1",
				text: "0123DEFGHIJ",
			});
			expect((await state(page)).mode).toBe("composing");

			await imeKeyDown(cdp, " ");
			await cdp.send("Input.insertText", { text: "你好" });
			await keyUp(cdp, " ");
			await expectDoc(page, [["b1", "0123你好DEFGHIJ"], B(3), B(4)]);
			expect(await nativeSel(page)).toMatchObject({
				id: "b1",
				start: 6,
				end: 6,
			});
			const s = await state(page);
			expect(s.lastDelete).toMatchObject({
				path: "keydown-ime",
				id: "b1",
				removed: ["b2", "b3"],
				focusMoved: false,
				dom,
			});
			expect(s.lastCommit).toMatchObject({
				id: "b1",
				text: "你好",
				from: 4,
				deferred: 0,
			});
			const l = landmarks(await logOf(page));
			expect(l.count("compositionstart")).toBe(1);
			expect(l.count("compositionend")).toBe(1);
			expect(l.count("warn")).toBe(0);
			expect(l.first("delete")).toBeLessThan(l.first("compositionstart"));
			expect(l.first("compositionend")).toBeLessThan(l.first("commit"));
		});

		test(`compositionstart fallback deletes when no keydown(229) arrives (start block DOM: ${dom})`, async ({
			page,
		}) => {
			await open(page, `?dom=${dom}`);
			const cdp = await page.context().newCDPSession(page);
			await select(page, { id: "b1", offset: 4 }, { id: "b3", offset: 3 });
			await call(page, "clearLog");

			await compose(cdp, NIHAO.slice(0, 1), { keys: false });
			expect(await domBlocks(page)).toEqual([
				{ id: "b1", text: "0123nDEFGHIJ" },
				{ id: "b4", text: TEXTS[3] },
				{ id: "b5", text: TEXTS[4] },
			]);
			await compose(cdp, NIHAO.slice(1), { keys: false, commit: "你好" });
			await expectDoc(page, [["b1", "0123你好DEFGHIJ"], B(3), B(4)]);
			expect(await nativeSel(page)).toMatchObject({
				id: "b1",
				start: 6,
				end: 6,
			});
			expect((await state(page)).lastDelete).toMatchObject({
				path: "compositionstart",
				focusMoved: false,
				dom,
			});
			const l = landmarks(await logOf(page));
			// The deletion ran inside the compositionstart handler, and the composition carried on.
			expect(l.first("compositionstart")).toBeLessThan(l.first("delete"));
			expect(l.first("delete")).toBeLessThan(l.first("compositionupdate"));
			expect(l.count("compositionstart")).toBe(1);
			expect(l.count("warn")).toBe(0);
		});
	}

	test("with keydown deletion switched off, real-looking key events fall through to the compositionstart fallback", async ({
		page,
	}) => {
		await open(page, "?keydown=0");
		const cdp = await page.context().newCDPSession(page);
		await select(page, { id: "b2", offset: 3 }, { id: "b5", offset: 4 });
		await compose(cdp, NIHAO, { keys: true, commit: "你好" });
		await expectDoc(page, [B(0), ["b2", "abc你好OPQRST"]]);
		expect((await state(page)).lastDelete?.path).toBe("compositionstart");
	});

	test("text inserted without a keydown (emoji picker, dictation) goes through the beforeinput fallback", async ({
		page,
	}) => {
		await open(page);
		const cdp = await page.context().newCDPSession(page);
		await select(page, { id: "b1", offset: 4 }, { id: "b3", offset: 3 });
		await cdp.send("Input.insertText", { text: "😀" });
		await expectDoc(page, [["b1", "0123😀DEFGHIJ"], B(3), B(4)]);
		expect((await state(page)).lastDelete?.path).toBe("beforeinput");
		expect(await nativeSel(page)).toMatchObject({ id: "b1", start: 6, end: 6 });
	});

	test("composition at block boundaries", async ({ page }) => {
		await open(page);
		const cdp = await page.context().newCDPSession(page);
		// From the very end of b1 to the very start of b3: b2 goes, b3 is merged whole.
		await select(page, { id: "b1", offset: 10 }, { id: "b3", offset: 0 });
		await compose(cdp, NIHAO, { keys: true, commit: "你好" });
		await expectDoc(page, [["b1", "0123456789你好ABCDEFGHIJ"], B(3), B(4)]);
		// Whole blocks, start of b4 to end of b5: the start block is empty when the IME starts.
		await select(page, { id: "b4", offset: 0 }, { id: "b5", offset: 10 });
		await compose(cdp, ZHONG, { keys: true, commit: "中" });
		await expectDoc(page, [
			["b1", "0123456789你好ABCDEFGHIJ"],
			["b4", "中"],
		]);
		// A caret (no selection) at the start and at the end of a block.
		await call(page, "caret", "b4", 0);
		await compose(
			cdp,
			[
				["w", "w"],
				["e", "we"],
				["n", "wen"],
			],
			{ keys: true, commit: "文" },
		);
		await call(page, "caret", "b1", 22);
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

	test("composition in empty blocks and across an empty end block", async ({
		page,
	}) => {
		await open(page, "", ["", "abc", ""]);
		const cdp = await page.context().newCDPSession(page);
		await call(page, "caret", "b1", 0);
		await compose(cdp, NIHAO, { keys: true, commit: "你好" });
		await expectDoc(page, [
			["b1", "你好"],
			["b2", "abc"],
			["b3", ""],
		]);
		await select(page, { id: "b1", offset: 2 }, { id: "b3", offset: 0 });
		await compose(cdp, ZHONG, { keys: true, commit: "中" });
		await expectDoc(page, [["b1", "你好中"]]);
	});

	test("a partial commit followed by more composition lands in order", async ({
		page,
	}) => {
		await open(page);
		const cdp = await page.context().newCDPSession(page);
		await select(page, { id: "b2", offset: 2 }, { id: "b4", offset: 8 });
		await call(page, "clearLog");
		await compose(cdp, [...NIHAO, ["m", "ni hao m"], ["a", "ni hao ma"]], {
			keys: true,
		});
		await cdp.send("Input.insertText", { text: "你好" }); // commit the first word…
		await setComposition(cdp, "ma"); // …and keep composing the rest
		await cdp.send("Input.insertText", { text: "吗" });
		await expectDoc(page, [B(0), ["b2", "ab你好吗st"], B(4)]);
		const l = landmarks(await logOf(page));
		expect(l.count("compositionstart")).toBe(2);
		expect(l.count("commit")).toBe(2);
		expect(l.count("warn")).toBe(0);
	});

	test("cancelling the composition leaves the selection deleted", async ({
		page,
	}) => {
		await open(page);
		const cdp = await page.context().newCDPSession(page);
		await select(page, { id: "b1", offset: 4 }, { id: "b3", offset: 3 });
		await compose(cdp, NIHAO.slice(0, 2), { keys: true });
		await setComposition(cdp, ""); // Esc in the IME
		await expectDoc(page, [["b1", "0123DEFGHIJ"], B(3), B(4)]);
		expect((await state(page)).lastCommit).toMatchObject({
			id: "b1",
			text: "",
		});
		expect(await nativeSel(page)).toMatchObject({ id: "b1", start: 4, end: 4 });
	});

	test("Enter reported with keyCode 229 after a commit (as Safari does) does not split the block", async ({
		page,
	}) => {
		await open(page);
		const cdp = await page.context().newCDPSession(page);
		await call(page, "caret", "b2", 3);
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
});

test.describe("remote edits during a composition", () => {
	test("edits to the composing block reach the model at once and the DOM after compositionend", async ({
		page,
	}) => {
		await open(page);
		const cdp = await page.context().newCDPSession(page);
		await call(page, "caret", "b2", 5);
		await call(page, "clearLog");
		await compose(cdp, ZHONG, { keys: true });

		await call(page, "remoteInsert", "b2", 0, "R"); // before the composition
		await call(page, "remoteDelete", "b2", 8, 10); // after it: "Rabcdefghij" → "Rabcdefgj"
		await call(page, "remoteInsert", "b2", 6, "S"); // exactly at it: stays after the composed text
		expect((await domBlocks(page))[1]).toEqual({
			id: "b2",
			text: "abcdezhongfghij",
		});
		expect((await blocks(page))[1]).toEqual({ id: "b2", text: "RabcdeSfgj" });
		const during = await state(page);
		expect(during.composing?.from).toBe(6);
		expect(during.composing?.deferred).toHaveLength(3);

		await compose(
			cdp,
			[
				["w", "zhong w"],
				["e", "zhong we"],
				["n", "zhong wen"],
			],
			{ keys: true, commit: "中文" },
		);
		await expectDoc(page, [B(0), ["b2", "Rabcde中文Sfgj"], B(2), B(3), B(4)]);
		expect(await nativeSel(page)).toMatchObject({ id: "b2", start: 8, end: 8 });
		expect((await state(page)).lastCommit).toMatchObject({
			text: "中文",
			from: 6,
			deferred: 3,
			rendered: true,
		});
		const l = landmarks(await logOf(page));
		expect(l.count("compositionstart")).toBe(1);
		expect(l.count("warn")).toBe(0);
	});

	test("edits to other blocks, including new and deleted blocks, apply at once and leave the composition alone", async ({
		page,
	}) => {
		await open(page);
		const cdp = await page.context().newCDPSession(page);
		await call(page, "caret", "b3", 5);
		await call(page, "clearLog");
		await compose(cdp, NIHAO.slice(0, 2), { keys: true });

		await call(page, "remoteInsert", "b2", 0, "X");
		const added = await call<string>(
			page,
			"remoteInsertBlock",
			"b3",
			"before",
			"new block",
		);
		await call(page, "remoteDeleteBlock", "b5");
		await call(page, "remoteInsert", "b4", 10, "Y");
		expect(await domBlocks(page)).toEqual([
			{ id: "b1", text: TEXTS[0] },
			{ id: "b2", text: "Xabcdefghij" },
			{ id: added, text: "new block" },
			{ id: "b3", text: "ABCDEniFGHIJ" },
			{ id: "b4", text: "klmnopqrstY" },
		]);

		await compose(cdp, NIHAO.slice(2), { keys: true, commit: "你好" });
		await expectDoc(page, [
			B(0),
			["b2", "Xabcdefghij"],
			[added, "new block"],
			["b3", "ABCDE你好FGHIJ"],
			["b4", "klmnopqrstY"],
		]);
		const l = landmarks(await logOf(page));
		expect(l.count("compositionstart")).toBe(1);
		expect(l.count("warn")).toBe(0);
	});

	test("deleting the composing block remotely is deferred to compositionend, and the composed text is lost", async ({
		page,
	}) => {
		await open(page);
		const cdp = await page.context().newCDPSession(page);
		await call(page, "caret", "b3", 5);
		await call(page, "clearLog");
		await compose(cdp, NIHAO.slice(0, 3), { keys: true });
		await call(page, "remoteDeleteBlock", "b3");
		expect((await blocks(page)).map((b) => b.id)).toEqual([
			"b1",
			"b2",
			"b4",
			"b5",
		]);
		expect((await domBlocks(page)).map((b) => b.id)).toEqual([
			"b1",
			"b2",
			"b3",
			"b4",
			"b5",
		]); // still mounted
		await compose(cdp, NIHAO.slice(3), { keys: true, commit: "你好" });
		await expectDoc(page, [B(0), B(1), B(3), B(4)]);
		expect((await state(page)).lastCommit).toMatchObject({
			id: "b3",
			text: null,
			lost: "你好",
		});
		expect(landmarks(await logOf(page)).count("compositionstart")).toBe(1);
	});

	test("observation: repainting the composing block mid-composition (deferral off) restarts the composition", async ({
		page,
	}, info) => {
		await open(page, "?defer=0");
		const cdp = await page.context().newCDPSession(page);
		await call(page, "caret", "b2", 5);
		await call(page, "clearLog");
		await compose(cdp, NIHAO.slice(0, 2), { keys: true });
		await call(page, "remoteInsert", "b2", 0, "R");
		// The repaint dropped the marked text from the DOM.
		expect((await domBlocks(page))[1]).toEqual({
			id: "b2",
			text: "Rabcdefghij",
		});
		await compose(cdp, NIHAO.slice(2), { keys: true, commit: "你好" });
		await call(page, "settle");
		const l = landmarks(await logOf(page));
		const outcome = {
			compositionstart: l.count("compositionstart"),
			compositionend: l.count("compositionend"),
			text: (await blocks(page))[1].text,
		};
		info.annotations.push({
			type: "observation",
			description: JSON.stringify(outcome),
		});
		// Chromium starts a second composition (no compositionend for the first) at the caret
		// the prototype restored; the text lands right only because the caret was restored.
		expect(outcome).toEqual({
			compositionstart: 2,
			compositionend: 1,
			text: "Rabcde你好fghij",
		});
	});
});

for (const order of ["webkit", "gecko"] as const) {
	test(`event order simulation (${order}): the commit is read after the browser writes it`, async ({
		page,
	}) => {
		await open(page);
		await call(page, "caret", "b2", 5);
		await call(page, "clearLog");
		// Synthetic events in another engine's order; checks the prototype's bookkeeping only.
		await page.evaluate((engine) => {
			const el = document.querySelector('.blk[data-id="b2"]') as HTMLElement;
			const text = el.firstChild as Text;
			const fire = (e: Event) => el.dispatchEvent(e);
			const input = (inputType: string, data: string, isComposing: boolean) =>
				fire(
					new InputEvent("input", {
						bubbles: true,
						inputType,
						data,
						isComposing,
					}),
				);
			fire(
				new CompositionEvent("compositionstart", { bubbles: true, data: "" }),
			);
			text.insertData(5, "ni hao");
			input("insertCompositionText", "ni hao", true);
			(window as unknown as SpikeWindow).spike.remoteInsert("b2", 0, "R");
			if (engine === "webkit") {
				// compositionend while the DOM still holds the marked text, then the commit.
				fire(
					new CompositionEvent("compositionend", {
						bubbles: true,
						data: "你好",
					}),
				);
				text.replaceData(5, 6, "你好");
				input("insertFromComposition", "你好", false);
			} else {
				// Commit first, compositionend, then a final input with isComposing false.
				text.replaceData(5, 6, "你好");
				fire(
					new CompositionEvent("compositionend", {
						bubbles: true,
						data: "你好",
					}),
				);
				input("insertCompositionText", "你好", false);
			}
		}, order);
		await expectDoc(page, [B(0), ["b2", "Rabcde你好fghij"], B(2), B(3), B(4)]);
		expect((await state(page)).lastCommit).toMatchObject({
			text: "你好",
			trigger: "input",
			deferred: 1,
		});
		// The marked pinyin never reached the model: exactly one commit.
		expect(landmarks(await logOf(page)).count("commit")).toBe(1);
	});
}
