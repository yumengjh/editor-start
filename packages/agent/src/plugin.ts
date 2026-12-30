import { drawCard, makeField } from "./card";
import {
	type AgentEditor,
	type Annotation,
	type AnnotationCard,
	make,
} from "./editor";
import { isLost } from "./follow";
import { icons } from "./icons";
import { storedMarks } from "./kept";
import { MARKS, marksPanel } from "./list";
import { messages } from "./locale";
import { BUTTON, type ChatOptions, Conversation, NAME } from "./panel";
import { Bottom, type Pointing, startPointing } from "./picking";
import { partsOf, samePlaces } from "./places";
import { isPredicting } from "./predicting";
import { foundPlaces, type Kept, MarkList, placeOf } from "./state";
import type { Mark, MarkStore, Place } from "./types";

export type Lines = "current" | "all";

export interface AgentOptions {
	/**
	 * Which document it is, for the store. A function is asked again whenever
	 * another document is loaded into the editor. Default: its `storageKey`.
	 */
	doc?: string | ((editor: AgentEditor) => string);
	/**
	 * Where marks are kept. Default: the editor's `storage`, when it is known
	 * which document it is; else only in memory.
	 */
	store?: MarkStore;
	/**
	 * Lines from the words to the cards beside the text: only that of the open
	 * card (default), or all. `setLines` changes it later.
	 */
	lines?: Lines;
	/**
	 * Offer "Mark" on the toolbars and in the block's menu, and the conversation
	 * in the corner. Default true.
	 */
	buttons?: boolean;
	/** The conversation beside the document. Default true; false: only marks. */
	chat?: boolean | ChatOptions;
}

export type AgentPlugin = ReturnType<typeof createAgent>;

/** Where the caret was, for when the card is done with it. */
interface Caret {
	element: HTMLElement;
	range?: Range;
}

/** The one card that can be written in. */
export interface OpenCard {
	readonly id: string;
	/** Only just added: Escape takes it back, unless something was written. */
	readonly fresh: boolean;
	wrote: boolean;
	/** Its words are newer than any that are stored. */
	touched: boolean;
	/** The words it began with, for the way back from a larger range. */
	start?: Kept;
	readonly back?: Caret;
	/** What is selected in the text now and could be added. */
	offer: Place[];
	/** The caret goes into the field, as soon as that is there. */
	focus: boolean;
	focused: boolean;
	caret?: [start: number, end: number];
	where?: "beside" | "below";
	/** Holds the field until there is a card. */
	early?: HTMLElement;
	/** While it is drawn. */
	element?: HTMLElement;
	field?: HTMLTextAreaElement;
	/** What "/" and "@" offer in it. */
	suggest?: { open(): void; onKey(event: KeyboardEvent): boolean };
	/** To go on, where something was asked already. */
	goOn?: { focus(): void };
	draw?(): void;
}

/** Everything one editor has of it. */
export class Session {
	list: MarkList;
	open: OpenCard | null = null;
	pointing: Pointing | null = null;
	/** Of the panel with all marks, while it is open. */
	drawList?: () => void;
	readonly bottom: Bottom;
	private readonly cards = new Map<string, AnnotationCard>();
	private readonly off = new AbortController();
	private readonly unsubscribe: () => unknown;
	private looking?: ReturnType<typeof setTimeout>;
	private ended = false;
	readonly chat: Conversation | null;

	constructor(
		readonly editor: AgentEditor,
		private readonly options: AgentOptions,
		/** Whoever listens to the plugin. */
		readonly tell: () => void,
		private readonly lines: () => Lines,
	) {
		this.bottom = new Bottom(editor);
		const { chat = true } = options;
		this.chat = chat ? new Conversation(this, chat === true ? {} : chat) : null;
		this.list = this.listOf(this.docOf());
		const { signal } = this.off;
		// Which of these comes with a selection depends on what is selected.
		document.addEventListener("selectionchange", this.look, { signal });
		document.addEventListener("pointerup", this.look, { signal });
		this.unsubscribe = editor.store.subscribe(this.look);
		// A phone closes a page without saying more than this.
		const save = () => {
			this.keepWords();
			this.list.save();
		};
		window.addEventListener("pagehide", save, { signal });
		document.addEventListener(
			"visibilitychange",
			() => document.visibilityState === "hidden" && save(),
			{ signal },
		);
	}

