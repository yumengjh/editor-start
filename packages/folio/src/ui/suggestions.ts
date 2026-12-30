import { readCaret } from "../dom/caret";
import { textOf } from "../model/inline";
import type { EditorStore } from "../store/store";
import type { Suggested, Suggester, SuggestPlace } from "../suggest";
import { richControllers } from "./RichText";

const ATTRIBUTE = "data-suggestion";
const WAITS = "data-suggesting";
/** A finger that moved further, or stayed longer, did not tap. */
const TAP_MOVES = 10;
const TAP_MS = 500;

/** The first word with the spaces before it, to take it alone. */
export function firstWord(text: string): string {
	const { Segmenter } = Intl as { Segmenter?: typeof Intl.Segmenter };
	if (Segmenter) {
		let end = 0;
		for (const part of new Segmenter(undefined, {
			granularity: "word",
		}).segment(text)) {
			end = part.index + part.segment.length;
			if (part.isWordLike) break;
		}
		return text.slice(0, end);
	}
	return (
		text.match(
			/^[^\p{L}\p{N}]*(?:\p{Script=Han}|[^\s\p{Script=Han}]+)/u,
		)?.[0] ?? text
	);
}

/** What is left of `text` when `now` was written instead of `base`. */
export function leftOf(base: string, text: string, now: string): string | null {
	if (!now.startsWith(base)) return null;
	const wrote = now.slice(base.length);
	return text.startsWith(wrote) ? text.slice(wrote.length) : null;
}

interface Shown {
	field: HTMLElement;
	blockId: string;
	/** What the block says without it. */
	base: string;
	text: string;
	/** It was asked for on a phone: what can be done with it has the toolbar. */
	bar?: boolean;
}

/** What the phone's toolbar has buttons for: words, or a wait for them. */
export type SuggestionBar = "" | "offers" | "waits";
/** The buttons come where others were: what was meant for those is none for these. */
const BAR_MS = 300;

/** Asks a plugin for what could come next, and shows it behind the caret. */
export class Suggestions {
	private suggester: Suggester | null = null;
	private shown: Shown | null = null;
	private asked:
		| (SuggestPlace & {
				off: AbortController;
				field: HTMLElement;
				bar: boolean;
		  })
		| null = null;
	private timer = 0;
	private composing = false;
	private touch: { x: number; y: number; at: number } | null = null;
	/** Said once: every time would be in the way of whoever listens. */
	private told: HTMLElement | null = null;
	private off: (() => void) | null = null;
	/** The toolbars that have buttons for it. */
	private bars = 0;
	/** All of it was taken, and the next is about to be asked for. */
	private goesOn = false;
	private bar: SuggestionBar = "";
	private since = 0;
	private listeners = new Set<() => void>();

	constructor(
		private readonly store: EditorStore,
		private readonly root: () => HTMLElement | null,
		private readonly isReadOnly: () => boolean,
		private readonly say: () => string,
	) {}

	with(suggester: Suggester): () => void {
		this.end();
		this.suggester = suggester;
		this.listen();
		return () => {
			if (this.suggester === suggester) this.end();
		};
	}

	end() {
		this.dismiss();
		this.off?.();
		this.off = null;
		this.suggester = null;
		this.told?.remove();
		this.told = null;
	}

	/* ------------------------- the phone's toolbar ------------------------ */

	readonly subscribe = (listener: () => void) => {
		this.listeners.add(listener);
		return () => void this.listeners.delete(listener);
	};
	readonly getBar = () => this.bar;

	/** There is a toolbar with buttons for it, until this is called back. */
	attach(): () => void {
		this.bars++;
		return () => void this.bars--;
	}

	/** After anything that could make a difference to it. */
	private settle() {
		const next: SuggestionBar = this.composing
			? ""
			: this.shown?.bar
				? "offers"
				: this.asked?.bar || this.goesOn
					? "waits"
					: "";
		if (next === this.bar) return;
		if (!this.bar) this.since = performance.now();
		this.bar = next;
		for (const listener of [...this.listeners]) listener();
	}

	/** One of its buttons was pressed. */
	press(what: "all" | "word" | "another" | "none") {
		if (!this.bar || performance.now() - this.since < BAR_MS) return;
		if (what === "none") {
			this.goesOn = false;
			this.dismiss();
			return this.settle();
		}
		const { shown } = this;
		if (!shown) return;
		if (what === "all") this.accept(shown.text);
		else if (what === "word") this.accept(firstWord(shown.text));
		else if (this.suggester?.another) this.suggester.another();
		else void this.now();
	}

