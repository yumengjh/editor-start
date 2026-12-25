/** The arithmetic of cropping and turning, in the picture's own dots. */

export interface Area {
	x: number;
	y: number;
	width: number;
	height: number;
}
export interface Bounds {
	width: number;
	height: number;
}
/** What of a frame is dragged: a corner or a side, by compass point. */
export type Handle = "nw" | "ne" | "sw" | "se" | "n" | "e" | "s" | "w";

/** A frame smaller than this cannot be taken hold of again. */
const SMALLEST = 12;

const clamp = (value: number, min: number, max: number) =>
	Math.min(max, Math.max(min, value));

/**
 * The frame after `handle` moved by `dx`, `dy`; without a handle the whole
 * frame moves. What is across from the handle stays. `ratio` is the width by
 * the height, to keep.
 */
export function dragArea(
	old: Area,
	handle: Handle | null,
	dx: number,
	dy: number,
	bounds: Bounds,
	ratio?: number,
): Area {
	if (!handle)
		return {
			...old,
			x: Math.round(clamp(old.x + dx, 0, bounds.width - old.width)),
			y: Math.round(clamp(old.y + dy, 0, bounds.height - old.height)),
		};
	const west = handle.endsWith("w");
	const east = handle.endsWith("e");
	const north = handle.startsWith("n");
	const south = handle.startsWith("s");
	const x = west ? old.x + old.width : old.x;
	const y = north ? old.y + old.height : old.y;
	const wide = west ? x : bounds.width - x;
	const high = north ? y : bounds.height - y;
	const least = Math.min(SMALLEST, wide, high);
	let width = old.width;
	let height = old.height;
	if (west || east) width = clamp(old.width + (west ? -dx : dx), least, wide);
	if (north || south)
		height = clamp(old.height + (north ? -dy : dy), least, high);
	if (ratio) {
		width = Math.min(Math.max(width, height * ratio), wide, high * ratio);
		height = width / ratio;
	}
	width = clamp(Math.round(width), 1, wide);
	height = clamp(Math.round(height), 1, high);
	return {
		x: west ? x - width : x,
		y: north ? y - height : y,
		width,
		height,
	};
}

/**
 * The largest frame of these proportions, with its middle where the old one
 * had it as far as the picture allows. Not one inside the old frame: that
 * would get smaller with every choice.
 */
export function areaOfRatio(old: Area, ratio: number, bounds: Bounds): Area {
	const width = Math.max(
		1,
		Math.round(Math.min(bounds.width, bounds.height * ratio)),
	);
	const height = clamp(Math.round(width / ratio), 1, bounds.height);
	return {
		x: Math.round(
			clamp(old.x + (old.width - width) / 2, 0, bounds.width - width),
		),
		y: Math.round(
			clamp(old.y + (old.height - height) / 2, 0, bounds.height - height),
		),
		width,
		height,
	};
}

/** How a picture lies: quarter turns to the right, and then mirrored. */
export interface Pose {
	turns: 0 | 1 | 2 | 3;
	flip: boolean;
}
export const UPRIGHT: Pose = { turns: 0, flip: false };

/** The size of a picture in this pose. */
export const posed = ({ width, height }: Bounds, { turns }: Pose): Bounds =>
	turns % 2 ? { width: height, height: width } : { width, height };

/** A quarter turn to the left, of what is seen. */
export const turnLeft = ({ turns, flip }: Pose): Pose => ({
	// In a mirror, left is right.
	turns: ((turns + (flip ? 1 : 3)) % 4) as Pose["turns"],
	flip,
});

/** The same part of the picture after `turnLeft`; `bounds` are those before. */
export const turnAreaLeft = (area: Area, bounds: Bounds): Area => ({
	x: area.y,
	y: bounds.width - area.x - area.width,
	width: area.height,
	height: area.width,
});

export const flipArea = (area: Area, bounds: Bounds): Area => ({
	...area,
	x: bounds.width - area.x - area.width,
});

/** `setTransform` that draws a picture of `size` at 0, 0 in this pose. */
export function poseMatrix(
	size: Bounds,
	{ turns, flip }: Pose,
): [number, number, number, number, number, number] {
	const { width, height } = size;
	const [a, b, c, d, e, f] = (
		[
			[1, 0, 0, 1, 0, 0],
			[0, 1, -1, 0, height, 0],
			[-1, 0, 0, -1, width, height],
			[0, -1, 1, 0, 0, width],
		] as const
	)[turns];
	if (!flip) return [a, b, c, d, e, f];
	return [-a, b, -c, d, posed(size, { turns, flip }).width - e, f];
}
