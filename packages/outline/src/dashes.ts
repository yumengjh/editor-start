import type { Editor, Heading } from "./editor";
import { button, el, ICONS, isCalm } from "./icons";
import { beginning, long, nearest, thinned } from "./rows";

/** Of a finger or a pointer: the first card waits, as one may only pass by. */
const FIRST_MS = 70;
/** And it stays as long, for the way to the card. */
const STAYS_MS = 180;
/** Above and below the dashes; the same as in the styles. */
const PAD = 8;
/** From one dash to the next. */
const PITCH = { most: 10, least: 5 };
/** Of the height that there is. */
const SHARE = 0.62;

/** What the card keeps clear of, px from the top and the bottom of the editor. */
export interface Span {
	top: number;
	bottom: number;
}

/**
 * The outline put away: a dash for each heading. Those near the pointer grow
 * towards the text, as a wave that goes along with it, and a card says what the
 * one under it is about.
 */
export class Dashes {
	readonly rail = el("div", "yol-rail");
	readonly card: HTMLButtonElement;
	private readonly bring: HTMLButtonElement;
	private readonly bar = el("div", "yol-dashes");
	private marks: HTMLElement[] = [];
	private headings: readonly Heading[] = [];
	private current = 0;
	/** Which heading each of them is of. */
	private shown: number[] = [];
	private pitch = PITCH.most;
	/** Where the pointer is among them, in dashes; null: nowhere. */
	private at: number | null = null;
	/** The dash the card is about; -1: there is none. */
	private told = -1;
	private timer = 0;

	constructor(
		private readonly editor: Editor,
		private readonly onGo: (id: string) => void,
		onBring: () => void,
		private readonly span: () => Span,
	) {
		const { bar, rail } = this;
		this.bring = button(
			"fo-icon-btn yol-bring",
			ICONS.outline,
			editor.t("toc.list"),
			onBring,
		);
		this.card = button("fo-floating yol-card", "", "", () => {
			this.choose();
			this.leave();
		});
		this.card.removeAttribute("aria-label");
		this.card.tabIndex = -1;
		bar.tabIndex = 0;
		bar.setAttribute("role", "slider");
		bar.setAttribute("aria-orientation", "vertical");
		bar.setAttribute("aria-label", editor.t("toc.jump"));
		rail.append(this.bring, bar);

		bar.addEventListener("pointermove", (e) => this.point(this.placeOf(e)));
		// A finger slides over them, and goes where it lets go.
		bar.addEventListener("pointerdown", (e) => {
			e.preventDefault();
			if (e.pointerType !== "mouse") bar.setPointerCapture(e.pointerId);
			this.point(this.placeOf(e));
		});
		bar.addEventListener("pointerup", (e) => {
			this.choose();
			if (e.pointerType !== "mouse") this.leave();
		});
		bar.addEventListener("pointercancel", () => this.leave());
		bar.addEventListener("mousedown", (e) => e.preventDefault());
		for (const each of [rail, this.card]) {
			each.addEventListener("pointerenter", (e) => {
				if (e.pointerType === "mouse" && this.at !== null)
					clearTimeout(this.timer);
			});
			each.addEventListener("pointerleave", (e) => {
				if (e.pointerType === "mouse") this.leave(STAYS_MS);
			});
		}
		bar.addEventListener("keydown", (e) => this.onKey(e));
		bar.addEventListener("blur", () => this.leave());
	}

	/** `high`: of what it is in the middle of. `canList`: there is room for the list. */
	draw(
		headings: readonly Heading[],
		current: string | null,
		high: number,
		canList: boolean,
	) {
		this.bring.hidden = !canList;
		const room = high * SHARE;
		const shown = thinned(headings, Math.floor(room / PITCH.least));
		if (headings !== this.headings || shown.length !== this.shown.length) {
			this.leave();
			this.headings = headings;
			this.shown = shown;
			while (this.marks.length > shown.length) this.marks.pop()?.remove();
			while (this.marks.length < shown.length) {
				const mark = document.createElement("i");
				this.marks.push(mark);
				this.bar.append(mark);
			}
		}
		this.pitch = Math.max(
			PITCH.least,
			Math.min(PITCH.most, room / Math.max(1, shown.length)),
		);
		this.bar.style.setProperty("--pitch", `${this.pitch}px`);
		this.current = nearest(
			shown,
			headings.findIndex(({ id }) => id === current),
		);
		this.paint();
	}