	begin() {
		this.list.load();
		// Also when there is none: the editor then fetches what draws them.
		this.show();
		this.chat?.preload();
	}

	end() {
		this.keepWords();
		this.chat?.end();
		this.ended = true;
		this.list.end();
		this.off.abort();
		this.unsubscribe();
		clearTimeout(this.looking);
		this.open?.early?.remove();
		this.pointing?.end();
		this.bottom.end();
	}

	private docOf() {
		const { doc = this.editor.storageKey ?? "" } = this.options;
		return typeof doc === "string" ? doc : doc(this.editor);
	}

	private listOf(doc: string) {
		const { storage } = this.editor;
		return new MarkList({
			doc,
			blocks: this.editor.getBlocks(),
			store:
				this.options.store ??
				(storage && doc ? storedMarks(storage) : undefined),
			onArrive: () => this.changed(),
			isWriting: (id) => this.open?.id === id && this.open.touched,
		});
	}

	/* -------------------------------- shown ------------------------------- */

	changed() {
		if (this.ended) return;
		this.show();
		this.chat?.changed();
		this.pointing?.draw();
		this.drawList?.();
		this.bottom.settle();
		this.tell();
	}

	private show() {
		// Removed on another device.
		if (this.open && !this.list.get(this.open.id)) this.leave();
		const { marks } = this.list;
		for (const id of this.cards.keys())
			if (!this.list.get(id)) this.cards.delete(id);
		this.editor.annotate(
			NAME,
			marks.map((mark) => this.annotationOf(mark)),
		);
	}

	private annotationOf(mark: Mark): Annotation {
		const { id, note, by } = mark;
		const lost = isLost(mark);
		const current = this.open?.id === id;
		const state = this.chat?.stateOf(id);
		return {
			id,
			// Of one that is gone, where it was: its number has to be somewhere.
			places: lost ? mark.parts.slice(0, 1).map(placeOf) : foundPlaces(mark),
			look: lost ? "none" : by === "ai" ? "hint" : "mark",
			label: String(mark.no),
			title: this.titleOf(mark),
			current,
			busy: state?.busy,
			news: state?.news,
			status: state?.status,
			joins: state?.joins,
			line: this.lines() === "all",
			onOpen: () => (current ? this.close() : this.openMark(id)),
			card: current || note || state?.status ? this.cardOf(id) : undefined,
		};
	}

	redraw() {
		this.show();
	}

	titleOf(mark: Mark): string {
		const { t } = this.editor;
		const { no, note } = mark;
		if (isLost(mark)) return t("agent.titleLost", { no });
		const title = note
			? t("agent.titleNote", { no, note })
			: t("agent.title", { no });
		const status = this.chat?.stateOf(mark.id).status;
		return status ? `${title}${t("agent.chat.dot")}${status}` : title;
	}

	private cardOf(id: string): AnnotationCard {
		let card = this.cards.get(id);
		if (!card) {
			card = {
				render: (element, { where }) => drawCard(this, id, element, where),
			};
			this.cards.set(id, card);
		}
		return card;
	}

	/* ------------------------------ one card ------------------------------ */

	/** `writes`: to say something about it, so that a phone's keyboard comes. */
	openMark(id: string, fresh?: { start: Place[] }, writes = false) {
		if (this.open?.id === id) {
			const { goOn, field } = this.open;
			return goOn ? goOn.focus() : field?.focus({ preventScroll: true });
		}
		const mark = this.list.get(id);
		if (!mark) return;
		this.setPointing(false);
		const back = this.caretNow();
		const focus = Boolean(fresh) || writes || this.mayFocus();
		this.keepWords();
		this.leave();
		this.open = {
			id,
			fresh: Boolean(fresh),
			wrote: Boolean(mark.note),
			touched: false,
			back,
			offer: [],
			focus: focus && !this.editor.isReadOnly(),
			focused: false,
		};
		this.startAt(fresh?.start ?? foundPlaces(mark));
		// The editor holds on to words across blocks, and would take the caret back.
		if (this.open.focus) this.editor.setSelection(null);
		this.chat?.seen(id);
		const [block] = this.chat?.stateOf(id).joins ?? [];
		// The buttons at the bottom are then about this one.
		if (block) this.editor.review.goTo(block);
		this.changed();
		this.catchWords(this.open);
	}

