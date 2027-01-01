import { type Rect, type Text, Writing } from "./writing";

export interface LoadingOptions {
	/** Of the caret: any CSS color. Default: the blue of the system. */
	color?: string | { light: string; dark: string };
	/** Said below it when it takes long. Default: what the editor says. */
	label?: string;
	/**
	 * The text whose end the caret goes to, in the element of the editor. Null:
	 * it only fades. Default: the first text that is seen, which is the title.
	 */
	lands?(editor: HTMLElement): Element | null;
	/**
	 * So much at the top is left uncovered, in px: for buttons that lie over the
	 * editor and are there before it. Default: 0.
	 */
	top?: number;
}

/** Quicker than that, nothing is shown at all. */
const QUIET_MS = 300;
/** Of being shown, until it is said in words. */
const WORDS_MS = 3000;
/** After that it stands still: something went wrong. */
const TIRED_MS = 60_000;
/** It goes when the page runs again after the editor's start, at the latest then. */
const SETTLE_MS = 400;
/** Fonts of the text are waited for, but not for ever. */
const FONTS_MS = 1000;
/** A long document is still without its text: the code that draws it is on its way. */
const TEXT_MS = 5000;
/** The paper goes when the lines are gone: over a text they would strike it out. */
const CLEAR = { delay: 310, duration: 260 };
const FADE_MS = 250;
/** With less there is no room. */
const LEAST = { width: 180, height: 80 };
const BLUE = { light: "#007aff", dark: "#0a84ff" };
const LOOK = {
	light: { line: "#d3d4da", words: "#6c6c70" },
	dark: { line: "#4a4a50", words: "#a1a1a8" },
};
/** What says that somebody is at work: the caret is not in the way then. */
const BUSY = ["pointerdown", "keydown", "focusin", "wheel", "scroll", "resize"];

/** All that wait in this page, whichever copy of this package began them. */
const KEY = Symbol.for("yumg.loading");
function waits(): Set<Wait> {
	const page = window as unknown as Record<symbol, Set<Wait> | undefined>;
	page[KEY] ??= new Set();
	return page[KEY];
}

export const waitFor = (element: Element): Wait | undefined =>
	[...waits()].find((wait) => wait.isFor(element));

/** Any color a browser knows, as red, green, blue and how opaque, 0–255. */
function read(color: string): Uint8ClampedArray | null {
	const canvas = document.createElement("canvas");
	canvas.width = canvas.height = 1;
	const context = canvas.getContext("2d");
	if (!context) return null;
	context.fillStyle = color;
	context.fillRect(0, 0, 1, 1);
	return context.getImageData(0, 0, 1, 1).data;
}

/** What is behind an element, and whether it is dark. */
function paperOf(element: Element, probe: HTMLElement) {
	let color = "";
	for (let at: Element | null = element; at && !color; at = at.parentElement) {
		const { backgroundColor } = getComputedStyle(at);
		if ((read(backgroundColor)?.[3] ?? 0) > 250) color = backgroundColor;
	}
	if (!color) {
		probe.style.backgroundColor = "Canvas";
		color = getComputedStyle(probe).backgroundColor;
	}
	const [r, g, b] = read(color) ?? [255, 255, 255];
	return { color, dark: 0.21 * r + 0.72 * g + 0.07 * b < 128 };
}

/** What of an element is in the window. */
function seen(element: Element, free = 0): Rect {
	const { left, top, right, bottom } = element.getBoundingClientRect();
	const x = Math.max(0, left);
	const y = Math.max(0, top + free);
	const width = Math.min(document.documentElement.clientWidth, right) - x;
	const height = Math.min(window.innerHeight, bottom) - y;
	return {
		left: x,
		top: y,
		width: Math.max(0, width),
		height: Math.max(0, height),
	};
}

/** Where a text is, and the caret behind it: just where the real one would be. */
function textOf(element: Element): Text {
	const range = document.createRange();
	range.selectNodeContents(element);
	const lines = [...range.getClientRects()].filter(({ width }) => width > 0);
	const last = lines[lines.length - 1];
	if (!last) {
		// Empty: where one would begin to write.
		const { left, top, height } = element.getBoundingClientRect();
		const { fontSize, paddingLeft, paddingTop } = getComputedStyle(element);
		const size = Number.parseFloat(fontSize) * 1.2;
		const [x, y] = [paddingLeft, paddingTop].map(Number.parseFloat);
		const row = Math.min(height - 2 * y, size * 1.3);
		const end = {
			left: left + x,
			top: top + y + (row - size) / 2,
			width: 2,
			height: size,
		};
		return { end, all: { ...end, width: 1 } };
	}
	const { left, top, height } = lines[0];
	const right = Math.max(...lines.map((line) => line.right));
	return {
		end: { left: last.right, top: last.top, width: 2, height: last.height },
		all: { left, top, width: right - left, height },
	};
}

