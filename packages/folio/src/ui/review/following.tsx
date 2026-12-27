import { useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { NO_ROOM, scrollRoom } from "../../dom/scrollRoom";
import type { EditorStore } from "../../store/store";
import { useRuntime } from "../context";
import { keepCaret } from "../domView";
import { VersionIcons } from "../versions/icons";
import { Follower, type FollowPlace, type FollowSight } from "./follow";
import {
	moves,
	type ReviewGuide,
	type ReviewSession,
	type ReviewStop,
	type ReviewView,
} from "./session";
import {
	arrives,
	boxAt,
	EDITABLE,
	inSight,
	SLOT,
	seenOf,
	whenScrolled,
	whenStill,
} from "./sight";

/*
 * Following the changes as they come, on the page: what can be seen, scrolling,
 * and what the user does. The order and the time are in `follow.ts`.
 */

/** What lies over the text at its bottom, if it is there. */
const BARS =
	":scope > :is(.fo-format-toolbar, .fo-statusbar, .fo-review-controls), .fo-dock";
/** However much is covered, this is left. */
const LEAST = 80;
/** A place begins this far down in what one can see: there one reads, and sees what comes below. */
const READ_AT = 0.22;
/** What is too long for that begins right below the top. */
const EDGE = 12;
/** Above something new one sees the end of what it comes after. */
const LEAD = 28;

/** Scrolling takes that long, and longer the further it goes. */
const SCROLL_MS = 260;
const SCROLL_MOST_MS = 680;
const SCROLL_LEAST_MS = 220;
/** Further than so many screens nobody can follow it: the first part is skipped. */
const FAR = 3;
const SKIP_TO = 1.2;

/** What the user scrolls with, and what else they write with. */
const SCROLL_KEYS = new Set([
	"ArrowUp",
	"ArrowDown",
	"PageUp",
	"PageDown",
	"Home",
	"End",
	" ",
]);
const TEXT_KEYS = new Set([
	"ArrowLeft",
	"ArrowRight",
	"Enter",
	"Backspace",
	"Delete",
	"Tab",
	// Of a keyboard on the screen: which one it is comes later.
	"Process",
	"Unidentified",
]);
/** With Ctrl or Cmd these change the text, too. */
const EDIT_KEYS = "vxyz";

const eased = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);

const scrolls = (element: Element) =>
	element.scrollHeight > element.clientHeight + 1 &&
	/auto|scroll/.test(getComputedStyle(element).overflowY);

const pageOf = () => document.scrollingElement ?? document.documentElement;

/** What scrolls the text: the editor, something around it, or the page. */
function portOf(list: HTMLElement): Element {
	const page = pageOf();
	let element = list.closest<HTMLElement>("[data-scroller]");
	for (; element && element !== page; element = element.parentElement)
		if (element !== document.body && scrolls(element)) return element;
	return page;
}

/** What one can see of the text, clear of all that lies over it. */
function areaOf(root: HTMLElement, list: HTMLElement) {
	const port = portOf(list);
	const box =
		port === pageOf()
			? { top: 0, bottom: window.innerHeight }
			: port.getBoundingClientRect();
	const own = list.closest("[data-scroller]");
	const room = own ? scrollRoom(own) : NO_ROOM;
	const top = Math.max(box.top, 0) + room.top;
	let bottom = Math.min(box.bottom, window.innerHeight);
	// Behind the keyboard; not when it is zoomed in with two fingers.
	const seen = window.visualViewport;
	if (seen && seen.scale < 1.01)
		bottom = Math.min(bottom, seen.offsetTop + seen.height);
	// At the end nothing more can come out from behind them.
	if (port.scrollHeight - port.scrollTop - port.clientHeight > 2) {
		bottom -= room.bottom;
		const all = root.getBoundingClientRect();
		const { left, right } = list.getBoundingClientRect();
		for (const bar of root.querySelectorAll(BARS)) {
			const at = bar.getBoundingClientRect();
			if (
				at.height &&
				at.top > all.top + all.height / 2 &&
				at.left < right &&
				at.right > left &&
				getComputedStyle(bar).visibility !== "hidden"
			)
				bottom = Math.min(bottom, at.top);
		}
	}
	return { top, bottom: Math.max(bottom, top + LEAST) };
}

