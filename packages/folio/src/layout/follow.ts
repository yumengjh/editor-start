/**
 * Keeps what lies over the text at the words it was put to. A page of another
 * width breaks its lines elsewhere, and so does a word more: something with only
 * a place on the page would then lie at others. Nothing of the browser here;
 * `words.ts` finds the letters on a page.
 *
 * All in pixels at a text size of 16, from the left edge of the text and the
 * line that the block is drawn from.
 */
import type { Box } from "./map";

/** Which words something belongs to: a plugin keeps it in its block as it is. */
export interface AtWords {
	/** How wide the text was there; what is beside words shrinks where it is less. */
	width: number;
	/** Letters, without spaces, from its line to the first of them; before it: < 0. */
	at?: number;
	/** The first of them, without spaces. */
	text?: string;
	/** How many they are, where there are more. */
	length?: number;
	/** Where they were: x, y, width and height. */
	box?: readonly [number, number, number, number];
	/** On how many lines, if on several. */
	rows?: number;
	/** It marks them, such as a circle around them, and is not beside them. */
	over?: true;
}

/**
 * What has to be done with something, from its old place to that on this page.
 * Several where the words that it marks are on several lines now: each is for
 * what is between `from` and `to`, across, of the old place.
 */
export interface Move {
	/** x becomes `x * sx + dx`, y likewise. */
	sx: number;
	sy: number;
	dx: number;
	dy: number;
	from?: number;
	to?: number;
}

/** What a page tells of its words, to who has something over them. */
export interface PageWords {
	/** Of the text now. */
	readonly width: number;
	/**
	 * To which words something at this place belongs. `over`: it can mark them, as
	 * a stroke of a pen does; else, or if it is over none, those it is next to.
	 */
	at(box: Box, over?: boolean): AtWords;
	/** Where it goes now, `bounds` being all that goes together with it. */
	follow(at: AtWords, bounds: Box): Move[];
}

/** One that can be seen. */
export interface Letter {
	char: string;
	box(): Box | null;
}
/** Letters that are near each other, and about where: to pass by what is far. */
export interface Piece {
	letters: readonly Letter[];
	box(): Box | null;
}

const right = (box: Box) => box.x + box.w;
const bottom = (box: Box) => box.y + box.h;
const middle = (box: Box) => box.y + box.h / 2;
const round = (value: number) => Math.round(value * 10) / 10;

export function union(boxes: readonly Box[]): Box {
	const x = Math.min(...boxes.map((box) => box.x));
	const y = Math.min(...boxes.map((box) => box.y));
	return {
		x,
		y,
		w: Math.max(...boxes.map(right)) - x,
		h: Math.max(...boxes.map(bottom)) - y,
	};
}

/** Letters as the lines they are on. */
export function rowsOf(letters: readonly Box[]): Box[] {
	const rows: Box[] = [];
	for (const box of letters) {
		const last = rows[rows.length - 1];
		if (last && middle(box) > last.y && middle(box) < bottom(last))
			rows[rows.length - 1] = union([last, box]);
		else rows.push(box);
	}
	return rows;
}

/** Beside words it gets no smaller than that: what is written on it is read. */
const LEAST = 0.7;
/** Off by less, it was only measured a little differently. */
const SAME = 0.75;
/** What moves nothing moves nothing: no line of it is drawn anew. */
function settled(move: Move): Move {
	const { sx, sy, dx, dy } = move;
	return Math.abs(sx - 1) < 0.01 &&
		Math.abs(sy - 1) < 0.01 &&
		Math.abs(dx) < SAME + Math.abs(sx - 1) * 400 &&
		Math.abs(dy) < SAME + Math.abs(sy - 1) * 400
		? { ...move, sx: 1, sy: 1, dx: 0, dy: 0 }
		: move;
}

/** From where `old` was to where `now` is. */
function onto(old: Box, now: Box): Move {
	const sx = now.w / (old.w || 1) || 1;
	const sy = now.h / (old.h || 1) || 1;
	return settled({ sx, sy, dx: now.x - old.x * sx, dy: now.y - old.y * sy });
}

