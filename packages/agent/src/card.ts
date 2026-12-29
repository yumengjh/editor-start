import { iconButton, make, pressable, setOff, setText } from "./editor";
import { isLost } from "./follow";
import { icons } from "./icons";
import { levelIndex, levelsOf, quoteOf } from "./places";
import type { OpenCard, Session } from "./plugin";
import { foundPlaces } from "./state";
import type { Mark, Place } from "./types";

type Where = "beside" | "below";
/** "asked": something was said there, and one goes on with that. */
type Look = "open" | "asked" | "read" | "small" | "none";

interface Part {
	draw(mark: Mark): void;
	end?(): void;
}

/**
 * What is on the card of one mark. The editor keeps the card for as long as it
 * is in one place, and calls `update` for every change: what one writes in is
 * made once, and only the rest is brought up to date.
 */
export function drawCard(
	session: Session,
	id: string,
	element: HTMLElement,
	where: Where,
) {
	const root = make("div", "ya-card");
	root.dataset.where = where;
	element.append(root);
	let look: Look = "none";
	let part: Part | null = null;

	const lookNow = (): Look => {
		if (session.open?.id === id)
			return session.editor.isReadOnly()
				? "read"
				: session.chat?.stateOf(id).asked
					? "asked"
					: "open";
		return where === "beside" ? "small" : "none";
	};
	const build = (next: Look): Part | null => {
		const { open } = session;
		if (next === "small") return drawSmall(session, id, root);
		if (next === "none" || !open) return null;
		open.where = where;
		open.element = element;
		return next === "read"
			? drawRead(session, root)
			: drawOpen(session, open, root, next === "asked");
	};
	const update = () => {
		const mark = session.list.get(id);
		if (!mark) return;
		const next = lookNow();
		if (next !== look) {
			part?.end?.();
			root.replaceChildren();
			root.dataset.look = next;
			look = next;
			part = build(next);
		}
		root.toggleAttribute("data-lost", isLost(mark));
		part?.draw(mark);
	};
	update();
	return {
		update,
		destroy() {
			part?.end?.();
			part = null;
			root.remove();
		},
	};
}

const numberOf = () => {
	const number = make("span", "ya-no");
	number.setAttribute("aria-hidden", "true");
	return number;
};

function collapseButton(session: Session) {
	const button = iconButton(
		icons.collapse,
		session.editor.t("agent.collapse"),
		() => session.close(),
	);
	button.classList.add("ya-collapse");
	return button;
}

/** One that is not worked on: what was said, and a press opens it. */
function drawSmall(session: Session, id: string, root: HTMLElement): Part {
	const number = numberOf();
	const text = make("span", "ya-small-text");
	const status = make("span", "ya-status");
	// No button, for the card can be dragged by what is not one.
	const small = make(
		"div",
		"ya-small",
		number,
		make("div", "ya-small-words", text, status),
	);
	small.setAttribute("role", "button");
	small.tabIndex = 0;
	small.addEventListener("mousedown", (event) => event.preventDefault());
	small.addEventListener("click", () => session.openMark(id));
	small.addEventListener("keydown", (event) => {
		if (event.key !== "Enter" && event.key !== " ") return;
		event.preventDefault();
		session.openMark(id);
	});
	root.append(small);
	return {
		draw(mark) {
			setText(number, String(mark.no));
			const { status: how = "", busy = false } =
				session.chat?.stateOf(id) ?? {};
			const note = mark.note?.trim() ?? "";
			setText(text, note);
			text.hidden = !note;
			setText(status, how);
			status.hidden = !how;
			status.toggleAttribute("data-busy", busy);
			small.setAttribute("aria-label", session.titleOf(mark));
		},
	};
}

/** In a document that cannot be changed: to read only. */
function drawRead(session: Session, root: HTMLElement): Part {
	const number = numberOf();
	const quote = make("p", "ya-quote");
	const note = make("p", "ya-note");
	const head = make("div", "ya-head", number, quote, collapseButton(session));
	root.append(head, note);
	leaveByEscape(session, root);
	return {
		draw(mark) {
			setText(number, String(mark.no));
			drawQuote(quote, mark);
			setText(note, mark.note ?? "");
			note.hidden = !mark.note;
		},
	};
}

function drawQuote(quote: HTMLElement, mark: Mark) {
	const text = quoteOf(mark.parts);
	setText(quote, text);
	quote.title = text;
	quote.hidden = !text;
}

/** An input method closes its list with the same key. */
const composes = (event: KeyboardEvent) =>
	event.isComposing || event.keyCode === 229;

function leaveByEscape(session: Session, root: HTMLElement) {
	const leave = (event: KeyboardEvent) => {
		if (event.key !== "Escape" || composes(event)) return;
		event.preventDefault();
		event.stopPropagation();
		session.escape();
	};
	root.addEventListener("keydown", leave);
	return () => root.removeEventListener("keydown", leave);
}