const listOf = (root: HTMLElement | null) =>
	root?.querySelector<HTMLElement>(".fo-blocks") ?? null;

/** One for as long as changes are shown, whichever session shows them. */
export class Following implements ReviewGuide {
	private readonly follower: Follower;
	private stops = new Map<string, ReviewStop>();
	private readonly listeners = new Set<() => void>();
	private readonly offs: Array<() => void> = [];

	constructor(
		private readonly store: EditorStore,
		private readonly root: () => HTMLElement | null,
		private readonly session: () => ReviewSession | undefined,
		/** Whether one is taken to the changes of this set. */
		private readonly follows: (set: string) => boolean,
	) {
		this.follower = new Follower({
			ready: () => this.isShown(),
			writes: () => store.state.activeId !== null,
			sight: () => this.sight(),
			still: (run) => whenStill(root, run),
			go: (key, pace, done) => this.scrollTo(key, pace, done),
			turnTo: (key) => flushSync(() => this.session()?.turnTo(key)),
			arrive: (keys, wait, turn) => this.arrive(keys, wait, turn),
			after: (run, ms) => {
				const timer = setTimeout(run, ms);
				return () => clearTimeout(timer);
			},
			now: () => performance.now(),
			changed: () => {
				for (const listener of [...this.listeners]) listener();
			},
			// What is in sight then appears as it does without following.
			ended: () => this.session()?.pointSoon(),
		});
		this.listen();
	}

	getLeft = () => this.follower.left;

	subscribe = (listener: () => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};

	holds(key: string) {
		return this.follower.holds(key);
	}

	/** It is wanted anew, for what comes after that. */
	begin(known: readonly ReviewStop[]) {
		this.follower.begin(known.map(placeOf));
	}

	hold(held: boolean) {
		this.follower.hold(held);
	}

	update(stops: readonly ReviewStop[]) {
		const mine = stops.filter(({ item }) => this.follows(item.set.id));
		this.stops = new Map(mine.map((stop) => [stop.item.key, stop]));
		this.follower.update(mine.map(placeOf));
	}

	end() {
		this.follower.end();
	}

	saw() {
		this.follower.saw();
	}

	resume = () => this.follower.resume();

	stop() {
		for (const off of this.offs) off();
		this.follower.stop();
		this.listeners.clear();
	}

	/* ------------------------------ the page ------------------------------ */

	private isShown() {
		const { mode } = this.store.state;
		const view = this.session()?.view;
		return Boolean(
			!document.hidden &&
				(mode === "wysiwyg" || mode === "split") &&
				view?.open &&
				view.look === "diff" &&
				listOf(this.root())?.offsetWidth,
		);
	}

	/** Where a change is, or is about to be; null: nowhere now. */
	private boxOf(list: HTMLElement, key: string) {
		const [end] = this.stops.get(key)?.ends ?? [];
		if (!end) return null;
		const [id, how] = end;
		// Not where it leaves.
		const row = [...list.querySelectorAll<HTMLElement>(".fo-review-row")].find(
			({ dataset }) =>
				dataset.reviewKey === key && dataset.reviewPlace !== "leaves",
		);
		if (row) return seenOf(row).getBoundingClientRect();
		let box: { top: number; bottom: number } | undefined = boxAt(list, id, how);
		if (!box) {
			// A long text is drawn only around where one is.
			const tree = this.store.blockTree;
			const index = this.store.indexOf(id);
			if (index < 0 || !list.classList.contains("fo-blocks-virtual"))
				return null;
			const top = list.getBoundingClientRect().top + tree.offsetOf(index);
			box = { top, bottom: top + tree.heightOf(index) };
		}
		if (how === "after")
			return { top: box.bottom - LEAD, bottom: box.bottom + SLOT };
		if (how === "before")
			return { top: box.top - SLOT, bottom: box.top + LEAD };
		return box;
	}