	/** After a moment: the pointer may be on its way to the card. */
	leave(ms = 0) {
		clearTimeout(this.timer);
		const end = () => {
			this.at = null;
			this.rail.removeAttribute("data-follows");
			this.untell();
			this.paint();
		};
		if (ms) this.timer = window.setTimeout(end, ms);
		else end();
	}

	stop() {
		clearTimeout(this.timer);
	}

	private paint() {
		const { at, current, marks, bar, shown, headings } = this;
		const on = at === null ? current : Math.round(at);
		marks.forEach((mark, i) => {
			const size =
				at === null
					? i === current
						? 16 / 26
						: 6 / 26
					: long(Math.abs(i - at));
			mark.style.setProperty("--long", size.toFixed(3));
			mark.className = i === on ? "on" : i === current ? "near" : "";
		});
		if (!shown.length) return;
		bar.setAttribute("aria-valuemin", "1");
		bar.setAttribute("aria-valuemax", String(shown.length));
		bar.setAttribute("aria-valuenow", String(on + 1));
		bar.setAttribute("aria-valuetext", headings[shown[on]]?.text ?? "");
	}

	private placeOf(event: PointerEvent) {
		const { top } = this.bar.getBoundingClientRect();
		return (event.clientY - top - PAD) / this.pitch - 0.5;
	}

	private point(place: number) {
		const was = this.at === null ? -1 : Math.round(this.at);
		this.at = Math.max(0, Math.min(this.shown.length - 1, place));
		this.rail.setAttribute("data-follows", "");
		this.paint();
		const i = Math.round(this.at);
		// After the first one the others are there at once.
		if (this.told >= 0) {
			clearTimeout(this.timer);
			return this.tell(i);
		}
		if (was === i) return;
		clearTimeout(this.timer);
		this.timer = window.setTimeout(() => this.tell(i), FIRST_MS);
	}

	private choose() {
		const i = this.at === null ? -1 : Math.round(this.at);
		clearTimeout(this.timer);
		// It would lie over what one is taken to.
		this.untell();
		const heading = this.headings[this.shown[i]];
		if (heading) this.onGo(heading.id);
	}

	private tell(i: number) {
		const heading = this.headings[this.shown[i]];
		const { card, editor } = this;
		if (this.told === i || !heading || !editor.root) return;
		const first = this.told < 0;
		this.told = i;
		const title = document.createElement("b");
		title.textContent = heading.text || editor.t("toc.untitled");
		const says = beginning(editor.getBlocks(), this.headings, this.shown[i]);
		const words = document.createElement("span");
		words.textContent = says;
		card.replaceChildren(title, ...(says ? [words] : []));
		// In the middle beside its dash, but never out of the editor.
		const frame = editor.root.getBoundingClientRect();
		const dash = this.marks[i].getBoundingClientRect();
		const high = card.offsetHeight;
		const { top, bottom } = this.span();
		const middle = dash.top + dash.height / 2 - frame.top;
		const y = Math.max(
			top,
			Math.min(frame.height - bottom - high, middle - high / 2),
		);
		if (first) card.style.transition = "none";
		card.style.setProperty("--y", `${Math.round(y)}px`);
		if (first) {
			void card.offsetWidth;
			card.style.transition = "";
		} else if (!isCalm())
			for (const each of card.children)
				each.animate([{ opacity: 0.25 }, { opacity: 1 }], {
					duration: 160,
					easing: "ease-out",
				});
		card.setAttribute("data-open", "");
	}

	private untell() {
		this.told = -1;
		this.card.removeAttribute("data-open");
	}

	private onKey(event: KeyboardEvent) {
		const now = this.at === null ? this.current : Math.round(this.at);
		const to = {
			ArrowDown: now + 1,
			ArrowUp: now - 1,
			Home: 0,
			End: this.shown.length - 1,
		}[event.key];
		if (to !== undefined) this.point(to);
		else if (event.key === "Enter" || event.key === " ") {
			this.at ??= now;
			this.choose();
		} else if (event.key === "Escape" && this.at !== null) this.leave();
		else return;
		event.preventDefault();
		event.stopPropagation();
	}
}
