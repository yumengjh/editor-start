/**
 * What an agent cuts from a picture, and how it turns the rest: in percent of
 * the picture as it is seen, for an agent does not know how large it is. The
 * page and the server for other agents reckon with this, and draw themselves.
 */
import { Wrong, wrong } from "./look";

export interface Cut {
	/** Of the part that stays, in percent. */
	left?: number;
	top?: number;
	width?: number;
	height?: number;
	/** "16:9", of what comes out. */
	ratio?: string;
	/** Degrees to the right, once it is cut. */
	turn?: number;
	/** Left to right, after that. */
	flip?: boolean;
}

/** In dots of the picture before it is turned. */
export interface CutArea {
	x: number;
	y: number;
	width: number;
	height: number;
	/** Quarter turns to the right. */
	turns: 0 | 1 | 2 | 3;
	flip: boolean;
}

/** Nothing can be seen on less. */
const SMALLEST = 12;

const clamp = (value: number, min: number, max: number) =>
	Math.min(max, Math.max(min, value));

function ratioOf(text: string): number {
	const parts = /^\s*(\d+(?:\.\d+)?)\s*[:/x×]\s*(\d+(?:\.\d+)?)\s*$/i.exec(
		text,
	);
	const ratio = parts ? Number(parts[1]) / Number(parts[2]) : 0;
	return ratio >= 0.1 && ratio <= 10
		? ratio
		: wrong("`ratio` is like `1:1` or `16:9`, and at most `10:1`.");
}

function areaOf(size: { width: number; height: number }, cut: Cut): CutArea {
	const { turn = 0, flip = false } = cut;
	if (turn % 90) wrong("`turn` can be 90, 180 or 270.");
	const turns = ((((turn / 90) % 4) + 4) % 4) as CutArea["turns"];
	const left = clamp(cut.left ?? 0, 0, 100);
	const top = clamp(cut.top ?? 0, 0, 100);
	const right = clamp(left + (cut.width ?? 100), left, 100);
	const bottom = clamp(top + (cut.height ?? 100), top, 100);
	let x = (left / 100) * size.width;
	let y = (top / 100) * size.height;
	let width = ((right - left) / 100) * size.width;
	let height = ((bottom - top) / 100) * size.height;
	if (cut.ratio !== undefined) {
		const seen = ratioOf(cut.ratio);
		const ratio = turns % 2 ? 1 / seen : seen;
		const [middle, centre] = [x + width / 2, y + height / 2];
		// All of the part that was asked for, as far as the picture goes.
		width = Math.min(
			Math.max(width, height * ratio),
			size.width,
			size.height * ratio,
		);
		height = width / ratio;
		x = clamp(middle - width / 2, 0, size.width - width);
		y = clamp(centre - height / 2, 0, size.height - height);
	}
	const area = {
		x: Math.round(x),
		y: Math.round(y),
		width: Math.min(Math.round(width), size.width - Math.round(x)),
		height: Math.min(Math.round(height), size.height - Math.round(y)),
	};
	if (area.width < SMALLEST || area.height < SMALLEST)
		wrong(
			`This would leave ${Math.max(0, area.width)} × ${Math.max(0, area.height)} dots of ${size.width} × ${size.height}. \`left\`, \`top\`, \`width\` and \`height\` are in percent.`,
		);
	if (
		!turns &&
		!flip &&
		area.width === size.width &&
		area.height === size.height
	)
		wrong("This is the whole picture as it is: nothing would be different.");
	return { ...area, turns, flip };
}

/** The part of a picture of this size, or what has to be put right. */
export function cutOf(
	size: { width: number; height: number },
	cut: Cut,
): CutArea | { wrong: string } {
	try {
		return areaOf(size, cut);
	} catch (error) {
		if (error instanceof Wrong) return { wrong: error.message };
		throw error;
	}
}