	/**
	 * The editor fetches what draws cards when it is first needed. Until then
	 * the caret would be in the text, and typing replace the words just marked.
	 */
	private catchWords(open: OpenCard) {
		// The editor draws at the end of this task, if it can.
		queueMicrotask(() => {
			const { root } = this.editor;
			if (this.open !== open || !open.focus || !root) return;
			if (open.field || open.element) return;
			const field = makeField(this, open);
			const early = make("div", "ya-early", field);
			early.addEventListener("keydown", (event) => {
				if (event.key !== "Escape" || event.isComposing) return;
				event.preventDefault();
				this.escape();
			});
			// As on a card: the document's shortcuts are not meant.
			for (const type of ["keydown", "beforeinput", "input", "paste"])
				early.addEventListener(type, (event) => event.stopPropagation());
			field.value = this.list.get(open.id)?.note ?? "";
			root.append(early);
			open.field = field;
			open.early = early;
			field.focus({ preventScroll: true });
		});
	}

	/** A tap on a number brings up no keyboard that was not there. */
	private mayFocus() {
		if (!matchMedia("(pointer: coarse)").matches) return true;
		const { activeElement } = document;
		return (
			activeElement instanceof HTMLElement &&
			Boolean(this.editor.root?.contains(activeElement)) &&
			(activeElement.isContentEditable ||
				activeElement instanceof HTMLTextAreaElement)
		);
	}

	/** Whether the caret, or the focus, is on its card. */
	private isHeld({ element, field }: OpenCard) {
		const { activeElement } = document;
		return Boolean(
			activeElement &&
				(activeElement === field || element?.contains(activeElement)),
		);
	}

	private caretNow(): Caret | undefined {
		const { activeElement: element } = document;
		if (this.open && this.isHeld(this.open)) return this.open.back;
		if (
			!(element instanceof HTMLElement) ||
			!this.editor.root?.contains(element)
		)
			return undefined;
		const selection = document.getSelection();
		return {
			element,
			range:
				element.isContentEditable && selection?.rangeCount
					? selection.getRangeAt(0).cloneRange()
					: undefined,
		};
	}

	/** What is written goes to the mark, also in the middle of a word. */
	keepWords(composing = false) {
		const { open } = this;
		if (this.ended || !open?.field || !open.touched) return;
		const { value } = open.field;
		if (value.trim()) open.wrote = true;
		if (!composing) this.list.setNote(open.id, value.trim() ? value : "");
	}

	/** Nothing is open any more; whoever calls it shows that. */
	private leave() {
		const { open } = this;
		if (open?.start) this.list.forget(open.start);
		// The caret goes back first, and with it a phone's keyboard stays.
		if (open?.early) setTimeout(() => open.early?.remove());
		this.open = null;
	}

	/** Its words are kept. `cancel`: the mark was not meant, and goes. */
	close(cancel = false) {
		const { open } = this;
		if (!open) return;
		this.keepWords();
		const held = this.isHeld(open);
		this.leave();
		if (cancel) this.list.drop(open.id);
		else this.list.save();
		this.changed();
		// While its field is still there, so that the keyboard does not move.
		if (held && open.back) putBack(open.back, !cancel);
	}

	escape() {
		const { open } = this;
		if (open) this.keepWords();
		this.close(Boolean(open?.fresh && !open.wrote));
	}

	/** What stands in the field is to be done now; without words, what is best. */
	askNow() {
		const { open, chat } = this;
		if (!open?.field || !chat || this.editor.isReadOnly()) return;
		this.keepWords();
		this.list.save();
		// It is meant, also without words.
		open.wrote = true;
		const text = open.field.value.trim();
		// One wants to see what becomes of it now.
		if (matchMedia("(pointer: coarse)").matches) open.field.blur();
		void chat.say({ at: open.id, text });
	}

