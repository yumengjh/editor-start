import { useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import type { EditorStore } from "../../store/store";
import { useRuntime } from "../context";
import { keepCaret } from "../domView";
import { bringAside } from "../versions/aside";
import { VersionIcons } from "../versions/icons";
import {
	Follower,
	type FollowPlace,
	type FollowSight,
	startOf,
} from "./follow";
import {
	moves,
	type ReviewGuide,
	type ReviewSession,
	type ReviewStop,
	type ReviewView,
} from "./session";
import {
	areaOf,
	arrives,
	boxAt,
	EDITABLE,
	inSight,
	portOf,
	SLOT,
	type Spot,
	scrolls,
	seenOf,
	spotsIn,
	whenScrolled,
	whenStill,
} from "./sight";

/*
 * Following the changes as they come, on the page: what can be seen, scrolling,
 * and what the user does. The order and the time are in `follow.ts`.
 */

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

/** Pixels beyond which one need not look closely. */
const AWAY = 3000;

const eased = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);

const listOf = (root: HTMLElement | null) =>
	root?.querySelector<HTMLElement>(".fo-blocks") ?? null;

/** All of it is in view, or it is long, and begins where one reads. */
const readable = (
	box: { top: number; bottom: number },
	top: number,
	bottom: number,
) =>
	box.top >= top - 8 &&
	(box.bottom <= bottom || box.top <= top + (bottom - top) * 0.4);

/** One for as long as changes are shown, whichever session shows them. */
export class Following implements ReviewGuide {
	private readonly follower: Follower;
	private stops = new Map<string, ReviewStop>();
	private readonly listeners = new Set<() => void>();
	private readonly offs: Array<() => void> = [];
	/** Of changes longer than the screen: what of them was in view, by their words. */
	private readonly read = new Map<string, Set<string>>();
	/** Where in one it was gone to last. */
	private aim: { key: string; words: string } | null = null;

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
			rest: (key) => this.rest(key),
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
		const root = this.root();
		const list = listOf(root);
		return Boolean(
			!document.hidden &&
				(mode === "wysiwyg" || mode === "split") &&
				view?.open &&
				view.look === "diff" &&
				list?.offsetWidth &&
				// On a phone what is open at the bottom may cover all of the text, with
				// the keyboard below it: it waits until there is something to see.
				root &&
				areaOf(root, list).clear,
		);
	}

	/** Not where it leaves. */
	private rowOf(list: HTMLElement, key: string) {
		return [...list.querySelectorAll<HTMLElement>(".fo-review-row")].find(
			({ dataset }) =>
				dataset.reviewKey === key && dataset.reviewPlace !== "leaves",
		);
	}

	/** The places in a row that is too long to be seen at once; none in another. */
	private spotsOf(row: HTMLElement, room: number): Spot[] {
		return row.offsetHeight > room ? spotsIn(row) : [];
	}

	private isRead(key: string, { words }: Spot) {
		return Boolean(this.read.get(key)?.has(words));
	}

	/** What was in view of it by now is read; tells whether there is more of it. */
	private rest(key: string) {
		const root = this.root();
		const list = listOf(root);
		const row = list && this.rowOf(list, key);
		if (!root || !row) return false;
		const { top, bottom } = areaOf(root, list);
		const spots = this.spotsOf(row, bottom - top);
		if (!spots.length) return false;
		const read = this.read.get(key) ?? new Set();
		this.read.set(key, read);
		// Nearer than this one does not get.
		if (this.aim?.key === key) read.add(this.aim.words);
		for (const spot of spots)
			if (readable(spot, top, bottom)) read.add(spot.words);
		return spots.some((spot) => !read.has(spot.words));
	}

	/** Where a change is, or is about to be; null: nowhere now. In a long one, where one is to look next. */
	private boxOf(
		list: HTMLElement,
		key: string,
		room: number,
	): { top: number; bottom: number; spot?: Spot } | null {
		const stop = this.stops.get(key);
		const [end] = stop?.ends ?? [];
		if (!stop || !end) return null;
		const [id, how] = end;
		const row = this.rowOf(list, key);
		if (row) {
			const spots = this.spotsOf(row, room);
			const spot = spots.find((each) => !this.isRead(key, each)) ?? spots[0];
			if (spot) return { top: spot.top, bottom: spot.bottom, spot };
			return seenOf(row).getBoundingClientRect();
		}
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
		const high = box.bottom - box.top;
		const { before, after } = stop.item.change;
		if (high <= room || !before || !after) return box;
		// It is still as it was: about there it is going to change.
		const at = box.top + high * startOf(before, after);
		return { top: at, bottom: Math.min(at + LEAD, box.bottom) };
	}

	/**
	 * Which way a change is that is screens away, without looking for it in the
	 * page: of a long text there may be thousands. By heights that are only
	 * reckoned, therefore with much room.
	 */
	private farIn(list: HTMLElement, top: number, bottom: number) {
		if (!list.classList.contains("fo-blocks-virtual")) return () => null;
		const from = list.getBoundingClientRect().top;
		const room = AWAY + 2 * (bottom - top);
		const tree = this.store.blockTree;
		return (key: string): "above" | "below" | null => {
			let way: "above" | "below" | null = null;
			for (const [id] of this.stops.get(key)?.ends ?? []) {
				const index = this.store.indexOf(id);
				if (index < 0) return null;
				const at = from + tree.offsetOf(index);
				const now =
					at > bottom + room
						? "below"
						: at + tree.heightOf(index) < top - room
							? "above"
							: null;
				if (!now || (way && way !== now)) return null;
				way = now;
			}
			return way;
		};
	}

	private sight(): FollowSight {
		const root = this.root();
		const list = listOf(root);
		if (!root || !list)
			return { reads: () => false, sees: () => false, ahead: () => true };
		const { top, bottom } = areaOf(root, list);
		const noticed = inSight(root);
		const far = this.farIn(list, top, bottom);
		return {
			reads: (key) => {
				if (far(key)) return false;
				const box = this.boxOf(list, key, bottom - top);
				return Boolean(box && readable(box, top, bottom));
			},
			sees: (key) => {
				if (far(key)) return false;
				const row = this.rowOf(list, key);
				const spots = row ? this.spotsOf(row, bottom - top) : [];
				if (spots.length)
					return spots.some((spot) => readable(spot, top, bottom));
				return Boolean(
					this.stops.get(key)?.ends.some(([id, how]) => noticed(id, how)),
				);
			},
			ahead: (key) => {
				const way = far(key);
				if (way) return way === "below";
				const box = this.boxOf(list, key, bottom - top);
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
			const { top, bottom } = areaOf(root, list);
			const room = bottom - top;
			const box = this.boxOf(list, key, room);
			if (!box) return null;
			this.aim = box.spot ? { key, words: box.spot.words } : null;
			if (box.spot) bringAside(box.spot.element);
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
