import {
	boundsOf,
	inflate,
	intersects,
	type Lookup,
	lookupIn,
	type Rect,
	unionRects,
} from "../core/geometry";
import { type BoardElement, newId } from "../core/model";
import {
	type AtWords,
	atOf,
	BASE,
	INK_TYPE,
	type Ink,
	type InkAt,
	type InkProps,
	itemsOf,
	packItem,
	placed,
	readInk,
	readItem,
	settled,
} from "./data";
import type { EditorBlock, OpenedPage, PageWords } from "./editor";
import { type Laid, layInk } from "./lay";

/** What is near is kept together, up to that height. */
const NEAR = 24;
const TALL = 480;
/** What lies on each other is, up to that: one of them is over the other. */
const TALLEST = 960;

/** A block of it that is on the page now. */
interface Here {
	id: string;
	ink: Ink;
	/** As it lies on this page, from its line on. */
	laid: Laid;
	line: number;
}

/** An element of a block, as it is in there. */
interface Kept {
	block: string;
	el: BoardElement;
	/** The same in the space of the page. */
	shown: BoardElement;
	line: number;
	/** How much larger or smaller than in the block. */
	by: number;
	/** Its id in what the block draws. */
	own: string;
	/** All that it is here: more than itself where a line of the text ends in it. */
	pieces: readonly string[];
	/** At which words, if it lies there as it did when it was drawn. */
	at?: AtWords;
}

/** What is drawn next to something goes where that goes. */
interface Cluster {
	at: AtWords;
	/** In the space of the page. */
	box: Rect;
}

const near = (a: Rect, b: Rect) =>
	Math.abs(a.x - b.x) < 0.02 &&
	Math.abs(a.y - b.y) < 0.02 &&
	Math.abs(a.w - b.w) < 0.02 &&
	Math.abs(a.h - b.h) < 0.02;

/** It looks different, and is where it was: its numbers stay those of the block. */
function restyled(kept: BoardElement, now: BoardElement, by: number) {
	if (kept.type === "ink" && now.type === "ink") {
		const { color, fill, tool, size } = now;
		return { ...kept, color, fill, tool, size };
	}
	const back = { ...placed(now, by, 0), id: kept.id };
	if (back.type === "line")
		return kept.type === "line" ? { ...back, a: kept.a, b: kept.b } : back;
	const { x, y, w, h } = kept as Rect & BoardElement;
	return { ...back, x, y, w, h };
}

/** Drawn over the letters it marks, one sees them through it. */
const isOpen = (el: BoardElement) =>
	(el.type === "ink" && !el.fill) ||
	el.type === "line" ||
	(el.type === "shape" && el.fill === "none");
/** Not higher than a line of text: it runs along one. */
const FLAT = 20;

/**
 * To which words something new belongs. The strokes of a face or of a word that
 * is written beside the text are to stay together, so they take those of what
 * they touch; what marks words of its own has these.
 */
function atWords(
	el: BoardElement,
	box: Rect,
	line: number,
	words: PageWords,
	near: Cluster[],
): InkAt {
	const own = { ...box, y: box.y - line };
	if (el.type === "line") {
		const whole = words.at(own, true);
		if (!el.a.to && !el.b.to && whole.over && box.h < FLAT) return whole;
		const [a, b] = [el.a, el.b].map((end) =>
			end.to ? null : words.at({ x: end.x, y: end.y - line, w: 0, h: 0 }),
		);
		return [a, b];
	}
	const at = words.at(own, isOpen(el));
	const isAlong = at.over && box.h < FLAT;
	const area = Math.max(1, box.w) * Math.max(1, box.h);
	const sharing = (other: Rect) =>
		Math.max(
			0,
			Math.min(box.x + box.w, other.x + other.w) - Math.max(box.x, other.x),
		) *
		Math.max(
			0,
			Math.min(box.y + box.h, other.y + other.h) - Math.max(box.y, other.y),
		);
	const found = isAlong
		? undefined
		: (near.find((each) => sharing(each.box) > area / 2) ??
			(at.over
				? undefined
				: near.find(
						(each) => !each.at.over && intersects(inflate(each.box, NEAR), box),
					)));
	near.push({ at: found?.at ?? at, box });
	return found?.at ?? at;
}

/** Lines and what they are attached to, and a picture: they stay in one block. */
function linked(elements: readonly BoardElement[]) {
	const next = new Map<string, Set<string>>();
	const link = (a: string, b: string) => {
		const all = next.get(a) ?? new Set();
		next.set(a, all.add(b));
	};
	const groups = new Map<string, string>();
	for (const el of elements)
		if (el.type !== "line") {
			if (!el.group) continue;
			const first = groups.get(el.group) ?? el.id;
			groups.set(el.group, first);
			link(first, el.id);
			link(el.id, first);
		} else
			for (const { to } of [el.a, el.b])
				if (to !== undefined) {
					link(el.id, to);
					link(to, el.id);
				}
	return (id: string): string[] => {
		const all = new Set([id]);
		for (const each of all)
			for (const other of next.get(each) ?? []) all.add(other);
		return [...all];
	};
}