	private listen() {
		const root = this.root();
		if (!root) return;
		const off = new AbortController();
		const { signal } = off;
		const later = () => setTimeout(this.wrote);
		// Before the blocks, for which Tab indents and Escape selects.
		root.addEventListener("keydown", this.onKey, { signal, capture: true });
		root.addEventListener("input", later, { signal });
		root.addEventListener(
			"compositionstart",
			() => {
				this.composing = true;
				this.cancel();
				// It may be there again after the word.
				this.shown?.field.removeAttribute(ATTRIBUTE);
				this.settle();
			},
			{ signal },
		);
		root.addEventListener(
			"compositionend",
			() => {
				this.composing = false;
				this.settle();
				later();
			},
			{ signal },
		);
		root.addEventListener("focusout", () => this.dismiss(), { signal });
		root.addEventListener("touchstart", this.onTouch, {
			signal,
			passive: true,
		});
		root.addEventListener("touchend", this.onTap, { signal, passive: false });
		document.addEventListener("selectionchange", this.onMove, { signal });
		document.addEventListener(
			"visibilitychange",
			() => document.hidden && this.dismiss(),
			{ signal },
		);
		// What was not written here: undo, another device, a button.
		const unsubscribe = this.store.subscribeChanges(() =>
			setTimeout(() => !signal.aborted && this.check()),
		);
		this.off = () => {
			off.abort();
			unsubscribe();
		};
	}

	/**
	 * Behind the last letter of a block's own text; null: anywhere else. `empty`:
	 * also where there is none yet.
	 */
	private place(empty = false): (SuggestPlace & { field: HTMLElement }) | null {
		const root = this.root();
		const field = document.activeElement;
		if (!root?.contains(field) || !(field instanceof HTMLElement)) return null;
		const caret = readCaret(field);
		if (typeof caret?.position !== "number") return null;
		if (!caret.position && !empty) return null;
		const content = this.store.get(caret.blockId)?.content;
		const text = content ? textOf(content) : "";
		if (caret.position !== text.length) return null;
		return { field, blockId: caret.blockId, text };
	}

	private wrote = () => {
		if (!this.suggester || this.composing) return;
		this.check();
		// Asked for already with what was just written: this comes a moment later
		// than a button that is pressed right after the last letter.
		if (this.shown || this.asked) return;
		this.cancel();
		const pause = this.suggester.pause();
		// Only when it is asked for.
		if (Number.isFinite(pause))
			this.timer = window.setTimeout(() => void this.ask(), pause);
	};

	/** Whether what is shown, or was asked for, still belongs there. */
	private check() {
		if (this.composing || (!this.shown && !this.asked)) return;
		const { shown } = this;
		const place = this.place(true);
		if (this.asked && !this.isAt(this.asked, place)) this.cancel();
		if (!shown) return;
		const left =
			place?.field === shown.field && place.blockId === shown.blockId
				? leftOf(shown.base, shown.text, place.text)
				: null;
		if (!place || left === null) return this.dismiss();
		if (!left.trim()) return this.dismiss("written");
		this.show({ ...shown, base: place.text, text: left });
	}

	private isAt(asked: SuggestPlace, place: SuggestPlace | null) {
		return place?.blockId === asked.blockId && place.text === asked.text;
	}

	/** For a button. What stands there already is wanted otherwise. */
	async now(): Promise<Suggested> {
		if (!this.suggester || this.composing) return "nowhere";
		const root = this.root();
		const field = document.activeElement;
		if (!(field instanceof HTMLElement) || !root?.contains(field))
			return "nowhere";
		const caret = readCaret(field);
		// Not a cell of a table: only what is a block's own text.
		if (typeof caret?.position !== "number") return "nowhere";
		const content = this.store.get(caret.blockId)?.content;
		if (!content) return "nowhere";
		// Only the light letters so far: first there is what to do with them.
		if (this.bars && this.shown && !this.shown.bar) {
			this.show({ ...this.shown, bar: true });
			return "shown";
		}
		const insteadOf = this.shown?.text;
		// The buttons stay for the next words.
		this.goesOn = Boolean(this.shown?.bar);
		// It is asked for something else, not turned down.
		this.hide();
		this.cancel();
		if (caret.position !== textOf(content).length)
			this.store.focus(caret.blockId, "end");
		return this.ask({ insteadOf }, this.bars > 0);
	}

	private ask = async (
		wanted?: SuggestPlace["wanted"],
		bar = false,
	): Promise<Suggested> => {
		try {
			return await this.askFor(wanted, bar);
		} finally {
			this.settle();
		}
	};

	private async askFor(
		wanted: SuggestPlace["wanted"],
		bar: boolean,
	): Promise<Suggested> {
		this.timer = 0;
		this.goesOn = false;
		const { suggester } = this;
		const place = this.place(Boolean(wanted));
		if (!suggester || !place || this.composing || document.hidden)
			return "nowhere";
		if (this.isReadOnly() || this.store.state.slash) return "nowhere";
		const { blockId, text, field } = place;
		const asked = { blockId, text, field, bar, off: new AbortController() };
		this.asked = asked;
		this.settle();
		// Whoever pressed a button has to see that something happens.
		if (wanted) field.setAttribute(WAITS, "");
		let next: string | null = null;
		let failed = false;
		try {
			next = await suggester.suggest(
				{ blockId, text, wanted },
				asked.off.signal,
			);
		} catch (error) {
			failed = true;
			if (!asked.off.signal.aborted) console.error("[folio]", error);
		}
		field.removeAttribute(WAITS);
		if (this.asked !== asked) return "left";
		this.asked = null;
		const now = this.place(Boolean(wanted));
		if (!now || !this.isAt(asked, now)) return "left";
		if (failed) return "failed";
		if (!next?.trim()) return "nothing";
		this.show({ field: now.field, blockId, base: text, text: next, bar });
		this.tell();
		return "shown";
	}