	private sight(): FollowSight {
		const root = this.root();
		const list = listOf(root);
		if (!root || !list)
			return { reads: () => false, sees: () => false, ahead: () => true };
		const { top, bottom } = areaOf(root, list);
		const noticed = inSight(root);
		return {
			reads: (key) => {
				const box = this.boxOf(list, key);
				return Boolean(
					box &&
						box.top >= top - 8 &&
						(box.bottom <= bottom ||
							// It is long, and begins where one reads.
							box.top <= top + (bottom - top) * 0.4),
				);
			},
			sees: (key) =>
				Boolean(
					this.stops.get(key)?.ends.some(([id, how]) => noticed(id, how)),
				),
			ahead: (key) => {
				const box = this.boxOf(list, key);
				return !box || box.top >= top - 8;
			},
		};
	}

	private arrive(keys: readonly string[], wait: number, turn: number) {
		const there = this.session()?.come(keys, wait, turn) ?? [];
		if (!there.length || !moves()) return;
		// It says something else than when it appeared.
		for (const row of listOf(this.root())?.querySelectorAll<HTMLElement>(
			".fo-review-row",
		) ?? [])
			if (there.includes(row.dataset.reviewKey ?? "")) arrives(row);
	}

	/**
	 * Not the browser's own smooth scrolling: that ends as soon as anything
	 * corrects the position, as a long text does while it is drawn, and as a
	 * change does that appears above. Here each frame goes by where the place
	 * is by then.
	 */
	private scrollTo(key: string, pace: number, done: () => void) {
		const [end] = this.stops.get(key)?.ends ?? [];
		// It may be folded away.
		if (end) this.store.reveal(end[0]);
		/** How far it is, and how much one sees at once. */
		const way = () => {
			const root = this.root();
			const list = listOf(root);
			if (!root || !list) return null;
			const box = this.boxOf(list, key);
			if (!box) return null;
			const { top, bottom } = areaOf(root, list);
			const room = bottom - top;
			const at = Math.min(room * READ_AT, (room - (box.bottom - box.top)) / 2);
			return {
				port: portOf(list),
				far: box.top - top - Math.max(EDGE, at),
				room,
			};
		};
		const by = (port: Element, far: number) => {
			if (Math.abs(far) >= 0.5)
				port.scrollTo({ top: port.scrollTop + far, behavior: "instant" });
		};
		const smooth = moves();
		let frame = 0;
		let from: number | undefined;
		let ms = 0;
		let went = 0;
		/** What it comes to once it is all drawn. */
		let more = 2;
		const step = (now: number) => {
			const { port, far, room } = way() ?? {};
			if (from === undefined) {
				from = now;
				const all = Math.abs(far ?? 0);
				ms = smooth
					? Math.max(
							SCROLL_LEAST_MS,
							Math.min(SCROLL_MOST_MS, SCROLL_MS + all * 0.35) * pace,
						)
					: 0;
				if (smooth && port && far && room && all > room * FAR) {
					by(port, far - Math.sign(far) * room * SKIP_TO);
					frame = requestAnimationFrame(step);
					return;
				}
			}
			const part = ms ? eased(Math.min(1, (now - from) / ms)) : 1;
			if (port && far !== undefined)
				by(port, part < 1 ? (far * (part - went)) / (1 - went) : far);
			went = part;
			if (part === 1 && more-- <= 0) done();
			else frame = requestAnimationFrame(step);
		};
		frame = requestAnimationFrame(step);
		return () => cancelAnimationFrame(frame);
	}

	/* ------------------------------ the user ------------------------------ */