	/**
	 * Opens the mark after the open one, or after the caret, in the order of the
	 * text and round and round; `by` -1: the one before. False: there is none.
	 */
	step(by: 1 | -1): boolean {
		const { open } = this;
		const { order, all } = this.placed();
		if (!all.length) return false;
		const now = all.findIndex(({ mark }) => mark.id === open?.id);
		let next = now + by;
		if (now < 0) {
			const caret = document.activeElement?.closest("[data-block-id]");
			const line =
				order.get(caret?.getAttribute("data-block-id") ?? "") ??
				(by > 0 ? -1 : order.size);
			const after = all.findIndex((each) => each.line >= line);
			next = by > 0 ? after : (after < 0 ? all.length : after) - 1;
			if (by > 0 && after < 0) next = 0;
		}
		this.visit(all[(next + all.length) % all.length].mark.id);
		return true;
	}

	/** Each with its line, in the order of the text. */
	private placed() {
		const order = new Map(
			this.editor.getBlocks().map(({ id }, i) => [id, i] as const),
		);
		const all = this.list.marks
			.map((mark) => {
				const part = firstPart(mark);
				return {
					mark,
					line: order.get(part.block) ?? order.size,
					from: part.kind === "text" ? part.from : 0,
				};
			})
			.sort(
				(a, b) => a.line - b.line || a.from - b.from || a.mark.no - b.mark.no,
			);
		return { order, all };
	}

	inOrder = (): Mark[] => this.placed().all.map(({ mark }) => mark);

	/** Goes to where it is, and opens it. */
	visit(id: string) {
		const mark = this.list.get(id);
		if (!mark) return;
		const { block } = firstPart(mark);
		if (!this.inSight(block)) this.editor.scrollToBlock(block, "center");
		this.openMark(id);
	}

	/** All marks in a panel, or none. `back`: to what was there before. */
	toggleList(back?: () => void) {
		const { editor } = this;
		if (editor.getSide() === MARKS) return editor.closeSide();
		this.setPointing(false);
		// On a phone it lies where the card is.
		if (matchMedia("(pointer: coarse)").matches) this.close();
		editor.openSide(marksPanel(this, back));
	}

	/** Whoever takes several off keeps the way back, as long as it is offered. */
	takeOff(ids: readonly string[]) {
		this.keepWords();
		const { list } = this;
		const kept = ids.flatMap((id) => {
			const mark = list.get(id);
			return mark ? [list.keep(mark)] : [];
		});
		if (this.open && ids.includes(this.open.id)) this.leave();
		list.removeAll(ids);
		this.changed();
		return {
			back: () => {
				if (this.list !== list) return;
				list.putBack(...kept);
				this.changed();
			},
			forget: () => kept.forEach(list.forget),
		};
	}

	private inSight(block: string) {
		const box = this.editor.root
			?.querySelector(`.fo-blk[data-block-id="${CSS.escape(block)}"]`)
			?.getBoundingClientRect();
		return Boolean(box && box.top >= 80 && box.top < window.innerHeight * 0.75);
	}

	/** Without a word about it: for the host. The card's button says so. */
	remove(id: string) {
		this.keepWords();
		if (this.open?.id === id) this.leave();
		this.list.remove(id);
		this.changed();
	}

	/** Never quietly: for a while it can be taken back. */
	removeOpen() {
		const { open, list } = this;
		const mark = open && list.get(open.id);
		if (!mark) return;
		this.keepWords();
		const kept = list.keep(list.get(mark.id) ?? mark);
		const held = this.isHeld(open);
		this.remove(mark.id);
		if (held && open.back) putBack(open.back, true);
		const { t } = this.editor;
		this.bottom.notice({
			text: t("agent.removed", { no: mark.no }),
			action: t("agent.undo"),
			run: () => {
				if (this.list !== list) return;
				list.putBack(kept);
				this.changed();
			},
			end: () => list.forget(kept),
		});
	}

	/* ------------------------------- places ------------------------------- */

	private startAt(places: Place[]) {
		const { open, list } = this;
		if (!open) return;
		if (open.start) list.forget(open.start);
		const parts = partsOf(list.blocks, places);
		open.start = parts.length
			? list.keep({ id: "", no: 0, parts, by: "me", at: 0 })
			: undefined;
	}

	/** The words the open one began with, where they are by now. */
	startOf(): Place[] {
		const start = this.open?.start?.mark;
		return start ? foundPlaces(start) : [];
	}