/** The first two texts that are in the window. */
function textsIn(editor: HTMLElement): Element[] {
	const box = seen(editor);
	// Where controls lie over the text there is nothing to read.
	const scroller = editor.querySelector("[data-scroller]");
	const over = scroller ? getComputedStyle(scroller).scrollPaddingTop : "";
	const top = box.top + (Number.parseFloat(over) || 0);
	const end = box.top + box.height;
	const found: Element[] = [];
	for (const element of editor.querySelectorAll("[data-rich]")) {
		const box = element.getBoundingClientRect();
		if (box.top > end) break;
		if (box.width && box.top >= top && found.push(element) === 2) break;
	}
	return found;
}

/** One editor that is waited for. */
export class Wait {
	label: string;
	private layer: HTMLElement | null = null;
	private paper: HTMLElement | null = null;
	private words: HTMLElement | null = null;
	private writing: Writing | null = null;
	private editor: HTMLElement | null = null;
	private frame = 0;
	private timer?: ReturnType<typeof setTimeout>;
	/** Since it is shown, or since the editor is there. */
	private since = 0;
	private last = 0;
	private quick = 0;
	private tired = false;
	/** From when it goes to the texts, until when, and what they are. */
	private over: { at: number; until: number; texts: Element[] } | null = null;
	private readonly calm = matchMedia(
		"(prefers-reduced-motion: reduce)",
	).matches;

	constructor(
		private readonly target: Element | string,
		private readonly options: LoadingOptions,
	) {
		this.label = options.label ?? "";
		waits().add(this);
	}

	isFor(element: Element) {
		if (typeof this.target === "string")
			return element.closest(this.target) !== null;
		return this.target.contains(element);
	}

	/** Shows it unless the editor is there by then. */
	soon() {
		this.timer = setTimeout(() => {
			// It may still be on its way, below this script in the page.
			if (!this.find() && document.readyState === "loading") this.soon();
			else if (!this.show()) this.destroy();
		}, QUIET_MS);
	}

	/** False: there is no room for it. */
	show(): boolean {
		if (this.layer) return true;
		const element = this.find();
		if (!element) return false;
		const box = seen(element, this.options.top);
		if (box.height < LEAST.height || box.width < LEAST.width) return false;
		const make = (css: string) => {
			const made = document.createElement("div");
			made.style.cssText = css;
			return made;
		};
		const layer = make(
			"position:fixed;z-index:2147483000;overflow:hidden;pointer-events:none",
		);
		layer.dataset.yumgLoading = "";
		layer.setAttribute("aria-hidden", "true");
		this.layer = layer;
		this.paper = make("position:absolute;inset:0");
		this.words = make(
			"position:absolute;left:0;right:0;text-align:center;opacity:0;font:400 14px/1.5 system-ui,sans-serif",
		);
		this.writing = new Writing(this.calm);
		Object.assign(this.writing.element.style, {
			left: "calc(50% - 74px)",
			top: "calc(47% - 31px)",
		});
		this.words.style.top = "calc(47% + 62px)";
		layer.append(this.paper, this.writing.element, this.words);
		// Safari paints a page with next to nothing on it only when all scripts
		// are there. A picture counts as something, also one that is not seen.
		const something = document.createElement("canvas");
		something.width = something.height = 40;
		something.style.cssText = "position:absolute;left:0;top:0";
		layer.prepend(something);
		(element.closest("dialog") ?? document.body).append(layer);
		this.colour(element);
		this.since = this.last = performance.now();
		this.step(this.last);
		return true;
	}

	/** The editor is there: the caret goes to its text. */
	ready(editor: HTMLElement) {
		if (this.editor) return;
		this.editor = editor;
		clearTimeout(this.timer);
		if (!this.layer || document.hidden) return this.destroy();
		// It stays where it is, also when the editor is higher than its place was.
		for (const element of [this.writing?.element, this.words]) {
			if (!element) continue;
			const { offsetLeft, offsetTop } = element;
			element.style.top = `${offsetTop}px`;
			if (element !== this.words) element.style.left = `${offsetLeft}px`;
		}
		this.colour(editor);
		this.since = performance.now();
	}