	private listen() {
		const { root, follower, store } = this;
		const own = (target: EventTarget | null): target is Element =>
			target instanceof Element &&
			Boolean(listOf(root())?.closest("[data-scroller]")?.contains(target));
		/** What is scrolled there is the text: not a conversation beside it. */
		const scrollsText = (target: EventTarget | null) => {
			if (own(target)) return true;
			const list = listOf(root());
			if (!list || !(target instanceof Element)) return false;
			const port = portOf(list);
			if (!port.contains(target)) return false;
			let element: Element | null = target;
			for (; element && element !== port; element = element.parentElement)
				if (scrolls(element)) return false;
			return true;
		};
		const end = () => follower.end();
		const on = <K extends keyof WindowEventMap>(
			type: K,
			run: (event: WindowEventMap[K]) => void,
		) => {
			// Before anything there can keep it to itself.
			const options = { capture: true, passive: true };
			window.addEventListener(type, run, options);
			this.offs.push(() => window.removeEventListener(type, run, options));
		};
		on("wheel", ({ target, ctrlKey, deltaY }) => {
			if (!ctrlKey && deltaY && scrollsText(target)) end();
		});
		on("touchmove", ({ target }) => {
			if (scrollsText(target)) end();
		});
		on("pointerdown", ({ target }) => {
			// What a button there does says itself whether it ends this. Said now, the
			// row it is in would change, and the button move away below the finger.
			if (own(target) && !target.closest(".fo-review-controls")) end();
		});
		on("focusin", ({ target }) => {
			if (own(target) && target.matches(EDITABLE)) end();
		});
		on("keydown", (event) => {
			const { target, key, ctrlKey, metaKey } = event;
			const moving = SCROLL_KEYS.has(key);
			if (!own(target)) {
				// Without the focus anywhere the page is scrolled.
				if (moving && (target === document.body || target === root())) end();
				return;
			}
			const mod = ctrlKey || metaKey;
			if (
				moving ||
				TEXT_KEYS.has(key) ||
				event.isComposing ||
				(key.length === 1 && (!mod || EDIT_KEYS.includes(key.toLowerCase())))
			)
				end();
		});
		// Whatever it was scrolled by, one may be at a place now.
		this.offs.push(whenScrolled(root(), () => follower.moved()));
		const back = () => {
			if (!document.hidden) follower.back();
		};
		document.addEventListener("visibilitychange", back);
		this.offs.push(() =>
			document.removeEventListener("visibilitychange", back),
		);
		this.offs.push(
			store.subscribe((changed) => {
				if (changed.has("mode")) follower.back();
			}),
		);
		// The host may put away the page the editor is on.
		const element = root();
		if (!element) return;
		let shown = element.offsetWidth > 0;
		const observer = new ResizeObserver(() => {
			const was = shown;
			shown = element.offsetWidth > 0;
			if (shown && !was) follower.back();
		});
		observer.observe(element);
		this.offs.push(() => observer.disconnect());
	}
}

const placeOf = ({ item, place }: ReviewStop): FollowPlace => ({
	key: item.key,
	place,
	change: item.change,
});

/** After the user went elsewhere: how many places are left to see, and a way to go on. */
export function FollowOn({
	view,
	guide,
}: {
	view: ReviewView;
	guide: Following;
}) {
	const { t } = useRuntime();
	const left = useSyncExternalStore(
		guide.subscribe,
		guide.getLeft,
		guide.getLeft,
	);
	if (!left || !view.open || view.look !== "diff") return null;
	const unseen = t("review.unseen", { count: left });
	return (
		<button
			type="button"
			className="fo-review-follow"
			title={unseen}
			aria-label={`${t("review.follow")} (${unseen})`}
			// The caret stays where it is.
			onMouseDown={keepCaret}
			onKeyDown={(e) => {
				if (e.key === "Enter" || e.key === " ") e.stopPropagation();
			}}
			onClick={guide.resume}
		>
			<VersionIcons.ChevronDown size={16} />
			{t("review.follow")}
			<b>{left}</b>
		</button>
	);
}