/** The one that is worked on. */
function drawOpen(
	session: Session,
	open: OpenCard,
	root: HTMLElement,
	asked: boolean,
): Part {
	const { t } = session.editor;
	const number = numberOf();
	const range = drawRange(session, open);
	const lost = make("strong", "ya-lost", t("agent.lost"));
	const trash = iconButton(icons.trash, t("agent.remove"), () =>
		session.removeOpen(),
	);
	const all = iconButton(icons.list, t("agent.marks.open"), () =>
		session.toggleList(),
	);
	const collapse = collapseButton(session);
	const quote = make("p", "ya-quote");
	const some = make("p", "ya-some");
	const field = asked ? drawGoOn(session, open) : drawField(session, open);
	const add = pressable(
		make("button", "ya-text-button ya-add", t("agent.add")),
		() => session.addOffer(),
	);
	const remove = pressable(
		make("button", "ya-text-button ya-remove", t("agent.remove")),
		() => session.removeOpen(),
	);
	const again = pressable(make("button", "ya-main", t("agent.again")), () =>
		session.chooseAgain(),
	);
	const key = make("kbd", "ya-key", "↵");
	key.setAttribute("aria-hidden", "true");
	const both = Boolean(session.chat) && !asked;
	const done = pressable(
		make("button", both ? "ya-main ya-quiet" : "ya-main", t("agent.done"), key),
		() => session.close(),
	);
	const nowKey = make("kbd", "ya-key", IS_APPLE ? "⌘↩" : "Ctrl ↩");
	nowKey.setAttribute("aria-hidden", "true");
	const now = pressable(make("button", "ya-main", t("agent.now"), nowKey), () =>
		session.askNow(),
	);
	const foot = make("div", "ya-foot", add, remove, again, done, now);
	root.append(
		make(
			"div",
			"ya-head",
			number,
			range.element,
			lost,
			make("div", "ya-tools", all, trash, collapse),
		),
		quote,
		some,
		field.element,
		foot,
	);
	const stop = leaveByEscape(session, root);

	const draw = (mark: Mark) => {
		const gone = isLost(mark);
		const missing = mark.parts.filter((part) => part.lost).length;
		setText(number, String(mark.no));
		range.element.hidden = gone;
		lost.hidden = !gone;
		trash.hidden = gone;
		// Of only one, this is all there is.
		all.hidden = session.list.marks.length < 2;
		if (!gone) range.draw(foundPlaces(mark));
		drawQuote(quote, mark);
		// Beside it is what was said about it, and the words are right there.
		if (asked && !gone) quote.hidden = true;
		some.hidden = gone || !missing;
		setText(some, some.hidden ? "" : t("agent.lostSome", { count: missing }));
		add.hidden = gone || !open.offer.length;
		remove.hidden = !gone;
		again.hidden = !gone;
		done.hidden = gone || asked;
		now.hidden = gone || !both;
		foot.hidden = [...foot.children].every(
			(each) => each instanceof HTMLElement && each.hidden,
		);
		field.draw(mark);
	};
	// What is selected in the text is no change of the marks.
	open.draw = () => {
		const mark = session.list.get(open.id);
		if (mark) draw(mark);
	};
	return {
		draw,
		end() {
			stop();
			field.end();
			open.draw = undefined;
			open.element = undefined;
		},
	};
}

/** `−  this sentence  ＋` */
function drawRange(session: Session, open: OpenCard) {
	const { t } = session.editor;
	const levels = (places: Place[]) =>
		levelsOf(session.list.blocks, places, session.startOf());
	const step = (by: -1 | 1) => () => {
		const mark = session.list.get(open.id);
		if (!mark) return;
		const places = foundPlaces(mark);
		const all = levels(places);
		// None of them, such as after a place was lost: the way up begins below.
		const next = all[levelIndex(all, places) + by];
		if (next) session.place(open.id, next.places);
	};
	const less = iconButton(icons.less, t("agent.less"), step(-1));
	const name = make("span", "ya-level");
	name.setAttribute("aria-live", "polite");
	const more = iconButton(icons.more, t("agent.more"), step(1));
	const element = make("div", "ya-range", less, name, more);
	element.setAttribute("role", "group");
	element.setAttribute("aria-label", t("agent.range"));
	return {
		element,
		draw(places: Place[]) {
			const all = levels(places);
			const at = levelIndex(all, places);
			const level = all[at]?.name ?? "words";
			setText(
				name,
				level === "words" && places.length > 1
					? t("agent.level.places", { count: places.length })
					: t(`agent.level.${level}`),
			);
			setOff(less, at <= 0);
			setOff(more, at >= all.length - 1);
		},
	};
}

const IS_APPLE = /mac|iphone|ipad/i.test(navigator.platform);

