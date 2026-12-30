import { NO_ROOM, scrollRoom } from "../../dom/scrollRoom";
import { bringAside } from "../versions/aside";

/*
 * What is on the page, and what of it one can see.
 */

/** One writes in it. */
export const EDITABLE =
	"input, textarea, select, [contenteditable]:not([contenteditable=false])";

/** The nearest box the row can be scrolled in. */
export function scrolledIn(element: HTMLElement) {
	const own = element.closest<HTMLElement>("[data-scroller]");
	if (own) return own.getBoundingClientRect();
	return { top: 0, bottom: window.innerHeight };
}

/**
 * What one sees of a block or a change: what lies over the text is somewhere
 * else than its row, which has no height.
 */
export function seenOf(row: HTMLElement): HTMLElement {
	if (row.dataset.floats === undefined) return row;
	// The last one is as it would be; the one before it, as it was.
	const boxes = row.querySelectorAll<HTMLElement>("[data-float-box]");
	return boxes[boxes.length - 1] ?? row;
}

/** So far the frame is from the sticker; its round corners are nearer. */
const FRAME = 6;
const CORNER = 3;
/** Where a line to what one sees of it ends: at a corner, where a sticker is turned. */
export function lineEnd(row: HTMLElement, line: number) {
	const seen = seenOf(row);
	const box = seen.getBoundingClientRect();
	if (seen === row) return { x: box.right, y: box.top + line };
	const turn = -Number.parseFloat(
		seen.style.getPropertyValue("--fo-upright") || "0",
	);
	const out = turn ? CORNER : FRAME;
	const width = seen.offsetWidth / 2 + out;
	const height = seen.offsetHeight / 2 + out;
	const middle = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
	if (!turn) return { x: middle.x + width, y: box.top + line };
	const [sin, cos] = [Math.sin, Math.cos].map((of) =>
		of((turn * Math.PI) / 180),
	);
	const corners = [-1, 1].flatMap((h) =>
		[-1, 1].map((v) => ({
			x: middle.x + h * width * cos - v * height * sin,
			y: middle.y + h * width * sin + v * height * cos,
		})),
	);
	return corners.reduce((a, b) => (b.x > a.x ? b : a));
}

/** What lies over the text at its bottom, if it is there. */
const BARS =
	":scope > :is(.fo-format-toolbar, .fo-statusbar, .fo-review-controls, .fo-rest), .fo-dock";
/** However much is covered, this is left. */
const LEAST = 80;
/** A panel over that much of the width of the text is in the way, where there is that much room else. */
const COVERS = 0.25;
const ENOUGH = 180;
export const scrolls = (element: Element) =>
	element.scrollHeight > element.clientHeight + 1 &&
	/auto|scroll/.test(getComputedStyle(element).overflowY);

const pageOf = () => document.scrollingElement ?? document.documentElement;

/** What scrolls the text: the editor, something around it, or the page. */
export function portOf(list: HTMLElement): Element {
	const page = pageOf();
	let element = list.closest<HTMLElement>("[data-scroller]");
	for (; element && element !== page; element = element.parentElement)
		if (element !== document.body && scrolls(element)) return element;
	return page;
}

