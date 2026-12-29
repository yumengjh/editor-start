import {
	type AgentEditor,
	iconButton,
	make,
	pressable,
	setOff,
	setText,
} from "./editor";
import { icons } from "./icons";
import { levelsOf, partsOf, samePlaces } from "./places";
import type { Session } from "./plugin";
import { foundPlaces, type Kept } from "./state";
import { sentenceAt, textOf } from "./text";
import type { DocBlock, Mark, Place } from "./types";

/** Time enough to read a line and to press beside it. */
const NOTICE_MS = 6000;
/** As long as `ya-out` in the styles. */
const LEAVE_MS = 160;
/** Above whatever else is at the bottom. */
const APART = 10;

export interface Notice {
	text: string;
	action: string;
	run(): void;
	/** It is gone, taken or not. */
	end(): void;
}

/* ------------------------------ at the bottom ----------------------------- */

/** What floats at the bottom of the editor, above its own bars. */
export class Bottom {
	private readonly element = make("div", "ya-bottom");
	private readonly observer: ResizeObserver;
	private endNotice?: () => void;
	private frame = 0;

	constructor(private readonly editor: AgentEditor) {
		this.observer = new ResizeObserver(() => this.place());
		if (!editor.root) return;
		editor.root.append(this.element);
		this.observer.observe(editor.root);
	}

	/** Which bars there are is up to the host, and to the look. */
	private place() {
		const { root } = this.editor;
		if (!root || !this.element.childElementCount) return;
		const all = root.getBoundingClientRect();
		const middle = all.left + all.width / 2;
		let top = all.bottom;
		for (const bar of root.querySelectorAll(
			":scope > :is(.fo-format-toolbar, .fo-statusbar, .fo-review-controls)",
		)) {
			const box = bar.getBoundingClientRect();
			const there =
				box.height > 0 &&
				box.top > all.top + all.height / 2 &&
				box.left < middle &&
				box.right > middle &&
				getComputedStyle(bar).visibility !== "hidden";
			if (there) top = Math.min(top, box.top);
		}
		const lift = all.bottom - top;
		this.element.style.setProperty(
			"--ya-lift",
			lift ? `${Math.round(lift + APART)}px` : "0px",
		);
	}

	/** Once the editor has drawn what changed, and before that is seen. */
	settle() {
		cancelAnimationFrame(this.frame);
		if (this.element.childElementCount)
			this.frame = requestAnimationFrame(() => this.place());
	}

	show(bar: HTMLElement) {
		this.element.append(bar);
		this.place();
		this.settle();
	}

	/** Out of the way at once, and out of sight a moment later. */
	hide(bar: HTMLElement) {
		bar.dataset.leaves = "";
		bar.setAttribute("inert", "");
		setTimeout(() => bar.remove(), LEAVE_MS);
	}

	notice({ text, action, run, end }: Notice) {
		this.clear();
		let timer: ReturnType<typeof setTimeout>;
		let left = false;
		const words = make("span", "ya-bar-text");
		const bar = make("div", "ya-bar ya-notice", words);
		const leave = () => {
			if (left) return;
			left = true;
			clearTimeout(timer);
			this.endNotice = undefined;
			this.hide(bar);
			end();
		};
		const wait = () => {
			clearTimeout(timer);
			if (!left) timer = setTimeout(leave, NOTICE_MS);
		};
		bar.append(
			pressable(make("button", "ya-bar-button", action), () => {
				run();
				leave();
			}),
		);
		// Read out only when it changes, so the words come after the element.
		words.setAttribute("role", "status");
		requestAnimationFrame(() => setText(words, text));
		// Not from under the pointer, nor from one who got there with Tab.
		bar.addEventListener("pointerenter", () => clearTimeout(timer));
		bar.addEventListener("pointerleave", wait);
		bar.addEventListener("focusin", () => clearTimeout(timer));
		bar.addEventListener("focusout", wait);
		this.endNotice = leave;
		this.show(bar);
		wait();
	}

	clear() {
		this.endNotice?.();
	}

	end() {
		this.clear();
		cancelAnimationFrame(this.frame);
		this.observer.disconnect();
		this.element.remove();
	}
}

/* --------------------------------- marking -------------------------------- */

/** One thing that was done, to take it back: `kept` is how it was before. */
interface Step {
	id: string;
	kept?: Kept;
}

export interface Pointing {
	draw(): void;
	end(): void;
}

const inside = (outer: Place, inner: Place): boolean => {
	if (outer.block !== inner.block) return false;
	if (outer.kind === "block") return true;
	if (outer.kind === "text")
		return (
			inner.kind === "text" && outer.from <= inner.from && outer.to >= inner.to
		);
	return (
		inner.kind === "cells" &&
		outer.from[0] <= inner.from[0] &&
		outer.from[1] <= inner.from[1] &&
		outer.to[0] >= inner.to[0] &&
		outer.to[1] >= inner.to[1]
	);
};

/** What a tap means: a sentence, a line of code, a cell, a whole picture. */
function meantBy(blocks: DocBlock[], place: Place): Place | null {
	if (place.kind !== "text" || place.from !== place.to) return place;
	const block = blocks.find(({ id }) => id === place.block);
	if (!block) return null;
	const [from, to] = sentenceAt(textOf(block), place.from);
	// Between two paragraphs, say: there is nothing to mark.
	return to > from ? { ...place, from, to } : null;
}