/** What was said and done there, and the field to go on with it. */
function drawGoOn(session: Session, open: OpenCard) {
	const element = make("div", "ya-go-on");
	const ready = session.chat?.now();
	const at = ready?.loaded.drawAtMark(element, ready.context, open.id);
	open.goOn = at;
	return {
		element,
		draw() {
			if (!open.focus || !at) return;
			open.focus = false;
			// The card is put together first.
			queueMicrotask(() => session.open === open && at.focus());
		},
		end() {
			open.focus = element.contains(document.activeElement);
			open.goOn = undefined;
			at?.destroy();
		},
	};
}

const caretOf = (field: HTMLTextAreaElement): [number, number] => [
	field.selectionStart,
	field.selectionEnd,
];

/** Where one writes, wherever that is put. */
export function makeField(
	session: Session,
	open: OpenCard,
): HTMLTextAreaElement {
	const { t } = session.editor;
	const field = make("textarea", "ya-field");
	field.rows = 1;
	field.placeholder = t("agent.placeholder");
	field.enterKeyHint = "done";
	field.setAttribute("aria-label", t("agent.note"));

	field.addEventListener("compositionstart", () => {
		open.touched = true;
	});
	field.addEventListener("input", (event) => {
		open.touched = true;
		session.keepWords(event instanceof InputEvent && event.isComposing);
	});
	field.addEventListener("compositionend", () => session.keepWords());
	field.addEventListener("keydown", (event) => {
		if (composes(event) || open.suggest?.onKey(event)) return;
		// ⇧ begins a line.
		if (event.key !== "Enter" || event.shiftKey || event.altKey) return;
		event.preventDefault();
		event.stopPropagation();
		// It costs nothing to keep it: that is the key one hits by habit.
		if ((event.metaKey || event.ctrlKey) && session.chat) session.askNow();
		else session.close();
	});
	field.addEventListener("focus", () => {
		open.focused = true;
		open.focus = false;
	});
	field.addEventListener("blur", () => {
		// Being taken off the page is not leaving it: it may be drawn elsewhere.
		if (!field.isConnected || open.field !== field) return;
		open.focused = false;
		session.keepWords();
		session.list.save();
	});
	return field;
}

/**
 * The field in its card. A hidden copy of the words in the same cell of a grid
 * makes it as high as they are: nothing is measured, so nothing jumps.
 */
function drawField(session: Session, open: OpenCard) {
	/** One writes already, while the card was on its way. */
	const early = open.field;
	const field = early ?? makeField(session, open);
	if (early) {
		open.caret = caretOf(early);
		open.focus = document.activeElement === early;
	}
	const element = make("div", "ya-say", field);
	open.field = field;
	open.early?.remove();
	open.early = undefined;
	const grow = () => {
		element.dataset.words = field.value || field.placeholder;
	};
	const write = (note = "") => {
		if (field.value !== note) field.value = note;
		grow();
	};
	const typed = () => {
		grow();
		open.suggest?.open();
	};
	field.addEventListener("input", typed);

	let list: { element: HTMLElement; destroy(): void } | undefined;
	let ended = false;
	let placed = () => {};
	const place = new Promise<void>((resolve) => {
		placed = resolve;
	});
	void Promise.all([session.chat?.ready(), place]).then(([ready]) => {
		if (!ready || ended || open.field !== field) return;
		const suggest = ready.loaded.suggestIn(
			field,
			ready.context,
			(text, caret) => {
				field.value = text;
				field.setSelectionRange(caret, caret);
				open.touched = true;
				session.keepWords();
				grow();
			},
		);
		list = suggest;
		open.suggest = suggest;
		element.after(suggest.element);
		// One was faster than it came.
		if (document.activeElement === field) suggest.open();
	});

	/** A few frames, for the card may not be where it belongs yet. */
	const takeFocus = (tries: number) => {
		if (!open.focus || session.open !== open || open.field !== field) return;
		if (field.isConnected) {
			field.focus({ preventScroll: true });
			if (document.activeElement === field) {
				const { length } = field.value;
				const [start, end] = open.caret ?? [length, length];
				field.setSelectionRange(start, end);
				return;
			}
		}
		if (tries) requestAnimationFrame(() => takeFocus(tries - 1));
	};

	let drawn = false;
	return {
		element,
		draw(mark: Mark) {
			// Another device may have had something to say, but not over one's words.
			if (!open.touched) write(mark.note);
			if (drawn) return;
			drawn = true;
			if (open.touched && !early) write(mark.note);
			grow();
			// The card is put together first.
			queueMicrotask(() => {
				placed();
				takeFocus(5);
			});
		},
		end() {
			ended = true;
			field.removeEventListener("input", typed);
			list?.destroy();
			open.suggest = undefined;
			if (open.field !== field) return;
			session.keepWords();
			open.caret = caretOf(field);
			open.focus = open.focused;
			open.field = undefined;
		},
	};
}
