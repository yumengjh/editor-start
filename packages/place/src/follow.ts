import type { Editor, Entry, Place } from "./editor";
import { showHint } from "./hint";
import {
	describe,
	deviceId,
	find,
	type Keep,
	type Kept,
	readKept,
	readOwn,
	recordsOf,
	sayWhere,
	writeOwn,
} from "./kept";

/** After the last scroll: this device remembers it… */
const KEEPS_MS = 1000;
/** …and the others are told. Each time is an upload, where there is a sync. */
const TELLS_MS = 10_000;
/** The host goes where it was told to, such as to a hit of a search, before that. */
const OPEN_MS = 300;
/** A sync may bring it a little after the document was opened; later it would only disturb. */
const LISTENS_MS = 20_000;
/** Shorter than this, in screens, there is nothing to look for. */
const SHORT = 1.5;
/** Nearer than so many blocks it is in view already, or nearly. */
const NEAR = 3;

/** In px: less than this is only what comes of rounding. */
const STILL = 3;

export interface Follower {
	/** The document was put in only now. */
	loaded(): void;
	/** Somebody wrote: something else can be at the top now, without a scroll. */
	wrote(): void;
	stop(): void;
}

/** Opens the document where it was left, and remembers where one gets to. */
export function follow(
	editor: Editor,
	doc: string,
	keep: () => Keep,
): Follower {
	const { root, storage } = editor;
	const records = recordsOf(storage, doc);
	const me = deviceId(storage);
	const own = keep() === "off" ? null : readOwn(storage, doc);
	/** Where it was opened, or what was remembered last. */
	let last: Place | null = null;
	let told: Place | null = own;
	let moved = false;
	let wanted: Kept | null = own;
	let keeping = 0;
	let telling = 0;
	let unhint = () => {};
	let unlisten = () => {};

	const same = (a: Place | null, b: Place | null) => {
		if (!a || !b || a.block !== b.block) return a === b;
		const height =
			root?.querySelector<HTMLElement>(
				`[data-block-id="${CSS.escape(a.block)}"]`,
			)?.offsetHeight || 300;
		return Math.abs(a.part - b.part) * height < STILL;
	};

	const open = () => {
		const place = wanted && find(editor.getBlocks(), wanted);
		if (!place || !editor.goToPlace(place)) return;
		wanted = null;
		last = place;
	};
	open();
	let opened: Place | null = null;
	// The view is there then, and the host was not told yet that the editor is.
	queueMicrotask(() => {
		opened = editor.getPlace();
	});

	/** Out of sight it has no size, and every place would be the beginning. */
	const canRead = () => !!root?.isConnected && root.clientHeight > 0;

	const isShort = () => {
		const scrollers = root?.querySelectorAll<HTMLElement>("[data-scroller]");
		return [...(scrollers ?? [])].every(
			({ scrollHeight, clientHeight }) => scrollHeight < clientHeight * SHORT,
		);
	};
	/**
	 * Where one is, looked at with every frame that scrolls. Not only as the
	 * editor is left: some of the page is gone by then, and it is another line.
	 */
	let now: Place | null | undefined;
	let frame = 0;
	const look = () => {
		cancelAnimationFrame(frame);
		frame = 0;
		if (canRead()) now = isShort() ? null : editor.getPlace();
	};
	const remember = () => {
		clearTimeout(keeping);
		keeping = 0;
		if (!moved || keep() === "off") return;
		if (now === undefined) look();
		if (now === undefined) return;
		moved = false;
		const place = now;
		// Going there is not reading: that would be later than what others read.
		if (same(place, last) || (last === null && same(place, opened))) return;
		last = place;
		wanted = null;
		writeOwn(storage, doc, place && describe(editor.getBlocks(), place));
		clearTimeout(telling);
		telling = window.setTimeout(tell, TELLS_MS - KEEPS_MS);
	};
	const tell = () => {
		clearTimeout(telling);
		if (!telling) return;
		telling = 0;
		if (keep() !== "all" || same(last, told)) return;
		told = last;
		const kept = last && describe(editor.getBlocks(), last);
		// It is no loss when there is no room.
		(kept ? records.put({ key: me, value: kept }) : records.remove(me)).catch(
			() => {},
		);
	};
	const flush = () => {
		remember();
		tell();
	};
	const onScroll = () => {
		moved = true;
		frame ||= requestAnimationFrame(look);
		clearTimeout(keeping);
		keeping = window.setTimeout(() => {
			look();
			remember();
		}, KEEPS_MS);
	};
	// The lines break elsewhere then: what is on the screen counts.
	let width = root?.clientWidth;
	const sized = new ResizeObserver(() => {
		if (width !== root?.clientWidth) onScroll();
		width = root?.clientWidth;
	});
	if (root) sized.observe(root);
	const onHide = () => {
		if (document.hidden) flush();
	};
	// Captured: what scrolls is another element after a change of the view.
	root?.addEventListener("scroll", onScroll, { capture: true, passive: true });
	document.addEventListener("visibilitychange", onHide);
	window.addEventListener("pagehide", flush);

	/* ------------------------------ the others ------------------------------ */

	let offered = own?.at ?? 0;
	const offer = (entries: Entry[]) => {
		if (keep() !== "all") return;
		const [latest] = entries
			.filter(({ key, at, value }) => key !== me && at > offered && value)
			.sort((a, b) => b.at - a.at);
		const kept = latest && readKept(latest.value);
		const blocks = editor.getBlocks();
		const place = kept && find(blocks, kept);
		if (!place) return;
		offered = latest.at;
		const indexOf = (of: Place | null) =>
			of ? blocks.findIndex(({ id }) => id === of.block) : 0;
		if (Math.abs(indexOf(place) - indexOf(editor.getPlace())) < NEAR) return;
		unhint();
		unhint = showHint(editor, sayWhere(editor, place), () =>
			editor.goToPlace(place),
		);
	};
	const opening = window.setTimeout(async () => {
		const now = editor.getPlace();
		// The host has gone elsewhere: that is what the document was opened for.
		if (!same(now, opened) && !same(now, last)) return;
		let stopped = false;
		const off = records.subscribe(offer);
		const timer = setTimeout(() => unlisten(), LISTENS_MS);
		unlisten = () => {
			stopped = true;
			clearTimeout(timer);
			off();
		};
		const entries = await records.all().catch(() => []);
		if (!stopped) offer(entries);
	}, OPEN_MS);

	return {
		loaded() {
			if (wanted && !moved) open();
		},
		wrote: onScroll,
		stop() {
			flush();
			cancelAnimationFrame(frame);
			clearTimeout(opening);
			sized.disconnect();
			unlisten();
			unhint();
			root?.removeEventListener("scroll", onScroll, { capture: true });
			document.removeEventListener("visibilitychange", onHide);
			window.removeEventListener("pagehide", flush);
		},
	};
}