/** The paragraph a sentence is in; what is whole already is that itself. */
function wholeOf(blocks: DocBlock[], place: Place): Place[] {
	const larger = levelsOf(blocks, [place]).find(
		({ name }) => name === "paragraph" || name === "block",
	);
	return larger?.places ?? [place];
}

/**
 * Marks one place after the other, without opening a card: a tap marks a
 * sentence, another one its paragraph, and a third one takes it back.
 * `again`: only one place, for a mark that lost its own.
 */
export function startPointing(session: Session, again?: string): Pointing {
	const { editor, bottom, list } = session;
	const { t } = editor;
	const steps: Step[] = [];
	/** Marked since this began. */
	const ours = new Set<string>();

	const remember = (id: string, before?: Mark) =>
		steps.push({ id, kept: before && list.keep(before) });
	const add = (places: Place[]) => {
		const parts = partsOf(list.blocks, places);
		if (!parts.length) return;
		const { id } = list.add(parts);
		ours.add(id);
		remember(id);
		session.changed();
	};
	const widen = (mark: Mark, places: Place[]) => {
		remember(mark.id, mark);
		session.place(mark.id, places);
	};
	const takeOff = (mark: Mark) => {
		remember(mark.id, mark);
		session.remove(mark.id);
	};
	const takeBack = () => {
		const step = steps.pop();
		if (!step) return;
		if (step.kept) list.putBack(step.kept);
		else list.drop(step.id);
		session.changed();
	};
	const choose = (places: readonly Place[]) => {
		if (!again) return;
		session.place(again, places);
		session.setPointing(false);
		session.openMark(again);
	};

	const markAt = (at: Place, whole: Place[]): Mark | undefined => {
		const marks = [...list.marks].reverse();
		const exactly = (places: Place[]) =>
			marks.find((mark) => samePlaces(foundPlaces(mark), places));
		return (
			exactly([at]) ??
			exactly(whole) ??
			// Words that were selected by hand: a tap on them takes that back.
			marks.find(
				(mark) =>
					ours.has(mark.id) &&
					foundPlaces(mark).some((place) => inside(place, at)),
			)
		);
	};
	const onPoint = (place: Place) => {
		const at = meantBy(list.blocks, place);
		if (!at) return;
		if (again) return choose([at]);
		const whole = wholeOf(list.blocks, at);
		const mark = markAt(at, whole);
		if (!mark) add([at]);
		else if (samePlaces(foundPlaces(mark), [at]) && !samePlaces([at], whole))
			widen(mark, whole);
		else takeOff(mark);
	};
	const onSelect = ({ places }: { places: Place[] }) => {
		if (again) return choose(places);
		if (!list.marks.some((mark) => samePlaces(foundPlaces(mark), places)))
			add(places);
	};
	const leave = () => session.setPointing(false);

	const text = make("span", "ya-bar-text");
	text.setAttribute("aria-live", "polite");
	const back = iconButton(icons.undo, t("agent.takeBack"), takeBack);
	const done = pressable(
		make(
			"button",
			again ? "ya-bar-button" : "ya-bar-button ya-bar-done",
			t(again ? "agent.cancel" : "agent.finish"),
		),
		leave,
	);
	const mine = () => list.marks.filter(({ id }) => ours.has(id));
	/** The one that was touched last: what should happen there. */
	const say = pressable(make("button", "ya-bar-button", t("agent.say")), () => {
		const marked = mine().map(({ id }) => id);
		const id =
			[...steps].reverse().find((step) => marked.includes(step.id))?.id ??
			marked.at(-1);
		leave();
		if (id) session.openMark(id, undefined, true);
	});
	const others = iconButton(icons.list, t("agent.marks.open"), () =>
		session.toggleList(),
	);
	const handle = pressable(make("button", "ya-bar-button"), () => {
		const ids = mine().map(({ id }) => id);
		leave();
		void session.chat?.say({ marks: ids });
	});
	const bar = make(
		"div",
		"ya-bar",
		...(again ? [] : [back]),
		text,
		...(again ? [] : [others, say]),
		...(again || !session.chat ? [] : [handle]),
		done,
	);
	bar.setAttribute("role", "toolbar");
	bar.setAttribute("aria-label", t("agent.picking"));

	const draw = () => {
		const count = mine().length;
		setText(handle, t("agent.handle", { count }));
		handle.hidden = !count;
		say.hidden = !count;
		others.hidden = count > 0 || !list.marks.length;
		setText(
			text,
			again
				? t("agent.againHint")
				: count
					? t("agent.count", { count })
					: t("agent.pickHint"),
		);
		text.toggleAttribute("data-count", !again && count > 0);
		setOff(back, !steps.length);
	};
	draw();
	bottom.clear();
	bottom.show(bar);
	editor.pick({ onPoint, onSelect, onLeave: leave });

	return {
		draw,
		end() {
			editor.pick(null);
			for (const { kept } of steps) if (kept) list.forget(kept);
			bottom.hide(bar);
		},
	};
}