	destroy() {
		clearTimeout(this.timer);
		cancelAnimationFrame(this.frame);
		for (const name of BUSY) removeEventListener(name, this.leave, true);
		waits().delete(this);
		this.layer?.remove();
	}

	private find(): Element | null {
		const { target, editor } = this;
		if (editor) return editor.isConnected ? editor : null;
		if (typeof target === "string") return document.querySelector(target);
		return target.isConnected ? target : null;
	}

	private colour(element: Element) {
		const { layer, paper, words, writing } = this;
		if (!layer || !paper || !words || !writing) return;
		const { color: back, dark } = paperOf(element, words);
		words.style.backgroundColor = "";
		const look = dark ? "dark" : "light";
		const { color = BLUE } = this.options;
		paper.style.backgroundColor = back;
		words.style.color = LOOK[look].words;
		writing.paint(LOOK[look].line);
		writing.element.style.color =
			typeof color === "string" ? color : color[look];
	}

	private readonly step = (now: number) => {
		const { layer, words, writing } = this;
		const element = this.find();
		if (!layer || !words || !writing) return;
		if (!element) return this.destroy();
		const gap = now - this.last;
		this.last = now;
		const { left, top, width, height } = seen(element, this.options.top);
		Object.assign(layer.style, {
			left: `${left}px`,
			top: `${top}px`,
			width: `${width}px`,
			height: `${height}px`,
			borderRadius: getComputedStyle(element).borderRadius,
		});
		const waited = now - this.since;
		if (this.over) {
			if (now >= this.over.until) return this.destroy();
			writing.follow(this.over.texts.map(textOf));
		} else if (this.editor) {
			this.quick = gap < 40 ? this.quick + 1 : 0;
			// A font that comes later makes the text jump: better while it is covered.
			const isEmpty =
				waited < TEXT_MS &&
				this.editor.querySelector(".fo-blocks[data-loading]") !== null;
			if (isEmpty) this.quick = 0;
			const isDrawn =
				document.fonts.status === "loaded" ||
				waited > FONTS_MS ||
				this.editor.contains(document.activeElement);
			if (!isEmpty && isDrawn && (this.quick > 2 || waited > SETTLE_MS))
				this.begin(this.editor, now);
		} else {
			words.textContent = this.label;
			if (waited > WORDS_MS && words.style.opacity === "0") {
				words.style.opacity = "1";
				words.animate([{ opacity: 0 }, { opacity: 1 }], 300);
			}
			if (waited > TIRED_MS && !this.tired) {
				this.tired = true;
				writing.hold();
			}
		}
		this.frame = requestAnimationFrame(this.step);
	};

	private begin(editor: HTMLElement, now: number) {
		const { layer, paper, words, writing } = this;
		if (!layer || !paper || !words || !writing) return;
		const clear = [{ opacity: 1 }, { opacity: 0 }];
		if (words.style.opacity === "1") words.animate(clear, 150);
		words.style.opacity = "0";
		if (this.calm) {
			layer.animate(clear, { duration: FADE_MS, fill: "forwards" });
			const until = now + FADE_MS;
			this.over = { at: now, until, texts: [] };
			return;
		}
		const { lands } = this.options;
		const elements = textsIn(editor);
		const text = lands ? lands(editor) : (elements[0] ?? null);
		const texts = text
			? [text, ...elements.filter((each) => each !== text)]
			: [];
		// Where somebody writes already there is a caret.
		const stays = text !== null && !editor.contains(document.activeElement);
		writing.become(texts.map(textOf), stays);
		paper.animate(clear, { ...CLEAR, easing: "ease-out", fill: "forwards" });
		const least = CLEAR.delay + CLEAR.duration;
		const until = now + (stays ? Writing.stays : least);
		this.over = { at: now, until, texts };
		if (stays)
			for (const name of BUSY) addEventListener(name, this.leave, true);
	}

	/** The caret goes; the paper takes the time that it takes. */
	private readonly leave = () => {
		const { over, writing } = this;
		if (!over || !writing) return;
		for (const name of BUSY) removeEventListener(name, this.leave, true);
		const until = Math.max(
			performance.now() + writing.leave(),
			over.at + CLEAR.delay + CLEAR.duration,
		);
		over.until = Math.min(over.until, until);
	};
}
