/** What is different between a drawing as it was and as it is to become. */
import {
	boundsOf,
	inflate,
	intersects,
	type Rect,
	unionRects,
} from "../core/geometry";
import type { BoardElement } from "../core/model";
import { type Ink, placed, settled } from "./data";
import { type Laid, unlaid } from "./lay";

/** `was`: where a modified one was. */
export type InkState = "added" | "removed" | "modified" | "was";
export interface InkFrame {
	state: InkState;
	/** In the units of the drawing it is in: the old one for `removed` and `was`. */
	bounds: Rect;
}

/** Off by less than that, in pixels, it looks the same. */
const SAME = 0.5;
/** The strokes of a word have one frame. */
const NEAR = 14;
const WIDTH = 1000;

function isSame(a: unknown, b: unknown): boolean {
	if (a === b) return true;
	if (typeof a === "number" && typeof b === "number")
		return Math.abs(a - b) < SAME;
	if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
	const [one, two] = [a, b] as Record<string, unknown>[];
	const keys = new Set([...Object.keys(one), ...Object.keys(two)]);
	return [...keys].every((key) => isSame(one[key], two[key]));
}

/** Drawn at another width of the text, it has other numbers and looks the same. */
const looked = (el: BoardElement, { width, lookup }: Ink) =>
	placed(el.type === "line" ? settled(el, lookup) : el, WIDTH / width, 0);

/** Those next to each other are one. */
function joined(all: readonly Rect[]): Rect[] {
	const groups: Rect[] = [];
	for (let next of all) {
		for (let i = 0; i < groups.length; i++) {
			if (!intersects(inflate(groups[i], NEAR), next)) continue;
			next = unionRects([groups[i], next]) ?? next;
			groups.splice(i, 1);
			// It is larger now: those passed by may be near.
			i = -1;
		}
		groups.push(next);
	}
	return groups;
}

/** `was` and `is`: the two as they lie on the page, where they are to be framed. */
export function inkChanges(
	before: Ink,
	now: Ink,
	was: Laid = unlaid(before),
	is: Laid = unlaid(now),
) {
	const box = (laid: Laid, { id }: BoardElement) =>
		unionRects(
			(laid.pieces.get(id) ?? []).map((el) => boundsOf(el, laid.lookup)),
		) ?? { x: 0, y: 0, w: 0, h: 0 };
	const old = new Map(before.elements.map((el) => [el.id, el]));
	const boxes: Record<InkState, Rect[]> = {
		was: [],
		removed: [],
		modified: [],
		added: [],
	};
	const left: BoardElement[] = [];
	const gone = (el: BoardElement) =>
		left.push(...(was.pieces.get(el.id) ?? []));
	for (const el of now.elements) {
		const older = old.get(el.id);
		old.delete(el.id);
		if (!older) boxes.added.push(box(is, el));
		else if (!isSame(looked(older, before), looked(el, now))) {
			boxes.modified.push(box(is, el));
			boxes.was.push(box(was, older));
			gone(older);
		}
	}
	for (const el of old.values()) {
		boxes.removed.push(box(was, el));
		gone(el);
	}
	const frames = (Object.keys(boxes) as InkState[]).flatMap((state) =>
		joined(boxes[state]).map((bounds): InkFrame => ({ state, bounds })),
	);
	// Only what is over what: all of it is what one looks at.
	const all = unionRects(now.elements.map((el) => box(is, el)));
	if (!frames.length && all) frames.push({ state: "modified", bounds: all });
	return {
		/** As they were: gone, or changed. */
		left,
		frames,
	};
}