/** `rows`: where its words are now; none: they are gone. */
export function follow(
	{ width: was, box, rows: count = 1, over }: AtWords,
	rows: readonly Box[],
	bounds: Box,
	width: number,
): Move[] {
	const by = Math.min(1, width / was);
	if (!box || !rows.length) return [{ sx: by, sy: by, dx: 0, dy: 0 }];
	const [x, y, w, h] = box;
	const old = { x, y, w, h };
	if (over) {
		if (count > 1 || rows.length === 1) return [onto(old, union(rows))];
		// It goes on with the words, each line with its share of it.
		const all = rows.reduce((sum, row) => sum + row.w, 0) || 1;
		let from = x;
		return rows.map((row, i) => {
			const share = { x: from, y, w: (row.w / all) * w, h };
			from += share.w;
			return {
				...onto(share, row),
				...(i && { from: share.x }),
				...(i < rows.length - 1 && { to: from }),
			};
		});
	}
	const first = rows[0];
	const last = rows[rows.length - 1];
	const small = Math.min(1, Math.max(by, LEAST), width / (bounds.w || 1));
	const size = { w: bounds.w * small, h: bounds.h * small };
	// Its middle is as far across the page as it was.
	const at = { x: (bounds.x + bounds.w / 2) * by - size.w / 2, y: 0 };
	const line = count > 1 ? h / count : h;
	const mid = middle(bounds);
	let row = last;
	if (mid > bottom(old)) at.y = bottom(last) + (bounds.y - bottom(old)) * small;
	else if (mid < y) {
		row = first;
		at.y = first.y - (y - bottom(bounds)) * small - size.h;
	} else if (mid < y + line) {
		row = first;
		at.y = middle(first) + (bounds.y - y - line / 2) * small;
	} else at.y = middle(last) + (bounds.y - bottom(old) + line / 2) * small;
	// Beside them it stays so; and not over the edge.
	const after = bounds.x - right(old);
	const before = x - right(bounds);
	if (after > -2) at.x = Math.max(at.x, right(row) + after * small);
	else if (before > -2) at.x = Math.min(at.x, row.x - before * small - size.w);
	else if (mid > y && mid < bottom(old)) at.x = row.x + (bounds.x - x) * small;
	if (bounds.x >= 0 && right(bounds) <= was + 1)
		at.x = Math.max(0, Math.min(at.x, width - size.w));
	return [
		settled({
			sx: small,
			sy: small,
			dx: at.x - bounds.x * small,
			dy: at.y - bounds.y * small,
		}),
	];
}

/** Of its words so many are kept to find them by. */
const TEXT = 24;
/** Others were written or taken away before them: so far off they are looked for. */
const OFF = 400;
/** More letters than that are not measured one by one. */
const MOST = 600;
/** What is further away, up or down, has nothing to do with it. */
const FAR = 240;

interface Seen {
	/** 0: the first after the line; -1: the last before it. */
	at: number;
	box: Box;
}

/** The letters around the line of a block, read as far as they are needed. */
export abstract class LetterWords implements PageWords {
	abstract readonly width: number;
	/** The next ones, after the line or before it, both in reading order. */
	protected abstract next(after: boolean): Piece | null;

	private readonly after = { pieces: [] as Piece[], count: 0, end: false };
	private readonly before = { pieces: [] as Piece[], count: 0, end: false };

	private more(after: boolean): Piece | null {
		const side = after ? this.after : this.before;
		if (side.end) return null;
		const piece = this.next(after);
		if (piece) {
			side.pieces.push(piece);
			side.count += piece.letters.length;
		} else side.end = true;
		return piece;
	}

	/** From `from` up to `to`, as far as there are any; and where they begin. */
	private read(from: number, to: number) {
		while (this.after.count < to && this.more(true));
		while (this.before.count < -from && this.more(false));
		const all = [...this.before.pieces]
			.reverse()
			.concat(this.after.pieces)
			.flatMap(({ letters }) => letters);
		const first = -this.before.count;
		const start = Math.max(from, first);
		return { start, letters: all.slice(start - first, to - first) };
	}

	/** Where the words are now: their first letter, or null. */
	private find({ at = 0, text = "" }: AtWords): number | null {
		const long = [...text].length;
		const { start, letters } = this.read(at - OFF, at + long + OFF);
		const chars = letters.map(({ char }) => char);
		const all = chars.join("");
		const search = (words: string, ahead: number) => {
			let best: number | null = null;
			// Counted in letters, and found in units of a string.
			let unit = 0;
			let letter = 0;
			for (
				let i = words ? all.indexOf(words) : -1;
				i >= 0;
				i = all.indexOf(words, i + 1)
			) {
				while (unit < i) unit += chars[letter++].length;
				const found = start + letter - ahead;
				if (best === null || Math.abs(found - at) < Math.abs(best - at))
					best = found;
			}
			return best;
		};
		const whole = search(text, 0);
		if (whole !== null || long < 6) return whole;
		// A letter in them was put right.
		const chars2 = [...text];
		const half = long >> 1;
		return (
			search(chars2.slice(0, half).join(""), 0) ??
			search(chars2.slice(half).join(""), half)
		);
	}

	/** Where the words are now, line by line; none: they are not there. */
	rows(at: AtWords): Box[] {
		if (!at.text) return [];
		const from = this.find(at);
		if (from === null) return [];
		const length = at.length ?? [...at.text].length;
		const { letters } = this.read(from, from + length);
		const some =
			letters.length > MOST
				? [...letters.slice(0, MOST / 2), ...letters.slice(-MOST / 2)]
				: letters;
		return rowsOf(some.flatMap((letter) => letter.box() ?? []));
	}

	follow(at: AtWords, bounds: Box): Move[] {
		return follow(at, this.rows(at), bounds, this.width);
	}