/**
 * Where what is drawn on a document is on the page. All of it is in one space
 * here, that of the page: from the left edge of the text and the top of the
 * cover, in pixels at a text size of 16.
 */
export class Sheets {
	/** As it was last read or written, by the ids that it has here. */
	private before = new Map<string, BoardElement>();
	private readonly shown = new WeakMap<
		BoardElement,
		{ line: number; id: string; el: BoardElement }
	>();

	constructor(
		private readonly cover: OpenedPage,
		private readonly surface: HTMLElement,
	) {}

	/** Pixels of the screen to one of the page's units, and where it starts. */
	space() {
		const { text } = this.cover;
		const box = text.getBoundingClientRect();
		return {
			scale:
				(Number.parseFloat(getComputedStyle(text).fontSize) / BASE || 1) *
				this.cover.zoom,
			left: box.left,
			top: this.surface.getBoundingClientRect().top,
			width: box.width,
		};
	}

	/** Every block of it that is on the page now: of a long document, those near. */
	private here(): Here[] {
		const { scale, top } = this.space();
		const byId = new Map(
			this.cover.editor
				.getBlocks()
				.map((block, index) => [block.id, { block, index }] as const)
				.filter(([, { block }]) => block.type === INK_TYPE),
		);
		return [
			...this.cover.text.querySelectorAll<HTMLElement>(".yb-page-ink"),
		].flatMap((el) => {
			const id = el.closest<HTMLElement>("[data-block-id]")?.dataset.blockId;
			const found = byId.get(id ?? "");
			if (!found) return [];
			const { block, index } = found;
			const ink = readInk(block.props);
			const line = el.getBoundingClientRect().top;
			return {
				id: block.id,
				ink,
				laid: layInk(ink, this.cover.words({ index, line })),
				line: (line - top) / scale,
			};
		});
	}

	/** By their ids here: a block that was copied has the same ones once more. */
	private kept(): Map<string, Kept> {
		const all = new Map<string, Kept>();
		for (const { id: block, ink, laid, line } of this.here()) {
			const twice = laid.elements.some(({ id }) => all.has(id));
			const named = (id: string) => (twice ? `${id}-${block}` : id);
			for (const el of ink.elements) {
				const made = laid.pieces.get(el.id) ?? [];
				const pieces = made.map(({ id }) => named(id));
				const at = ink.at.get(el.id);
				for (const piece of made)
					all.set(named(piece.id), {
						block,
						el,
						shown: this.onPage(piece, line, named),
						line,
						by: laid.by.get(piece.id) ?? 1,
						own: piece.id,
						pieces,
						...(piece === el && at && "width" in at && { at }),
					});
			}
		}
		return all;
	}

	/** The same one as before while it is where it was. */
	private onPage(
		el: BoardElement,
		line: number,
		named: (id: string) => string,
	): BoardElement {
		const id = named(el.id);
		const known = this.shown.get(el);
		if (known?.id === id && Math.abs(known.line - line) < 0.01) return known.el;
		const next = { ...placed(el, 1, line), id };
		if (next.type === "line")
			for (const end of [next.a, next.b])
				if (end.to !== undefined) end.to = named(end.to);
		this.shown.set(el, { line, id, el: next });
		return next;
	}

	private places = new Map<string, { block: string; id: string }>();
	/** What the document draws for it. */
	node(id: string): SVGElement | null {
		const at = this.places.get(id);
		const block = at ? `[data-block-id="${CSS.escape(at.block)}"] ` : "";
		const find = (within: string, name: string) =>
			this.cover.text.querySelector<SVGElement>(
				`${within}[data-ink="${CSS.escape(name)}"]`,
			);
		return (at && find(block, at.id)) ?? find("", id);
	}

	/** What is there, in the space of the page, bottom to top. */
	read(): BoardElement[] {
		const kept = this.kept();
		this.places = new Map(
			[...kept].map(([id, { block, own }]) => [id, { block, id: own }]),
		);
		const all = [...kept.values()].map(({ shown }) => shown);
		this.before = new Map(all.map((el) => [el.id, el]));
		return all;
	}