	/** Puts a mark somewhere else; what was written stays. */
	place(id: string, places: readonly Place[]) {
		const parts = partsOf(this.list.blocks, places);
		if (!parts.length) return;
		this.list.setParts(id, parts);
		this.changed();
	}

	/** The words that are selected in the text belong to the open one, too. */
	addOffer() {
		const { open, list, editor } = this;
		const mark = open && list.get(open.id);
		if (!mark || !open.offer.length) return;
		const more = partsOf(list.blocks, open.offer);
		open.offer = [];
		const order = new Map(list.blocks.map(({ id }, i) => [id, i]));
		const at = ({ block }: { block: string }) => order.get(block) ?? 0;
		const parts = [...mark.parts, ...more].sort(
			(a, b) =>
				at(a) - at(b) ||
				(a.kind === "text" && b.kind === "text" ? a.from - b.from : 0),
		);
		list.setParts(mark.id, parts);
		this.startAt(parts.filter((part) => !part.lost).map(placeOf));
		editor.setSelection(null);
		this.changed();
		open.field?.focus({ preventScroll: true });
	}

	/** For one whose words are gone: where it is now. */
	chooseAgain() {
		const { open } = this;
		if (!open) return;
		if (open.offer.length) {
			const { offer } = open;
			open.offer = [];
			this.startAt(offer);
			this.place(open.id, offer);
			return;
		}
		const { id } = open;
		this.close();
		this.setPointing(true, id);
	}

	/** Something may have been selected beside the open card. */
	private readonly look = () => {
		if (!this.open || this.ended) return;
		clearTimeout(this.looking);
		// A selection grows letter by letter.
		this.looking = setTimeout(() => {
			const { open } = this;
			const mark = open && this.list.get(open.id);
			if (!mark || this.editor.isReadOnly()) return;
			const own = foundPlaces(mark);
			const offer = (this.editor.getRange()?.places ?? []).filter(
				(place) => !own.some((each) => samePlaces([each], [place])),
			);
			if (samePlaces(offer, open.offer)) return;
			open.offer = offer;
			open.draw?.();
		}, 120);
	};

	/* ------------------------------- marking ------------------------------ */

	/** Marks what is selected; null when that is nothing. */
	add(places = this.editor.getRange()?.places ?? [], note?: string) {
		if (this.editor.isReadOnly()) return null;
		const parts = partsOf(this.list.blocks, places);
		if (!parts.length) return null;
		const mark = this.list.add(parts, note);
		this.changed();
		return mark;
	}

	/** Of an assistant, which can also be the case in a document that is only read. */
	addAs(by: Mark["by"], places: Place[], note: string) {
		const parts = partsOf(this.list.blocks, places);
		if (!parts.length) return null;
		const mark = this.list.add(parts, note, by);
		this.changed();
		return mark;
	}

	/** What an assistant did to marks, as long as it can be taken back. */
	private offered?: { list: MarkList; kept: Kept[]; text: string };

	/** Somebody writes at it. */
	isWriting = (id: string) => this.open?.id === id && this.open.touched;

	/** Of an assistant: never quietly, as with `removeOpen`. */
	changeAs(id: string, to: { note?: string; places?: Place[] }) {
		const mark = this.list.get(id);
		if (!mark) return;
		const parts = to.places && partsOf(this.list.blocks, to.places);
		const { list } = this;
		const kept = list.keep(mark);
		if (parts?.length) list.setParts(id, parts);
		if (to.note !== undefined) list.setNote(id, to.note);
		list.save();
		this.changed();
		this.offerBack("agent.aiChanged", [kept]);
	}

	removeAs(ids: readonly string[]) {
		const { list } = this;
		const all = ids.flatMap((id) => list.get(id) ?? []);
		if (!all.length) return;
		const kept = all.map((mark) => list.keep(mark));
		if (this.open && ids.includes(this.open.id)) this.leave();
		list.removeAll(ids);
		this.changed();
		this.offerBack("agent.aiRemoved", kept);
	}