/** What one can see of the text, clear of all that lies over it. */
export function areaOf(root: HTMLElement, list: HTMLElement) {
	const port = portOf(list);
	const box =
		port === pageOf()
			? { top: 0, bottom: window.innerHeight }
			: port.getBoundingClientRect();
	const own = list.closest("[data-scroller]");
	const room = own ? scrollRoom(own) : NO_ROOM;
	const seen = window.visualViewport;
	const zoomed = Boolean(seen && seen.scale >= 1.01);
	const from = seen && !zoomed ? seen.offsetTop : 0;
	let top = Math.max(box.top, from) + room.top;
	let bottom = Math.min(box.bottom, window.innerHeight);
	// Behind the keyboard; not when it is zoomed in with two fingers.
	if (seen && !zoomed) bottom = Math.min(bottom, from + seen.height);
	// Unlike the bars it covers the end of the text as well.
	const sheet = root.querySelector(
		'.fo-side[data-look="sheet"][data-shown]:not([data-away])',
	);
	if (sheet) bottom = Math.min(bottom, sheet.getBoundingClientRect().top);
	// At the end nothing more can come out from behind them.
	if (port.scrollHeight - port.scrollTop - port.clientHeight > 2) {
		if (!sheet) bottom -= room.bottom;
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
	// One that floats over the text: one reads above or below it.
	const over = root
		.querySelector('.fo-side[data-look="floating"][data-shown]')
		?.getBoundingClientRect();
	if (over) {
		const text = list.getBoundingClientRect();
		const covered =
			Math.min(over.right, text.right) - Math.max(over.left, text.left);
		if (covered > text.width * COVERS) {
			const above = Math.min(over.top, bottom) - top;
			const below = bottom - Math.max(over.bottom, top);
			// With little left at both ends one reads beside it.
			if (Math.max(above, below) >= ENOUGH) {
				if (above >= below) bottom = Math.min(over.top, bottom);
				else top = Math.max(over.bottom, top);
			}
		}
	}
	return {
		top,
		bottom: Math.max(bottom, top + LEAST),
		/** Of a phone the keyboard and what is open above it may take all. */
		clear: bottom - top >= LEAST,
	};
}

/** What changed in a block, line by line and cell by cell. */
const CHANGED =
	".fo-versions-line:is(.is-added, .is-removed), .fo-versions-ins, .fo-versions-del, :is(td, th):is(.is-added, .is-removed, .is-modified)";
/** Closer than that they are one place. */
const NEXT = 24;

/** Lines next to each other that changed. */
export interface Spot {
	top: number;
	bottom: number;
	/** What is there: known again after more has changed elsewhere in it. */
	words: string;
	element: HTMLElement;
}

/** Where in a change something is new, from the top. */
export function spotsIn(row: HTMLElement): Spot[] {
	const all = [...row.querySelectorAll<HTMLElement>(CHANGED)]
		.filter((element) => !element.parentElement?.closest(CHANGED))
		.map((element) => ({ element, box: element.getBoundingClientRect() }))
		.filter(({ box }) => box.height)
		.sort((a, b) => a.box.top - b.box.top);
	const spots: Spot[] = [];
	for (const { element, box } of all) {
		const last = spots[spots.length - 1];
		const words = element.textContent ?? "";
		if (last && box.top - last.bottom < NEXT) {
			last.bottom = Math.max(last.bottom, box.bottom);
			last.words += words;
		} else spots.push({ top: box.top, bottom: box.bottom, words, element });
	}
	return spots;
}

/** It is what one goes to: there it is in view, or what is new in it, where it is long. */
export function bringIn(
	root: HTMLElement,
	list: HTMLElement,
	row: HTMLElement,
) {
	const { top, bottom } = areaOf(root, list);
	const room = bottom - top;
	const seen = seenOf(row);
	let box: { top: number; bottom: number } = seen.getBoundingClientRect();
	if (box.bottom - box.top > room - 24) {
		const [first] = spotsIn(row);
		if (first) {
			box = first;
			bringAside(first.element);
		}
	}
	if (!center(list, box, top, bottom)) return;
	// The editor itself may be out of view, in a page that scrolls.
	const now = seen.getBoundingClientRect();
	if (now.bottom < 0 || now.top > window.innerHeight)
		seen.scrollIntoView({ block: "center", behavior: "instant" });
}

/** To the middle, unless it is in view with some room around it. */
function center(
	list: HTMLElement,
	box: { top: number; bottom: number },
	top: number,
	bottom: number,
): boolean {
	if (box.top >= top + 60 && box.bottom <= bottom - 12) return false;
	const at = Math.max(12, (bottom - top - (box.bottom - box.top)) / 2);
	const port = portOf(list);
	port.scrollTo({
		top: port.scrollTop + box.top - top - at,
		behavior: "instant",
	});
	return true;
}

/**
 * A change is about to appear at a block, or in the gap `before` or `after`
 * it: that comes into view now, so that nothing has to move once it is there.
 */
export function bringPlace(root: HTMLElement | null, id: string, how: string) {
	const list = root?.querySelector<HTMLElement>(".fo-blocks");
	const drawn = list && boxAt(list, id, how);
	if (!root || !drawn) return;
	const { top, bottom } = areaOf(root, list);
	const box =
		how === "after"
			? { top: drawn.bottom - LEAD, bottom: drawn.bottom + SLOT }
			: how === "before"
				? { top: drawn.top - SLOT, bottom: drawn.top + LEAD }
				: drawn;
	center(list, box, top, bottom);
}

/** Scrolling that has stopped that long is over. */
const SCROLLED_MS = 140;
/** What the empty place for something new takes. */
export const SLOT = 40;
/** Above something new one sees the end of what it comes after. */
export const LEAD = 28;

/** Run it when the text has stopped moving, as after a page slid in; soon in any case. */
export function whenStill(root: () => HTMLElement | null, run: () => void) {
	let frame = 0;
	let same = 0;
	let was = "";
	let since = 0;
	const look = (now: number) => {
		since ||= now;
		const list = root()?.querySelector(".fo-blocks");
		const box = list?.getBoundingClientRect();
		const place = box ? `${Math.round(box.left)} ${Math.round(box.top)}` : "";
		same = place && place === was ? same + 1 : 0;
		was = place;
		if (same >= 6 || now - since > 1500) run();
		else frame = requestAnimationFrame(look);
	};
	frame = requestAnimationFrame(look);
	return () => cancelAnimationFrame(frame);
}

/** Run it each time the text was scrolled and stopped, or its box changed. */
export function whenScrolled(root: HTMLElement | null, run: () => void) {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const soon = () => {
		clearTimeout(timer);
		timer = setTimeout(run, SCROLLED_MS);
	};
	// The page may be what scrolls.
	const targets = root ? [root, document] : [document];
	for (const target of targets) target.addEventListener("scroll", soon, true);
	window.addEventListener("resize", soon);
	// The keyboard comes or goes, or what is open at the bottom.
	window.visualViewport?.addEventListener("resize", soon);
	const observer = new MutationObserver(soon);
	if (root) observer.observe(root, { attributeFilter: ["data-side", "style"] });
	return () => {
		observer.disconnect();
		window.visualViewport?.removeEventListener("resize", soon);
		clearTimeout(timer);
		for (const target of targets)
			target.removeEventListener("scroll", soon, true);
		window.removeEventListener("resize", soon);
	};
}

/** What is drawn at a block; for the gap `before` or `after` it, what is next to that. */
export function boxAt(
	list: HTMLElement,
	id: string,
	how: string,
): DOMRect | undefined {
	// Where it has a change of its own, that is drawn in its place.
	const at = CSS.escape(id);
	const drawn = [
		...list.querySelectorAll<HTMLElement>(
			`.fo-blk[data-block-id="${at}"], .fo-review-row[data-review-at="${at}"]`,
		),
	];
	if (how === "after") return drawn[drawn.length - 1]?.getBoundingClientRect();
	if (how === "before") return drawn[0]?.getBoundingClientRect();
	const own =
		drawn.find((each) => !each.matches("[data-review-place=between]")) ??
		drawn[0];
	return own && seenOf(own).getBoundingClientRect();
}

/** Tells of a block, or of the gap next to it, whether one can see it: not behind the buttons. */
export function inSight(root: HTMLElement | null) {
	const list = root?.querySelector<HTMLElement>(".fo-blocks");
	if (!root || !list) return () => false;
	const { top, bottom, clear } = areaOf(root, list);
	if (!clear) return () => false;
	return (id: string, how: string) => {
		const box = boxAt(list, id, how);
		if (!box) return false;
		if (how === "before") return box.top >= top - 8 && box.top < bottom;
		if (how === "after") return box.bottom > top && box.bottom + SLOT < bottom;
		const seen = Math.min(box.bottom, bottom) - Math.max(box.top, top);
		return seen >= Math.min(60, box.height * 0.6);
	};
}

/** It takes its place: it springs up, and a ring goes out from it. */
export function arrives(row: HTMLElement) {
	const kind = row.className.match(/ is-(added|removed|modified|moved)/)?.[1];
	const name = { added: "add", removed: "del", modified: "mod", moved: "move" }[
		kind ?? "modified"
	];
	const color = getComputedStyle(row).getPropertyValue(`--fo-ver-${name}`);
	seenOf(row).animate(
		[
			{ boxShadow: `0 0 0 2px ${color}` },
			{ boxShadow: `0 0 0 3px ${color}`, offset: 0.3 },
			{ boxShadow: "0 0 0 14px transparent" },
		],
		{ duration: 800, easing: "ease-out" },
	);
	const body = row.querySelector<HTMLElement>(".fo-versions-row-body");
	// Of a long one that would move the lines one is to read, and take long to draw.
	if (body && body.offsetHeight > window.innerHeight)
		body.animate([{ opacity: 0 }, { opacity: 1 }], 300);
	else
		body?.animate(
			[
				{ opacity: 0, filter: "blur(10px)", transform: "scale(0.94)" },
				{
					opacity: 1,
					filter: "blur(0)",
					transform: "scale(1.02)",
					offset: 0.6,
				},
				{ opacity: 1, filter: "blur(0)", transform: "none" },
			],
			{ duration: 760, easing: "ease-out" },
		);
}