	/**
	 * The document with `next` instead of what was read. What was moved or is new
	 * joins what is near, and is kept at the block it is over otherwise.
	 */
	with(next: readonly BoardElement[]): EditorBlock[] {
		const before = this.before;
		const kept = this.kept();
		const lookup = lookupIn(next);
		const was: Lookup = (id) => before.get(id);
		this.before = new Map(next.map((el) => [el.id, el]));

		const gone = new Set([...before.keys()].filter((id) => !lookup(id)));
		const changed = next.filter((el) => before.get(el.id) !== el);
		const same = new Map<string, BoardElement>();
		const moved = new Set<string>();
		const family = linked(next);
		for (const el of changed) {
			const old = before.get(el.id);
			const at = kept.get(el.id);
			if (
				old &&
				at &&
				old.type === el.type &&
				near(boundsOf(old, was), boundsOf(el, lookup)) &&
				(old.type === "line" ? 0 : (old.rotation ?? 0)) ===
					(el.type === "line" ? 0 : (el.rotation ?? 0)) &&
				(el.type !== "line" || family(el.id).length === 1)
			)
				same.set(el.id, el);
			else for (const id of family(el.id)) moved.add(id);
		}
		// What is in pieces here goes, or is elsewhere, as a whole.
		for (const { pieces } of kept.values()) {
			if (pieces.length < 2) continue;
			if (pieces.some((id) => gone.has(id)))
				for (const id of pieces) {
					gone.add(id);
					moved.delete(id);
				}
			else if (pieces.some((id) => moved.has(id)))
				for (const id of pieces) moved.add(id);
		}

		// What stays in each block, by the ids here; what cannot be read stays too.
		const order = new Map(next.map((el, i) => [el.id, i]));
		const lists = new Map<string, { id: string | null; item: unknown }[]>();
		const names = new Map<string, Map<string, string>>();
		for (const { block, el, pieces } of kept.values()) {
			const own = names.get(block) ?? new Map();
			names.set(block, own.set(el.id, pieces[0]));
		}
		const leaves = new Set([...gone, ...moved]);
		const blocks = this.cover.editor.getBlocks().slice();
		for (const block of blocks) {
			if (block.type !== INK_TYPE) continue;
			const own = names.get(block.id);
			const items = itemsOf(block.props);
			const rest = items.flatMap((item) => {
				const el = readItem(item);
				if (!el) return { id: null, item };
				// Written a moment ago, and not drawn yet: it has the id it has here.
				// A copy of one that is here may be far away: that one is not meant.
				const id = own
					? (own.get(el.id) ?? null)
					: kept.has(el.id)
						? null
						: el.id;
				if (id !== null && leaves.has(id)) return [];
				const at = id === null ? undefined : kept.get(id);
				const now = at?.pieces.map((each) => same.get(each)).find(Boolean);
				return now && at
					? { id, item: packItem(restyled(at.el, now, 1 / at.by), atOf(item)) }
					: { id, item };
			});
			const at = (id: string | null) =>
				id === null ? -1 : (order.get(id) ?? -1);
			// Only where all are known here can their order have changed here.
			const known = own && rest.every(({ id }) => at(id) >= 0);
			const sorted = known
				? [...rest].sort((a, b) => at(a.id) - at(b.id))
				: rest;
			if (
				sorted.length !== items.length ||
				sorted.some(({ item }, i) => item !== items[i])
			)
				lists.set(block.id, sorted);
		}

		const { scale, top, width } = this.space();
		const clusters = new Map<string, Cluster[]>();
		for (const [id, { block, at, shown }] of kept) {
			if (!at || leaves.has(id)) continue;
			const own = clusters.get(block) ?? [];
			own.push({ at, box: boundsOf(shown, lookup) });
			clusters.set(block, own);
		}
		/** They are written down from this line on, each with the words it is at. */
		const written = (
			group: readonly BoardElement[],
			index: number,
			line: number,
			near: Cluster[] = [],
		) => {
			const words = this.cover.words({ index, line: top + line * scale });
			return group.map((el) => {
				const settled = this.settle(el, lookup);
				const at = atWords(settled, boundsOf(el, lookup), line, words, near);
				return { id: el.id, item: packItem(placed(settled, 1, -line), at) };
			});
		};
		const fresh: { index: number; block: EditorBlock }[] = [];
		for (const group of this.groups(next, moved, family, lookup)) {
			const bounds = unionRects(
				group.map((el) => boundsOf(el, lookup)),
			) as Rect;
			const target = this.near(kept, leaves, group, bounds, lookup, was);
			if (target) {
				const list =
					lists.get(target.block) ??
					itemsOf(
						blocks.find(({ id }) => id === target.block)?.props ?? {},
					).map((item) => {
						const el = readItem(item);
						const own = names.get(target.block);
						return { id: (el && own?.get(el.id)) ?? null, item };
					});
				const index = blocks.findIndex(({ id }) => id === target.block);
				list.push(
					...written(group, index, target.line, clusters.get(target.block)),
				);
				const at = (id: string | null) =>
					id === null ? -1 : (order.get(id) ?? -1);
				lists.set(
					target.block,
					list.sort((a, b) => at(a.id) - at(b.id)),
				);
				continue;
			}
			const { index, line } = this.cover.floatAt(
				top + (bounds.y + bounds.h / 2) * scale,
			);
			const from = (line - top) / scale;
			// A picture that goes to another place is still one of the same.
			const [first] = group;
			const name = first.type !== "line" && first.group;
			const old =
				name &&
				group.every((el) => el.type !== "line" && el.group === name) &&
				blocks.find(({ id }) => id === kept.get(first.id)?.block)?.props.about;
			const props: InkProps = {
				width: Math.round((width / scale) * 100) / 100,
				...(typeof old === "string" && { about: old }),
				elements: written(group, index, from).map(({ item }) => item),
			};
			fresh.push({
				index,
				block: { id: `ink${newId()}`, type: INK_TYPE, props },
			});
		}

		for (const [i, block] of blocks.entries()) {
			const list = lists.get(block.id);
			if (!list) continue;
			const { strokes: _, ...rest } = block.props;
			const elements = list.map(({ item }) => item);
			blocks[i] = { ...block, props: { ...rest, elements } };
		}
		// From the end, so that the places before stay where they are.
		for (const { index, block } of fresh.sort((a, b) => b.index - a.index))
			blocks.splice(index, 0, block);
		return blocks.filter(
			(block) => block.type !== INK_TYPE || itemsOf(block.props).length > 0,
		);
	}