	/** It may do several things in a row: one press takes back all of them. */
	private offerBack(text: string, more: Kept[]) {
		const { list, offered } = this;
		const { t } = this.editor;
		const goesOn = offered?.list === list;
		const kept = goesOn ? [...offered.kept, ...more] : more;
		const now = {
			list,
			kept,
			text: goesOn && offered.text !== text ? "agent.aiTouched" : text,
		};
		// Before the notice there leaves: what it kept is of this one now.
		if (goesOn) this.offered = now;
		const numbers = new Set(kept.map(({ mark }) => mark.no));
		this.bottom.notice({
			text: t(now.text, { no: [...numbers].join(t("agent.chat.comma")) }),
			action: t("agent.undo"),
			run: () => {
				if (this.list !== list) return;
				// As they were before the first of it.
				for (const each of [...kept].reverse()) list.putBack(each);
				this.changed();
			},
			end: () => {
				// Taken over by a later one of the same marks.
				if (this.offered !== now && this.offered?.list === list) return;
				if (this.offered === now) this.offered = undefined;
				for (const each of kept) list.forget(each);
			},
		});
		this.offered = now;
	}

	/** What it asked for is done and accepted. Undone, it is there again. */
	settle(id: string): (() => void) | null {
		const mark = this.list.get(id);
		if (!mark) return null;
		const { list } = this;
		const kept = list.keep(mark);
		list.remove(id);
		this.changed();
		return () => {
			if (list !== this.list) return;
			list.putBack(kept);
			this.changed();
		};
	}

	/** "Mark" was pressed. */
	press() {
		if (!canMark(this.editor)) return;
		if (this.pointing) return this.setPointing(false);
		const start = this.editor.getRange()?.places;
		if (!start?.length) return this.setPointing(true);
		const same = this.list.marks.find((mark) =>
			samePlaces(foundPlaces(mark), start),
		);
		if (same) return this.openMark(same.id);
		const parts = partsOf(this.list.blocks, start);
		if (parts.length) this.openMark(this.list.add(parts).id, { start });
	}

	/** `again`: the next place is where this mark goes. */
	setPointing(on: boolean, again?: string) {
		if (on === Boolean(this.pointing)) return;
		if (on) {
			if (!canMark(this.editor)) return;
			this.close();
			this.pointing = startPointing(this, again);
		} else {
			this.pointing?.end();
			this.pointing = null;
		}
		this.editor.refresh();
		this.tell();
	}

	/* ------------------------------ the text ------------------------------ */

	textChanged(origin: string) {
		if (origin === "load") {
			const doc = this.docOf();
			if (doc !== this.list.doc) return this.turnTo(doc);
		}
		if (this.list.moved(this.editor.getBlocks())) this.changed();
		// At the bottom it covers what one goes on writing.
		const { open } = this;
		if (origin === "edit" && open?.where === "below" && !this.isHeld(open))
			this.close();
	}

	/** Another document in the same editor. */
	private turnTo(doc: string) {
		this.keepWords();
		this.setPointing(false);
		this.leave();
		this.bottom.clear();
		this.list.end();
		this.list = this.listOf(doc);
		this.begin();
		this.chat?.turn();
		this.tell();
	}
}

/** Where it is in the text; of one whose words are gone, where they were. */
const firstPart = (mark: Mark) =>
	mark.parts.find(({ lost }) => !lost) ?? mark.parts[0];

/** Not in the source, nor in the preview: nothing is shown there. */
const canMark = (editor: AgentEditor) =>
	!editor.isReadOnly() && ["wysiwyg", "split"].includes(editor.getMode());

function putBack({ element, range }: Caret, atEnd: boolean) {
	if (!element.isConnected) return;
	element.focus({ preventScroll: true });
	// It may have been drawn anew.
	if (!range || !element.contains(range.startContainer)) return;
	if (atEnd) range.collapse(false);
	const selection = document.getSelection();
	selection?.removeAllRanges();
	selection?.addRange(range);
}

type Context =
	| "text"
	| "selection"
	| "list"
	| "table"
	| "code"
	| "block"
	| "rest";

/**
 * Marks for Yueditor: a person points at places in the text and may say what
 * to do about them. The document stays as it is.
 */
