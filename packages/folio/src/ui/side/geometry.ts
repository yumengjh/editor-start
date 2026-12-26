/** Where the panel is and how large: only numbers. */

export interface Box {
	left: number;
	top: number;
	width: number;
	height: number;
}

/** What a floating one stays inside of. */
export interface Room {
	left: number;
	top: number;
	right: number;
	bottom: number;
}

export const DOCKED = { first: 360, least: 300, most: 640, text: 440 };
export const FLOATING = {
	width: 360,
	height: 560,
	minWidth: 300,
	minHeight: 280,
};
/** Of the height of the screen, in percent. */
export const SHEET = { first: 58, least: 30, most: 92 };

/** From, to and between; `least` wins where there is no room for both. */
export const between = (least: number, value: number, most: number) =>
	Math.max(least, Math.min(value, most));

/** Whether an editor that wide has room for the text and a panel. */
export const canDock = (editor: number) => editor >= DOCKED.least + DOCKED.text;

export const dockedWidth = (wanted: number, editor: number) =>
	Math.round(
		between(DOCKED.least, Math.min(wanted, DOCKED.most), editor - DOCKED.text),
	);

/** Moved back into the room, and made smaller where it is larger than that. */
export function inside(box: Box, room: Room): Box {
	const width = Math.min(box.width, room.right - room.left);
	const height = Math.min(box.height, room.bottom - room.top);
	return {
		left: Math.round(between(room.left, box.left, room.right - width)),
		top: Math.round(between(room.top, box.top, room.bottom - height)),
		width: Math.round(width),
		height: Math.round(height),
	};
}

/** Letters of the sides that are dragged: "n", "se", … */
export type Edge = "n" | "e" | "s" | "w" | "ne" | "nw" | "se" | "sw";
export const EDGES: readonly Edge[] = [
	"n",
	"e",
	"s",
	"w",
	"ne",
	"nw",
	"se",
	"sw",
];

/** With some sides dragged by `x` and `y`; the others stay where they are. */
export function resized(
	box: Box,
	edge: Edge,
	x: number,
	y: number,
	room: Room,
): Box {
	const { minWidth, minHeight } = FLOATING;
	let { left, top } = box;
	let right = left + box.width;
	let bottom = top + box.height;
	if (edge.includes("w"))
		left = Math.max(room.left, Math.min(left + x, right - minWidth));
	if (edge.includes("e"))
		right = Math.min(room.right, Math.max(right + x, left + minWidth));
	if (edge.includes("n"))
		top = Math.max(room.top, Math.min(top + y, bottom - minHeight));
	if (edge.includes("s"))
		bottom = Math.min(room.bottom, Math.max(bottom + y, top + minHeight));
	return { left, top, width: right - left, height: bottom - top };
}
