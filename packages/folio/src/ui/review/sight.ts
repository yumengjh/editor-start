import { NO_ROOM, scrollRoom } from "../../dom/scrollRoom";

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
 * What one sees of a block or a change: a sticker over the text is somewhere
 * else than its row, which has no height.
 */
export function seenOf(row: HTMLElement): HTMLElement {
	if (row.dataset.floats === undefined) return row;
	// The last one is as it would be; the one before it, as it was.
	const boxes = row.querySelectorAll<HTMLElement>(".fo-sticker-box");
	return boxes[boxes.length - 1] ?? row;
}

/** So far the frame is from the sticker; its round corners are nearer. */
const FRAME = 6;
const CORNER = 3;
/** Where a line to what one sees of it ends: at a corner, where a sticker is turned. */
export function portOf(row: HTMLElement, line: number) {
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

/** Scrolling that has stopped that long is over. */
const SCROLLED_MS = 140;
/** What the empty place for something new takes. */
export const SLOT = 40;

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
	return () => {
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
	const scroller = list.closest<HTMLElement>("[data-scroller]");
	const port = scrolledIn(list);
	const room = scroller ? scrollRoom(scroller) : NO_ROOM;
	const top = Math.max(port.top, 0) + room.top;
	let bottom = Math.min(port.bottom, window.innerHeight);
	const page = scroller ?? document.documentElement;
	const bar = root
		.querySelector(".fo-review-controls")
		?.getBoundingClientRect();
	// At the end there is nothing to wait for.
	if (page.scrollHeight - page.scrollTop - page.clientHeight > 2)
		bottom = Math.min(bottom - room.bottom, bar?.height ? bar.top : bottom);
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
	row.querySelector(".fo-versions-row-body")?.animate(
		[
			{ opacity: 0, filter: "blur(10px)", transform: "scale(0.94)" },
			{ opacity: 1, filter: "blur(0)", transform: "scale(1.02)", offset: 0.6 },
			{ opacity: 1, filter: "blur(0)", transform: "none" },
		],
		{ duration: 760, easing: "ease-out" },
	);
}