	/** Without saying that it was not wanted. */
	private hide() {
		this.shown?.field.removeAttribute(ATTRIBUTE);
		this.shown = null;
	}

	private show(shown: Shown) {
		this.shown = shown;
		shown.field.setAttribute(ATTRIBUTE, shown.text);
		this.settle();
	}

	private tell() {
		if (this.told) return;
		const told = document.createElement("span");
		told.className = "fo-suggestion-told";
		told.setAttribute("role", "status");
		this.root()?.append(told);
		// Only what changes in it is read.
		setTimeout(() => {
			told.textContent = this.say();
		}, 50);
		this.told = told;
	}

	private cancel() {
		window.clearTimeout(this.timer);
		this.timer = 0;
		this.asked?.off.abort();
		this.asked?.field.removeAttribute(WAITS);
		this.asked = null;
		this.settle();
	}

	private dismiss(why: "written" | "left" = "left") {
		this.cancel();
		const { shown } = this;
		if (!shown) return;
		this.shown = null;
		shown.field.removeAttribute(ATTRIBUTE);
		this.settle();
		this.suggester?.onDismiss?.(why);
	}

	private accept(part: string) {
		const { shown, suggester } = this;
		if (!shown) return;
		const { field, base, text, bar = false } = shown;
		const left = text.slice(part.length);
		this.shown = null;
		field.removeAttribute(ATTRIBUTE);
		// A step of its own to undo, apart from what was written before and after.
		this.store.endStep();
		richControllers.get(field)?.insertText(part);
		this.store.endStep();
		if (left.trim()) this.show({ ...shown, base: base + part, text: left });
		const whole = !left.trim();
		suggester?.onAccept?.(part, whole);
		if (whole && suggester?.goesOn?.()) {
			this.goesOn = bar;
			// Once the editor has written it down.
			setTimeout(() => void this.ask(undefined, bar));
		}
		this.settle();
	}

	private onKey = (event: KeyboardEvent) => {
		const { shown } = this;
		if (!shown || event.target !== shown.field || this.composing) return;
		// An input method has the key.
		if (event.isComposing || event.keyCode === 229) return;
		const { key, metaKey, ctrlKey, altKey, shiftKey } = event;
		if (altKey || shiftKey) return;
		const plain = !metaKey && !ctrlKey;
		if (key === "Tab" && plain) this.accept(shown.text);
		else if (key === "ArrowRight" && plain && this.suggester?.arrow?.())
			this.accept(shown.text);
		else if (key === "ArrowRight" && !plain) this.accept(firstWord(shown.text));
		else if (key === "Escape" && plain) this.dismiss();
		else return;
		event.preventDefault();
		event.stopPropagation();
	};

	private onMove = () => {
		if (this.composing) return;
		if (this.shown || this.asked) this.check();
		else if (this.timer && !this.place()) this.cancel();
	};

	private onTouch = (event: TouchEvent) => {
		const [touch] = event.touches;
		this.touch =
			this.shown && event.touches.length === 1
				? { x: touch.clientX, y: touch.clientY, at: event.timeStamp }
				: null;
	};

	/** The end of a tap: before that it can be the beginning of a scroll. */
	private onTap = (event: TouchEvent) => {
		const { shown, touch } = this;
		this.touch = null;
		if (!shown || !touch || !event.cancelable) return;
		const [{ clientX: x, clientY: y }] = event.changedTouches;
		if (event.timeStamp - touch.at > TAP_MS) return;
		if (Math.hypot(x - touch.x, y - touch.y) > TAP_MOVES) return;
		if (event.target !== shown.field || !isOn(shown, x, y)) return;
		// Else the caret moves, and the keyboard may look again.
		event.preventDefault();
		this.accept(shown.text);
	};
}

/**
 * Whether a point is on the light letters. They are no element, so nothing says
 * where they are: a copy that is not seen is measured.
 */
function isOn({ field, text }: Shown, x: number, y: number): boolean {
	const copy = field.cloneNode(true) as HTMLElement;
	const box = field.getBoundingClientRect();
	copy.removeAttribute(ATTRIBUTE);
	copy.removeAttribute("contenteditable");
	copy.style.cssText += `;position:fixed;visibility:hidden;box-sizing:border-box;margin:0;left:${box.left}px;top:${box.top}px;width:${box.width}px`;
	const words = document.createElement("span");
	words.textContent = text;
	copy.append(words);
	field.after(copy);
	const at = copy.getBoundingClientRect();
	const [dx, dy] = [box.left - at.left, box.top - at.top];
	const rects = [...words.getClientRects()];
	copy.remove();
	return rects.some(
		(rect) =>
			x >= rect.left + dx - 4 &&
			x <= rect.right + dx + 4 &&
			y >= rect.top + dy - 4 &&
			y <= rect.bottom + dy + 4,
	);
}