export function createAgent(options: AgentOptions = {}) {
	const { buttons = true } = options;
	/** By their store: the editor a host holds is not the object plugins get. */
	const sessions = new WeakMap<object, Session>();
	const live = new Set<Session>();
	let lines: Lines = options.lines ?? "current";
	const listeners = new Set<(editor: AgentEditor) => void>();
	const sessionOf = (editor: AgentEditor) => sessions.get(editor.store);
	const press = (editor: AgentEditor) => sessionOf(editor)?.press();
	const step = (by: 1 | -1) => (editor: AgentEditor) =>
		sessionOf(editor)?.step(by) ?? false;
	const hasChat = options.chat !== false;
	const talk = (editor: AgentEditor) => sessionOf(editor)?.chat?.toggle();
	const isPicking = (editor: AgentEditor) =>
		Boolean(sessionOf(editor)?.pointing);
	const predict = (editor: AgentEditor) =>
		void sessionOf(editor)?.chat?.predict();
	const predicts = {
		title: "agent.predict.title",
		icon: icons.predict,
		disabled: (editor: AgentEditor) => !canMark(editor),
		onClick: predict,
	};
	const button = {
		title: "agent.mark",
		icon: icons.mark,
		active: isPicking,
		disabled: (editor: AgentEditor) => !canMark(editor),
		onClick: press,
	};
	/** Within reach of the thumb: another place where other buttons come first. */
	const keyboard = (
		key: string,
		place: { before: string } | { after: string },
		...contexts: Context[]
	) => ({ ...button, key, in: { keyboard: { ...place, contexts } } });

	return {
		name: NAME,
		messages,
		data: [
			{
				id: "agent/marks",
				title: "agent.data.marks",
				records: [{ name: "agent/marks" }],
			},
			{
				id: "agent/talks",
				title: "agent.data.talks",
				records: [{ name: "agent/talks" }],
			},
			{
				id: "agent/memory",
				title: "agent.data.memory",
				records: [
					{
						name: "agent/settings",
						keys: [
							"guide/",
							"memory/",
							"summary/",
							"suggestion/",
							"tidied/",
							"learned/",
						],
					},
				],
			},
			{
				id: "agent/skills",
				title: "agent.data.skills",
				records: [{ name: "agent/settings", keys: ["skill/"] }],
			},
			{
				id: "agent/options",
				title: "agent.data.options",
				records: [{ name: "agent/settings", keys: ["options/", "server/"] }],
			},
			{
				id: "agent/spent",
				title: "agent.data.spent",
				optional: true,
				records: [{ name: "agent/settings", keys: ["spent/"] }],
			},
			{
				id: "agent/tools",
				title: "agent.data.tools",
				optional: true,
				records: [{ name: "agent/settings", keys: ["tried/", "feedback/"] }],
			},
			{
				id: "agent/keys",
				title: "agent.data.keys",
				secret: true,
				records: [{ name: "agent/connections" }, { name: "agent/secrets" }],
			},
		],
		/** For other plugins, which do not know this one. */
		provides: hasChat
			? {
					assistant(editor: AgentEditor) {
						const chat = sessionOf(editor)?.chat;
						return chat
							? {
									ask: (what: { text: string; prompt?: string }) =>
										void chat.ask(what),
								}
							: undefined;
					},
				}
			: undefined,
		buttons: buttons
			? [
					{
						...button,
						key: "agentMark",
						in: { toolbar: { after: "link" }, inline: true },
					},
					// In sight on every phone, without sliding the toolbar.
					keyboard(
						"agentMarkText",
						{ before: "undo" },
						...(["text", "list", "table", "code"] as const),
					),
					keyboard("agentMarkSelection", { after: "highlight" }, "selection"),
					keyboard("agentMarkBlocks", { after: "moveDown" }, "block"),
					keyboard("agentMarkRest", { before: "todo" }, "rest"),
					{
						key: "agentMarkBlock",
						title: "agent.markBlock",
						icon: icons.mark,
						onClick: press,
						in: { menu: true },
					},
					...(hasChat
						? [
								{
									...predicts,
									key: "agentPredict",
									in: { toolbar: { after: "link" } },
								},
								{
									...predicts,
									key: "agentPredictText",
									in: {
										keyboard: {
											// Within reach without sliding, and undo stays where it was.
											after: "undo",
											contexts: ["text", "list"] as Context[],
										},
									},
								},
								{
									key: BUTTON,
									title: "agent.chat.title",
									icon: icons.chat,
									active: (editor: AgentEditor) => editor.getSide() === NAME,
									onClick: talk,
									in: { corner: true },
								},
							]
						: []),
				]
			: [],
		keys: {
			"Mod-Shift-m": {
				label: "agent.mark",
				run: (editor: AgentEditor) => press(editor),
			},
			"Mod-Alt-m": {
				label: "agent.marks.open",
				run: (editor: AgentEditor) => sessionOf(editor)?.toggleList(),
			},
			"Mod-Alt-ArrowDown": { label: "agent.keys.next", run: step(1) },
			"Mod-Alt-ArrowUp": { label: "agent.keys.previous", run: step(-1) },
			...(hasChat && {
				"Mod-j": { label: "agent.chat.title", run: talk },
				"Mod-Shift-Enter": { label: "agent.predict.title", run: predict },
				"Mod-.": {
					label: "agent.keys.stop",
					run: (editor: AgentEditor) =>
						sessionOf(editor)?.chat?.stop() ?? false,
				},
			}),
		},
		settings: hasChat
			? [
					{
						label: "agent.settings.predict.title",
						value: (editor: AgentEditor) =>
							editor.t(
								`agent.settings.${isPredicting(editor.storage?.device) ? "on" : "off"}`,
							),
						open: (editor: AgentEditor) =>
							void sessionOf(editor)?.chat?.show("predict"),
					},
				]
			: undefined,
		// What a card and the conversation take themselves.
		keyHelp: {
			title: "agent.keys.title",
			items: [
				...(hasChat ? [{ keys: "Mod-Enter", label: "agent.keys.now" }] : []),
				{
					keys: "Enter",
					label: hasChat ? "agent.keys.enter" : "agent.keys.keep",
				},
				{ keys: "Shift-Enter", label: "agent.keys.line" },
				...(hasChat
					? [
							{ keys: "/", label: "agent.keys.commands" },
							{ keys: "@", label: "agent.keys.places" },
						]
					: []),
				{ keys: "Escape", label: "agent.keys.close" },
			],
		},
		onChange(change: { origin: string }, editor: AgentEditor) {
			sessionOf(editor)?.textChanged(change.origin);
		},
		setup(editor: AgentEditor) {
			const session = new Session(
				editor,
				options,
				() => {
					for (const listener of [...listeners]) listener(editor);
				},
				() => lines,
			);
			live.add(session);
			sessions.set(editor.store, session);
			session.begin();
			return () => {
				session.end();
				live.delete(session);
				sessions.delete(editor.store);
			};
		},

		/** An editor's marks, by their numbers. */
		getMarks: (editor: AgentEditor): readonly Mark[] =>
			sessionOf(editor)?.list.marks ?? [],
		/**
		 * Marks places, or what is selected, without opening the card. Null when
		 * there is nothing to mark, or the editor is read-only.
		 */
		addMark: (
			editor: AgentEditor,
			places?: Place[],
			note?: string,
		): Mark | null => sessionOf(editor)?.add(places, note) ?? null,
		/** At once, without a message to take it back. */
		removeMark: (editor: AgentEditor, id: string) =>
			sessionOf(editor)?.remove(id),
		/** The same as pressing the button "Mark": for a button of your own. */
		mark: press,
		/** Opens the panel with all marks, or closes it: for a button of your own. */
		toggleMarks: (editor: AgentEditor) => sessionOf(editor)?.toggleList(),
		/** Opens the conversation, or closes it: for a button of your own. */
		toggleChat: talk,
		/**
		 * Says something in the conversation, which opens: for a button of your own.
		 * `text` is what one sees there, `prompt` what the model is told instead.
		 * Without a model one is asked for that first, and then it goes on.
		 */
		ask: (editor: AgentEditor, what: { text: string; prompt?: string }) =>
			void sessionOf(editor)?.chat?.ask(what),
		isChatOpen: (editor: AgentEditor) => editor.getSide() === NAME,
		/** Point at one place after the other, instead of writing. */
		setPicking: (editor: AgentEditor, on: boolean) =>
			sessionOf(editor)?.setPointing(on),
		isPicking,
		getLines: () => lines,
		/** Lines to all cards, or only to the open one; in every editor. */
		setLines(next: Lines) {
			lines = next;
			for (const session of live) session.redraw();
		},
		/** Told when an editor's marks changed, or whether one points at things. */
		subscribe(listener: (editor: AgentEditor) => void) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
	};
}