	/** Those near this place. */
	private seen(box: Box): Seen[] {
		const seen: Seen[] = [];
		for (const isAfter of [true, false]) {
			const side = isAfter ? this.after : this.before;
			let at = 0;
			for (let i = 0; ; i++) {
				const piece = side.pieces[i] ?? this.more(isAfter);
				if (!piece) break;
				const { letters } = piece;
				if (!isAfter) at -= letters.length;
				const own = piece.box();
				if (own) {
					if (isAfter && own.y > bottom(box) + FAR) break;
					if (!isAfter && bottom(own) < box.y - FAR) break;
					if (own.y < bottom(box) + FAR && bottom(own) > box.y - FAR)
						letters.forEach((letter, k) => {
							const each = letter.box();
							if (each) seen.push({ at: at + k, box: each });
						});
				}
				if (isAfter) at += letters.length;
			}
		}
		return seen.sort((a, b) => a.at - b.at);
	}

	at(box: Box, over = false): AtWords {
		const width = Math.round(this.width * 100) / 100;
		const seen = this.seen(box);
		const marked = over ? marks(box, seen) : [];
		const chosen = marked.length ? marked : beside(box, seen);
		if (!chosen.length) return { width };
		return this.words(
			chosen[0].at,
			chosen[chosen.length - 1].at + 1,
			marked.length > 0,
		);
	}

	/** Said by their numbers. */
	protected words(from: number, to: number, over: boolean): AtWords {
		const { letters } = this.read(from, to);
		const rows = rowsOf(letters.flatMap((letter) => letter.box() ?? []));
		const width = Math.round(this.width * 100) / 100;
		if (!rows.length) return { width };
		const { x, y, w, h } = union(rows);
		return {
			width,
			at: from,
			text: letters
				.slice(0, TEXT)
				.map(({ char }) => char)
				.join(""),
			...(letters.length > TEXT && { length: letters.length }),
			box: [round(x), round(y), round(w), round(h)],
			...(rows.length > 1 && { rows: rows.length }),
			...(over && { over }),
		};
	}
}

/** Those that something at this place marks: in it, or right over a line of a pen. */
function marks(box: Box, seen: readonly Seen[]): Seen[] {
	const inside = seen.filter(({ box: each }) => {
		const x = each.x + each.w / 2;
		return x > box.x && x < right(box);
	});
	const high = Math.max(...inside.map(({ box: each }) => each.h));
	if (box.h < high * 0.9) {
		// Through them, or beneath: the line of text whose foot is nearest.
		const y = middle(box);
		const on = inside.filter(
			({ box: each }) => y > each.y - 1 && y < bottom(each) + each.h * 0.4,
		);
		const off = ({ box: each }: Seen) => Math.max(0, y - bottom(each));
		const near = Math.min(...on.map(off));
		const line = on.filter((each) => off(each) <= near + high * 0.25);
		const wide = line.reduce((sum, each) => sum + each.box.w, 0);
		return box.w > high * 0.8 && wide > box.w * 0.5 ? line : [];
	}
	const held = inside.filter(
		({ box: each }) => middle(each) > box.y && middle(each) < bottom(box),
	);
	if (!held.length) return [];
	const all = union(held.map((each) => each.box));
	// Something large beside the text also touches a letter of it.
	return all.w > box.w * 0.4 && all.h > box.h * 0.3 ? held : [];
}

/** The nearest one, with some of its line on the other side of it. */
function beside(box: Box, seen: readonly Seen[]): Seen[] {
	const off = ({ box: each }: Seen) => {
		const x = Math.max(each.x - right(box), box.x - right(each), 0);
		const y = Math.max(each.y - middle(box), middle(box) - bottom(each), 0);
		// What is in its line rather than what is over or under it.
		const aside = Math.abs(each.x + each.w / 2 - box.x - box.w / 2);
		return Math.hypot(x, y * 3) + aside * 0.01;
	};
	let nearest = -1;
	let least = FAR;
	seen.forEach((each, i) => {
		const away = off(each);
		if (away >= least) return;
		least = away;
		nearest = i;
	});
	const own = seen[nearest];
	if (!own) return [];
	const isRow = (each: Seen | undefined, next: Seen) =>
		each !== undefined &&
		Math.abs(each.at - next.at) === 1 &&
		middle(each.box) > own.box.y &&
		middle(each.box) < bottom(own.box) &&
		// Not of the next cell.
		Math.abs(each.box.x - next.box.x) < own.box.h * 3;
	let from = nearest;
	let to = nearest;
	const isLeft = right(own.box) <= box.x;
	const isRight = own.box.x >= right(box);
	while (!isRight && nearest - from < 7 && isRow(seen[from - 1], seen[from]))
		from--;
	while (!isLeft && to - nearest < 7 && isRow(seen[to + 1], seen[to])) to++;
	return seen.slice(from, to + 1);
}