	private settle(el: BoardElement, lookup: Lookup) {
		return el.type === "line" ? settled(el, lookup) : el;
	}

	/** What goes into one block: what is moved together may be higher than that. */
	private groups(
		next: readonly BoardElement[],
		moved: ReadonlySet<string>,
		family: (id: string) => string[],
		lookup: Lookup,
	): BoardElement[][] {
		const seen = new Set<string>();
		const units: { all: BoardElement[]; box: Rect }[] = [];
		for (const { id } of next) {
			if (!moved.has(id) || seen.has(id)) continue;
			const all = family(id).flatMap((each) => {
				seen.add(each);
				return lookup(each) ?? [];
			});
			units.push({
				all,
				box: unionRects(all.map((el) => boundsOf(el, lookup))) as Rect,
			});
		}
		const out: { all: BoardElement[]; boxes: Rect[] }[] = [];
		for (const { all, box } of units.sort((a, b) => a.box.y - b.box.y)) {
			const last = out[out.length - 1];
			const both = last && (unionRects([...last.boxes, box]) as Rect);
			const touches = last?.boxes.some((each) => intersects(each, box));
			if (last && both && both.h <= (touches ? TALLEST : TALL)) {
				last.all.push(...all);
				last.boxes.push(box);
			} else out.push({ all: [...all], boxes: [box] });
		}
		const order = new Map(next.map((el, i) => [el.id, i]));
		const at = (el: BoardElement) => order.get(el.id) ?? 0;
		return out.map(({ all }) => all.sort((a, b) => at(a) - at(b)));
	}

	/** The block that these go into, if there is one. */
	private near(
		kept: ReadonlyMap<string, Kept>,
		leaves: ReadonlySet<string>,
		group: readonly BoardElement[],
		bounds: Rect,
		lookup: Lookup,
		was: Lookup,
	): Kept | null {
		const blocks = new Map<
			string,
			{ at: Kept; boxes: [BoardElement, Rect][] }
		>();
		for (const [id, at] of kept) {
			if (leaves.has(id)) continue;
			const el = lookup(id) ?? was(id) ?? at.shown;
			const block = blocks.get(at.block) ?? { at, boxes: [] };
			block.boxes.push([el, boundsOf(el, lookup)]);
			blocks.set(at.block, block);
		}
		let found: Kept | null = null;
		for (const { at, boxes } of blocks.values()) {
			const own = unionRects(boxes.map(([, box]) => box)) as Rect;
			const all = unionRects([own, bounds]) as Rect;
			// A note, and what is written on it: which one is over the other is only
			// known within a block. The last one of them is over all before.
			const over = boxes.some(([el, box]) =>
				group.some(
					(each) =>
						(el.type !== "ink" || each.type !== "ink") &&
						intersects(box, boundsOf(each, lookup)),
				),
			);
			if (over && all.h <= Math.max(TALLEST, own.h)) found = at;
			else if (
				!found &&
				intersects(inflate(own, NEAR), bounds) &&
				all.h <= Math.max(TALL, own.h)
			)
				found = at;
		}
		return found;
	}
}

/** The one with that id, whichever block it is in: for what arrives late. */
export function blockWith(
	blocks: readonly EditorBlock[],
	id: string,
): EditorBlock | undefined {
	return blocks.find(
		({ type, props }) =>
			type === INK_TYPE && readInk(props).elements.some((el) => el.id === id),
	);
}
