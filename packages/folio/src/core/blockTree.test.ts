import { platform } from "node:os";
import { describe, expect, it } from "vitest";
import { type BlockMetrics, BlockTree, type ListDelta } from "./blockTree";

/* -------------------------------- helpers -------------------------------- */

/** Deterministic PRNG (mulberry32), so that a failing seed reproduces. */
class Random {
	private state: number;

	constructor(seed: number) {
		this.state = seed >>> 0;
	}

	next(): number {
		this.state = (this.state + 0x6d2b79f5) >>> 0;
		let t = this.state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	}

	/** Integer in [0, n). */
	int(n: number): number {
		return Math.floor(this.next() * n);
	}

	chance(p: number): boolean {
		return this.next() < p;
	}
}

type Entry = BlockMetrics & { id: string };

const ZERO: BlockMetrics = {
	height: 0,
	measured: false,
	lines: 0,
	words: 0,
	heading: false,
};

interface Prefix {
	/** heights[i] = sum of the heights of entries [0, i). */
	heights: number[];
	lines: number[];
	headings: number[];
	/** Positions of the headings. */
	headingIndex: number[];
	words: number;
}

/** The obvious array implementation that the tree is checked against. */
class ArrayModel {
	list: Entry[] = [];
	private cached: Prefix | null = null;

	get size(): number {
		return this.list.length;
	}

	insert(
		index: number,
		ids: readonly string[],
		metrics?: (id: string) => Partial<BlockMetrics>,
	): void {
		const added = ids.map((id) => ({ id, ...ZERO, ...metrics?.(id) }));
		this.list = [
			...this.list.slice(0, index),
			...added,
			...this.list.slice(index),
		];
		this.cached = null;
	}

	remove(index: number, count: number): string[] {
		const removed = this.list.slice(index, index + count);
		this.list = [
			...this.list.slice(0, index),
			...this.list.slice(index + count),
		];
		this.cached = null;
		return removed.map((e) => e.id);
	}

	/** `EditorStore.move`, verbatim. */
	move(ids: readonly string[], toIndex: number): void {
		const set = new Set(ids);
		const moving = this.list.filter((e) => set.has(e.id));
		if (!moving.length) return;
		const before = this.list.slice(0, toIndex).filter((e) => !set.has(e.id));
		const after = this.list.slice(toIndex).filter((e) => !set.has(e.id));
		this.list = [...before, ...moving, ...after];
		this.cached = null;
	}

	/** Rebuilds the list; deleted entries that come back keep their metrics. */
	applyDelta(delta: ListDelta): void {
		const deleted = new Map<string, Entry>();
		let cursor = 0;
		for (const op of delta) {
			if ("retain" in op) {
				cursor += op.retain;
			} else if ("delete" in op) {
				for (const e of this.list.slice(cursor, cursor + op.delete)) {
					deleted.set(e.id, e);
				}
				cursor += op.delete;
			}
		}
		const next: Entry[] = [];
		cursor = 0;
		for (const op of delta) {
			if ("retain" in op) {
				for (const e of this.list.slice(cursor, cursor + op.retain)) {
					next.push(e);
				}
				cursor += op.retain;
			} else if ("delete" in op) {
				cursor += op.delete;
			} else {
				for (const id of op.insert) {
					next.push(deleted.get(id) ?? { id, ...ZERO });
				}
			}
		}
		for (const e of this.list.slice(cursor)) next.push(e);
		this.list = next;
		this.cached = null;
	}

	setMetrics(id: string, patch: Partial<BlockMetrics>): Entry {
		const entry = this.list.find((e) => e.id === id);
		if (!entry) throw new Error(`model: unknown id ${id}`);
		Object.assign(entry, patch);
		this.cached = null;
		return entry;
	}

	prefix(): Prefix {
		if (this.cached) return this.cached;
		const heights = [0];
		const lines = [0];
		const headings = [0];
		const headingIndex: number[] = [];
		let words = 0;
		this.list.forEach((e, i) => {
			heights.push(heights[i] + e.height);
			lines.push(lines[i] + e.lines);
			headings.push(headings[i] + (e.heading ? 1 : 0));
			if (e.heading) headingIndex.push(i);
			words += e.words;
		});
		this.cached = { heights, lines, headings, headingIndex, words };
		return this.cached;
	}

	/**
	 * Index of the first entry whose end (`prefix[i + 1]`) exceeds `y`, i.e.
	 * the number of entries ending at or before `y`; clamped to [0, size - 1],
	 * -1 when empty.
	 */
	search(prefix: number[], y: number): number {
		const n = this.list.length;
		if (n === 0) return -1;
		let lo = 1;
		let hi = prefix.length;
		while (lo < hi) {
			const mid = (lo + hi) >> 1;
			if (prefix[mid] <= y) lo = mid + 1;
			else hi = mid;
		}
		return Math.min(lo - 1, n - 1);
	}
}

function same(actual: unknown, expected: unknown, what: string): void {
	if (!Object.is(actual, expected)) {
		throw new Error(
			`${what}: expected ${String(expected)}, got ${String(actual)}`,
		);
	}
}

function sameList(
	actual: readonly string[],
	expected: readonly string[],
	what: string,
): void {
	same(actual.length, expected.length, `${what}.length`);
	for (let i = 0; i < expected.length; i++) {
		same(actual[i], expected[i], `${what}[${i}]`);
	}
}

function sameMetrics(actual: BlockMetrics, e: Entry, what: string): void {
	same(actual.height, e.height, `${what}.height`);
	same(actual.measured, e.measured, `${what}.measured`);
	same(actual.lines, e.lines, `${what}.lines`);
	same(actual.words, e.words, `${what}.words`);
	same(actual.heading, e.heading, `${what}.heading`);
}

/** Random metrics; heights are multiples of 1/4 so that every sum is exact. */
function randomMetrics(r: Random): Partial<BlockMetrics> {
	const m: Partial<BlockMetrics> = {};
	if (r.chance(0.8)) m.height = r.chance(0.15) ? 0 : r.int(2000) / 4;
	if (r.chance(0.5)) m.lines = r.int(5);
	if (r.chance(0.5)) m.words = r.int(400);
	if (r.chance(0.35)) m.heading = r.chance(0.4);
	if (r.chance(0.3)) m.measured = r.chance(0.5);
	return m;
}

/** Compares a sample of every query with the model. */
function quickCheck(tree: BlockTree, model: ArrayModel, r: Random): void {
	const n = model.size;
	const p = model.prefix();
	same(tree.size, n, "size");
	const totals = tree.totals();
	same(totals.count, n, "totals.count");
	same(totals.height, p.heights[n], "totals.height");
	same(totals.lines, p.lines[n], "totals.lines");
	same(totals.words, p.words, "totals.words");
	same(totals.headings, p.headings[n], "totals.headings");
	same(tree.totalHeight(), p.heights[n], "totalHeight");
	for (let q = 0; q < 3 && n > 0; q++) {
		const i = r.int(n);
		const e = model.list[i];
		same(tree.idAt(i), e.id, `idAt(${i})`);
		same(tree.indexOf(e.id), i, `indexOf(${e.id})`);
		same(tree.has(e.id), true, `has(${e.id})`);
		same(tree.heightOf(i), e.height, `heightOf(${i})`);
		sameMetrics(tree.metricsOf(e.id), e, `metricsOf(${e.id})`);
	}
	for (let q = 0; q < 3; q++) {
		const j = r.int(n + 1);
		same(tree.offsetOf(j), p.heights[j], `offsetOf(${j})`);
		same(tree.lineOf(j), p.lines[j], `lineOf(${j})`);
		same(tree.headingsBefore(j), p.headings[j], `headingsBefore(${j})`);
		const y = r.chance(0.5)
			? p.heights[j] + (r.int(3) - 1) / 8
			: Math.round((r.next() * 1.2 - 0.1) * p.heights[n] * 8) / 8;
		same(
			tree.indexAtOffset(y),
			model.search(p.heights, y),
			`indexAtOffset(${y})`,
		);
		const line = p.lines[j] + r.int(3) - 1;
		same(
			tree.indexAtLine(line),
			model.search(p.lines, line),
			`indexAtLine(${line})`,
		);
	}
	const k = r.int(p.headingIndex.length + 2) - 1;
	same(tree.headingAt(k), p.headingIndex[k] ?? -1, `headingAt(${k})`);
	const from = r.int(2 * n + 5) - n - 2;
	const to = from + r.int(300) - 20;
	sameList(
		tree.slice(from, to),
		model.list.slice(from, to).map((e) => e.id),
		`slice(${from}, ${to})`,
	);
	same(tree.has("missing"), false, "has(missing)");
	same(tree.indexOf("missing"), -1, "indexOf(missing)");
}

function checkOrder(tree: BlockTree, model: ArrayModel): void {
	let index = 0;
	for (const id of tree) {
		const expected = model.list[index]?.id;
		if (id !== expected) same(id, expected, `iteration[${index}]`);
		index++;
	}
	same(index, model.size, "iteration length");
}

/** Compares every indexed query with the model and checks tree invariants. */
function fullCheck(tree: BlockTree, model: ArrayModel): void {
	tree.validate();
	const n = model.size;
	const p = model.prefix();
	checkOrder(tree, model);
	for (let i = 0; i < n; i++) {
		const e = model.list[i];
		same(tree.idAt(i), e.id, `idAt(${i})`);
		same(tree.indexOf(e.id), i, `indexOf(${e.id})`);
		same(tree.heightOf(i), e.height, `heightOf(${i})`);
		sameMetrics(tree.metricsOf(e.id), e, `metricsOf(${e.id})`);
	}
	for (let j = 0; j <= n; j++) {
		same(tree.offsetOf(j), p.heights[j], `offsetOf(${j})`);
		same(tree.lineOf(j), p.lines[j], `lineOf(${j})`);
		same(tree.headingsBefore(j), p.headings[j], `headingsBefore(${j})`);
		const h = p.heights[j];
		for (const y of [h - 0.125, h, h + 0.125]) {
			same(
				tree.indexAtOffset(y),
				model.search(p.heights, y),
				`indexAtOffset(${y})`,
			);
		}
		const l = p.lines[j];
		for (const line of [l - 1, l]) {
			same(
				tree.indexAtLine(line),
				model.search(p.lines, line),
				`indexAtLine(${line})`,
			);
		}
	}
	for (let k = -1; k <= p.headingIndex.length; k++) {
		same(tree.headingAt(k), p.headingIndex[k] ?? -1, `headingAt(${k})`);
	}
	sameList(
		tree.slice(0, n),
		model.list.map((entry) => entry.id),
		"slice(0, size)",
	);
}

/* ------------------------------ random ops ------------------------------- */

type Op =
	| {
			kind: "insert";
			index: number;
			ids: string[];
			metrics?: Map<string, Partial<BlockMetrics>>;
	  }
	| { kind: "remove"; index: number; count: number }
	| { kind: "move"; ids: string[]; to: number }
	| { kind: "delta"; delta: ListDelta }
	| { kind: "set"; id: string; patch: Partial<BlockMetrics> };

function summarize(op: Op): string {
	switch (op.kind) {
		case "insert":
			return `insert(${op.index}, ${op.ids.length} ids)`;
		case "remove":
			return `remove(${op.index}, ${op.count})`;
		case "move":
			return `move(${JSON.stringify(op.ids.slice(0, 8))}…, ${op.to})`;
		case "delta":
			return `applyDelta(${JSON.stringify(op.delta).slice(0, 300)})`;
		case "set":
			return `setMetrics(${op.id}, ${JSON.stringify(op.patch)})`;
	}
}

function randomBatchSize(r: Random, target: number): number {
	const roll = r.next();
	if (roll < 0.7) return 1;
	if (roll < 0.95) return 2 + r.int(15);
	if (roll < 0.995)
		return 100 + r.int(Math.max(1, Math.min(2000, target >> 2)));
	return Math.max(1, target >> 1);
}

function randomDelta(
	r: Random,
	model: ArrayModel,
	fresh: () => string,
): ListDelta {
	const n = model.size;
	type Segment = { retain: number } | { delete: number } | { slot: number };
	const segments: Segment[] = [];
	const deleted: string[] = [];
	let pos = 0;
	const parts = 1 + r.int(6);
	for (let q = 0; q < parts; q++) {
		const room = n - pos;
		const roll = r.next();
		if (roll < 0.35) {
			const count = r.int(Math.min(room, 60) + 1);
			segments.push({ retain: count });
			pos += count;
		} else if (roll < 0.65) {
			const count = r.int(Math.min(room, 12) + 1);
			segments.push({ delete: count });
			for (let i = pos; i < pos + count; i++) deleted.push(model.list[i].id);
			pos += count;
		} else {
			segments.push({ slot: r.int(4) });
		}
	}
	const delta: ListDelta = [];
	for (const segment of segments) {
		if (!("slot" in segment)) {
			delta.push(segment);
			continue;
		}
		const insert: string[] = [];
		for (let i = 0; i < segment.slot; i++) insert.push(fresh());
		// Some deleted ids come back elsewhere: moves.
		while (deleted.length > 0 && r.chance(0.5)) {
			const [id] = deleted.splice(r.int(deleted.length), 1);
			insert.splice(r.int(insert.length + 1), 0, id);
		}
		delta.push({ insert });
	}
	if (
		!delta.some(
			(op) =>
				("delete" in op && op.delete > 0) ||
				("insert" in op && op.insert.length > 0),
		)
	) {
		delta.push({ insert: [fresh()] });
	}
	if (pos < n && r.chance(0.3)) delta.push({ retain: n - pos });
	return delta;
}

function randomOp(
	r: Random,
	model: ArrayModel,
	fresh: () => string,
	target: number,
): Op {
	const n = model.size;
	const grow = n < target;
	let roll = r.next();
	const pick = (weight: number) => {
		roll -= weight;
		return roll < 0;
	};
	if (pick(grow ? 0.3 : 0.12) || n === 0) {
		const ids: string[] = [];
		const metrics = r.chance(0.75)
			? new Map<string, Partial<BlockMetrics>>()
			: undefined;
		for (let i = randomBatchSize(r, target); i > 0; i--) {
			const id = fresh();
			ids.push(id);
			if (metrics && r.chance(0.9)) metrics.set(id, randomMetrics(r));
		}
		return { kind: "insert", index: r.int(n + 1), ids, metrics };
	}
	if (pick(grow ? 0.12 : 0.3)) {
		const roll2 = r.next();
		let count =
			roll2 < 0.6
				? 1
				: roll2 < 0.9
					? 1 + r.int(16)
					: roll2 < 0.99
						? 1 + r.int(300)
						: 1 + r.int(Math.max(1, n >> 1));
		count = Math.min(count, n);
		return { kind: "remove", index: r.int(n - count + 1), count };
	}
	if (pick(0.12)) {
		const roll2 = r.next();
		let ids: string[];
		if (roll2 < 0.4) {
			ids = [];
			for (let i = 1 + r.int(5); i > 0; i--) ids.push(model.list[r.int(n)].id);
		} else if (roll2 < 0.8) {
			const len = 1 + r.int(Math.min(n, 50));
			const start = r.int(n - len + 1);
			ids = model.list.slice(start, start + len).map((e) => e.id);
		} else {
			const a = model.list[r.int(n)].id;
			const b = model.list[r.int(n)].id;
			ids = [b, "unknown", a, b, a];
		}
		const to = r.chance(0.9) ? r.int(n + 1) : n + 1 + r.int(5);
		return { kind: "move", ids, to };
	}
	if (pick(0.14)) {
		return { kind: "delta", delta: randomDelta(r, model, fresh) };
	}
	return {
		kind: "set",
		id: model.list[r.int(n)].id,
		patch: randomMetrics(r),
	};
}

function applyOp(op: Op, tree: BlockTree, model: ArrayModel): void {
	switch (op.kind) {
		case "insert": {
			const metrics = op.metrics;
			const metricOf = metrics
				? (id: string) => metrics.get(id) ?? {}
				: undefined;
			tree.insert(op.index, op.ids, metricOf);
			model.insert(op.index, op.ids, metricOf);
			return;
		}
		case "remove": {
			const removed = model.remove(op.index, op.count);
			sameList(tree.remove(op.index, op.count), removed, "removed ids");
			for (const id of removed) same(tree.indexOf(id), -1, `removed ${id}`);
			return;
		}
		case "move":
			tree.move(op.ids, op.to);
			model.move(op.ids, op.to);
			return;
		case "delta":
			tree.applyDelta(op.delta);
			model.applyDelta(op.delta);
			return;
		case "set":
			tree.setMetrics(op.id, op.patch);
			sameMetrics(
				tree.metricsOf(op.id),
				model.setMetrics(op.id, op.patch),
				`updated ${op.id}`,
			);
			return;
	}
}

/**
 * Runs `steps` random operations on both implementations and compares the
 * entire order and sampled queries after every step. Checks every indexed
 * query and tree invariant every `fullEvery` steps. The size target alternates
 * every 2,500 steps to exercise growth, shrinkage and level changes.
 */
function runDifferential(
	seed: number,
	target: number,
	steps: number,
	fullEvery: number,
): void {
	const r = new Random(seed);
	const probe = new Random(seed ^ 0x5bd1e995);
	let counter = 0;
	const fresh = () => `s${seed}-${counter++}`;
	const model = new ArrayModel();
	let tree = new BlockTree();
	if (seed % 2 === 0) {
		const ids = Array.from({ length: target >> 1 }, fresh);
		const metrics = ids.map(() => randomMetrics(r));
		tree = BlockTree.from(ids, (_id, i) => metrics[i]);
		model.insert(0, ids, (id) => metrics[ids.indexOf(id)]);
		fullCheck(tree, model);
	}
	const exercised = new Set<Op["kind"]>();
	for (let step = 1; step <= steps; step++) {
		const phase = Math.floor((step - 1) / 2500) % 2;
		const goal = phase === 0 ? target : Math.max(8, Math.floor(target / 20));
		const op = randomOp(r, model, fresh, goal);
		try {
			applyOp(op, tree, model);
			exercised.add(op.kind);
			quickCheck(tree, model, probe);
			if (step % fullEvery === 0) fullCheck(tree, model);
			else checkOrder(tree, model);
		} catch (error) {
			throw new Error(`seed ${seed}, step ${step}, ${summarize(op)}`, {
				cause: error,
			});
		}
	}
	expect(exercised.size).toBe(5);
	fullCheck(tree, model);
}

/* --------------------------------- tests --------------------------------- */

const letters = (s: string) => s.split("");

describe("BlockTree", () => {
	it("starts empty", () => {
		const tree = new BlockTree();
		expect(tree.size).toBe(0);
		expect([...tree]).toEqual([]);
		expect(tree.totals()).toEqual({
			count: 0,
			height: 0,
			lines: 0,
			words: 0,
			headings: 0,
		});
		expect(tree.offsetOf(0)).toBe(0);
		expect(tree.indexAtOffset(0)).toBe(-1);
		expect(tree.indexAtLine(0)).toBe(-1);
		expect(tree.headingAt(0)).toBe(-1);
		expect(tree.slice(0, 10)).toEqual([]);
		expect(() => tree.idAt(0)).toThrow(RangeError);
		expect(() => tree.heightOf(0)).toThrow(RangeError);
		expect(BlockTree.from([]).size).toBe(0);
		tree.validate();
	});

	it("builds from ids and answers queries", () => {
		const ids = letters("abcdef");
		const tree = BlockTree.from(ids, (id, i) => ({
			height: 10 * (i + 1),
			lines: i,
			words: id.charCodeAt(0),
			heading: i % 2 === 0,
			measured: i === 1,
		}));
		expect([...tree]).toEqual(ids);
		expect(tree.idAt(3)).toBe("d");
		expect(tree.indexOf("e")).toBe(4);
		expect(tree.indexOf("z")).toBe(-1);
		expect(tree.has("a")).toBe(true);
		expect(tree.metricsOf("b")).toEqual({
			height: 20,
			measured: true,
			lines: 1,
			words: 98,
			heading: false,
		});
		expect(tree.offsetOf(3)).toBe(60);
		expect(tree.heightOf(2)).toBe(30);
		expect(tree.totals()).toEqual({
			count: 6,
			height: 210,
			lines: 15,
			words: 597,
			headings: 3,
		});
		tree.setMetrics("a", { height: 15, heading: false });
		expect(tree.offsetOf(1)).toBe(15);
		expect(tree.totalHeight()).toBe(215);
		expect(tree.totals().headings).toBe(2);
		expect(() => tree.metricsOf("z")).toThrow(/unknown id/);
		tree.validate();
	});

	it("passes positions to the metrics callback of from", () => {
		const seen: [string, number][] = [];
		BlockTree.from(letters("xyz"), (id, i) => {
			seen.push([id, i]);
			return {};
		});
		expect(seen).toEqual([
			["x", 0],
			["y", 1],
			["z", 2],
		]);
	});

	it("keeps leaves between 64 and 128 entries for any size", () => {
		const sizes = [
			1, 63, 64, 127, 128, 129, 255, 256, 257, 8192, 8193, 100_000,
		];
		for (const n of sizes) {
			const ids = Array.from({ length: n }, (_, i) => `b${i}`);
			const tree = BlockTree.from(ids);
			tree.validate();
			expect(tree.size).toBe(n);
			expect(tree.idAt(n - 1)).toBe(`b${n - 1}`);
			expect(tree.indexOf(`b${n >> 1}`)).toBe(n >> 1);
		}
	});

	it("clears stale metric slots when inserting with defaults", () => {
		const tree = BlockTree.from(["a", "b"], () => ({
			height: 7,
			lines: 2,
			words: 3,
			heading: true,
			measured: true,
		}));
		tree.remove(1, 1);
		tree.insert(1, ["c"]);
		expect(tree.metricsOf("c")).toEqual(ZERO);
		expect(tree.totals()).toEqual({
			count: 2,
			height: 7,
			lines: 2,
			words: 3,
			headings: 1,
		});
		tree.validate();
	});

	it("rejects duplicate ids and stays unchanged", () => {
		expect(() => BlockTree.from(letters("abca"))).toThrow(/duplicate id "a"/);
		const tree = BlockTree.from(letters("abc"));
		expect(() => tree.insert(1, ["b"])).toThrow(/duplicate id "b"/);
		expect(() => tree.insert(0, letters("xyx"))).toThrow(/duplicate id "x"/);
		expect(() => tree.insert(0, ["q", "c"])).toThrow(/duplicate id "c"/);
		expect(() =>
			tree.insert(0, ["p", "q"], (id) => (id === "q" ? { height: -1 } : {})),
		).toThrow(RangeError);
		expect(() => tree.applyDelta([{ retain: 1 }, { insert: ["c"] }])).toThrow(
			/duplicate id "c"/,
		);
		expect([...tree]).toEqual(letters("abc"));
		expect(tree.has("x") || tree.has("p") || tree.has("q")).toBe(false);
		tree.validate();
	});

	it("validates metrics and applies a patch all or nothing", () => {
		const tree = BlockTree.from(["a"], () => ({ height: 5, lines: 2 }));
		const bad: Partial<BlockMetrics>[] = [
			{ height: -1 },
			{ height: Number.NaN },
			{ height: Number.POSITIVE_INFINITY },
			{ lines: 1.5 },
			{ lines: -1 },
			{ words: 2 ** 32 },
			{ words: "3" as unknown as number },
			{ height: 9, lines: -1 },
		];
		for (const patch of bad) {
			expect(() => tree.setMetrics("a", patch)).toThrow(RangeError);
		}
		expect(tree.metricsOf("a")).toEqual({
			height: 5,
			measured: false,
			lines: 2,
			words: 0,
			heading: false,
		});
		expect(() => tree.setMetrics("z", { height: 1 })).toThrow(/unknown id/);
		expect(() => BlockTree.from(["a"], () => ({ words: -1 }))).toThrow(
			RangeError,
		);
	});

	it("checks positions", () => {
		const tree = BlockTree.from(letters("abc"), () => ({ height: 1 }));
		for (const i of [-1, 3, 1.5, Number.NaN]) {
			expect(() => tree.idAt(i)).toThrow(RangeError);
			expect(() => tree.heightOf(i)).toThrow(RangeError);
		}
		for (const i of [-1, 4, 0.5]) {
			expect(() => tree.insert(i, ["x"])).toThrow(RangeError);
		}
		expect(() => tree.remove(0, 4)).toThrow(RangeError);
		expect(() => tree.remove(-1, 1)).toThrow(RangeError);
		expect(() => tree.remove(3, 1)).toThrow(RangeError);
		expect(() => tree.remove(1, -1)).toThrow(RangeError);
		expect(tree.remove(3, 0)).toEqual([]);
		expect(() => tree.move(["a"], -1)).toThrow(RangeError);
		expect(() => tree.move(["a"], 0.5)).toThrow(RangeError);
		expect(() => tree.offsetOf(1.5)).toThrow(RangeError);
		expect(tree.offsetOf(-5)).toBe(0);
		expect(tree.offsetOf(99)).toBe(3);
		expect(tree.lineOf(99)).toBe(0);
		expect(tree.headingsBefore(-1)).toBe(0);
		expect([...tree]).toEqual(letters("abc"));
	});

	it("moves blocks like EditorStore.move", () => {
		const ids = letters("abcdefgh");
		const cases: [string[], number][] = [
			[["c"], 0],
			[["c"], 8],
			[["c"], 2],
			[["c"], 3],
			[["c"], 4],
			[["a", "h"], 4],
			[["h", "a"], 4],
			[["b", "nope"], 6],
			[[], 3],
			[["c", "c"], 1],
			[["d", "e"], 99],
			[["b", "c", "d"], 3],
			[["b", "c", "d"], 1],
			[["b", "c", "d"], 0],
			[["a", "c", "e", "g"], 5],
		];
		for (const [moving, to] of cases) {
			const tree = BlockTree.from(ids, (_id, i) => ({
				height: i + 1,
				words: i,
			}));
			const model = new ArrayModel();
			model.insert(0, ids, (id) => ({
				height: ids.indexOf(id) + 1,
				words: ids.indexOf(id),
			}));
			tree.move(moving, to);
			model.move(moving, to);
			fullCheck(tree, model);
		}
	});

	it("applies deltas and treats delete + insert of an id as a move", () => {
		const metrics = (id: string) => ({ height: id.charCodeAt(0) - 96 });
		const make = () => BlockTree.from(letters("abcde"), metrics);

		let tree = make();
		tree.applyDelta([{ retain: 1 }, { delete: 2 }, { insert: ["x", "y"] }]);
		expect([...tree]).toEqual(letters("axyde"));
		expect(tree.heightOf(1)).toBe(0);

		tree = make();
		tree.applyDelta([
			{ retain: 1 },
			{ delete: 1 },
			{ retain: 2 },
			{ insert: ["b"] },
		]);
		expect([...tree]).toEqual(letters("acdbe"));
		expect(tree.metricsOf("b").height).toBe(2);

		tree = make();
		tree.applyDelta([{ insert: ["d"] }, { retain: 3 }, { delete: 1 }]);
		expect([...tree]).toEqual(letters("dabce"));
		expect(tree.metricsOf("d").height).toBe(4);

		tree = make();
		tree.applyDelta([{ delete: 1 }, { retain: 4 }, { insert: ["a", "n"] }]);
		expect([...tree]).toEqual(letters("bcdean"));
		expect(tree.metricsOf("n")).toEqual(ZERO);
		expect(tree.totalHeight()).toBe(15);

		tree = make();
		expect(() => tree.applyDelta([{ retain: 6 }])).toThrow(RangeError);
		expect(() => tree.applyDelta([{ retain: 2 }, { delete: 4 }])).toThrow(
			RangeError,
		);
		expect(() => tree.applyDelta([{ retain: -1 }])).toThrow(RangeError);
		expect(() => tree.applyDelta([{ retain: 1 }, { insert: ["b"] }])).toThrow(
			/duplicate id "b"/,
		);
		expect(() =>
			tree.applyDelta([{ delete: 1 }, { insert: ["a"] }, { insert: ["a"] }]),
		).toThrow(/duplicate id "a"/);
		expect(() =>
			tree.applyDelta([{ bogus: 1 }] as unknown as ListDelta),
		).toThrow(TypeError);
		tree.applyDelta([{ retain: 0 }, { insert: [] }, { delete: 0 }]);
		expect([...tree]).toEqual(letters("abcde"));
		tree.validate();
	});

	it("finds the block at an offset, skipping zero-height blocks", () => {
		const heights = [0, 0, 10, 0, 5, 0];
		const tree = BlockTree.from(letters("abcdef"), (_id, i) => ({
			height: heights[i],
		}));
		expect([0, 1, 2, 3, 4, 5, 6].map((i) => tree.offsetOf(i))).toEqual([
			0, 0, 0, 10, 10, 15, 15,
		]);
		const at = (y: number) => tree.indexAtOffset(y);
		expect([-1, 0, 9.99, 10, 14, 15, 100, Number.NaN].map(at)).toEqual([
			0, 2, 2, 4, 4, 5, 5, 0,
		]);
		const flat = BlockTree.from(letters("abc"));
		expect(flat.indexAtOffset(0)).toBe(2);
		expect(flat.indexAtOffset(-1)).toBe(0);
	});

	it("maps blocks to source lines and back", () => {
		const lines = [2, 0, 3, 1];
		const tree = BlockTree.from(letters("abcd"), (_id, i) => ({
			lines: lines[i],
		}));
		expect([0, 1, 2, 3, 4].map((i) => tree.lineOf(i))).toEqual([0, 2, 2, 5, 6]);
		expect([-3, 0, 1, 2, 4, 5, 6, 60].map((l) => tree.indexAtLine(l))).toEqual([
			0, 0, 0, 2, 2, 3, 3, 3,
		]);
	});

	it("counts and finds headings", () => {
		const tree = BlockTree.from(letters("abcdefghij"), (_id, i) => ({
			heading: i === 1 || i === 4 || i === 5,
		}));
		expect([0, 1, 2, 5, 6, 10].map((i) => tree.headingsBefore(i))).toEqual([
			0, 0, 1, 2, 3, 3,
		]);
		expect([0, 1, 2, 3, -1, 0.5].map((k) => tree.headingAt(k))).toEqual([
			1, 4, 5, -1, -1, -1,
		]);
		tree.setMetrics("a", { heading: true });
		tree.setMetrics("e", { heading: false });
		expect(tree.headingAt(0)).toBe(0);
		expect(tree.headingAt(2)).toBe(5);
		expect(tree.totals().headings).toBe(3);
	});

	it("slices like Array.prototype.slice", () => {
		const ids = Array.from({ length: 1000 }, (_, i) => `b${i}`);
		const tree = BlockTree.from(ids);
		const cases: [number, number][] = [
			[0, 1000],
			[10, 20],
			[-5, 1000],
			[-5, -2],
			[990, 2000],
			[500, 400],
			[-2000, 3],
			[127, 129],
			[3.7, 9.2],
			[Number.NaN, 4],
		];
		for (const [a, b] of cases) {
			expect(tree.slice(a, b)).toEqual(ids.slice(a, b));
		}
	});

	it("refuses to keep iterating after the order changes", () => {
		const tree = BlockTree.from(letters("abc"));
		const iterate = () => {
			for (const id of tree) {
				if (id === "a") tree.insert(0, ["z"]);
			}
		};
		expect(iterate).toThrow(/during iteration/);
		const seen: string[] = [];
		for (const id of tree) {
			tree.setMetrics(id, { height: 3 });
			seen.push(id);
		}
		expect(seen).toEqual(letters("zabc"));
	});

	it("handles bulk inserts and removals across many leaves", () => {
		const ids = Array.from({ length: 50_000 }, (_, i) => `a${i}`);
		const tree = BlockTree.from(ids, (_id, i) => ({ height: i % 7 }));
		const model = new ArrayModel();
		model.insert(0, ids, (id) => ({ height: Number(id.slice(1)) % 7 }));

		const extra = Array.from({ length: 20_000 }, (_, i) => `b${i}`);
		tree.insert(25_000, extra, () => ({ height: 2, heading: true }));
		model.insert(25_000, extra, () => ({ height: 2, heading: true }));
		fullCheck(tree, model);

		sameList(
			tree.remove(5_000, 60_000),
			model.remove(5_000, 60_000),
			"removed",
		);
		fullCheck(tree, model);

		tree.remove(0, tree.size);
		model.remove(0, model.size);
		fullCheck(tree, model);

		const big = Array.from({ length: 100_000 }, (_, i) => `c${i}`);
		tree.insert(0, big);
		model.insert(0, big);
		fullCheck(tree, model);
	});

	it("keeps exact cached sums with fractional heights", () => {
		const n = 20_000;
		const height = (i: number) => 0.1 + (i % 10) * 0.37;
		const tree = BlockTree.from(
			Array.from({ length: n }, (_, i) => `b${i}`),
			(_id, i) => ({ height: height(i) }),
		);
		const r = new Random(99);
		for (let q = 0; q < 2000; q++) {
			tree.setMetrics(`b${r.int(n)}`, { height: r.next() * 100 });
		}
		tree.validate();
		let total = 0;
		for (let i = 0; i < n; i++) total += tree.heightOf(i);
		expect(tree.totalHeight()).toBeCloseTo(total, 6);
		expect(tree.offsetOf(n >> 1)).toBeCloseTo(
			tree.slice(0, n >> 1).reduce((s, id) => s + tree.metricsOf(id).height, 0),
			6,
		);
	});
});

describe("BlockTree differential test", () => {
	const runs: [seed: number, target: number, fullEvery: number][] = [
		[1, 300, 100],
		[2, 2_500, 250],
		[3, 9_000, 500],
		[4, 30_000, 1_000],
		[5, 5_000, 250],
		[6, 600, 100],
	];
	for (const [seed, target, fullEvery] of runs) {
		it(`matches the array model for 10,000 operations (seed ${seed})`, () => {
			runDifferential(seed, target, 10_000, fullEvery);
		}, 120_000);
	}
});

/* ------------------------------- benchmark ------------------------------- */

/** `n` distinct 16-character ids built as flat strings, like parsed ids. */
function makeIds(n: number, seed: number): string[] {
	const r = new Random(seed);
	const alphabet =
		"0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
	const codes: number[] = [];
	const out: string[] = [];
	for (let i = 0; i < n; i++) {
		for (let c = 0; c < 16; c++) codes[c] = alphabet.charCodeAt(r.int(62));
		out.push(String.fromCharCode(...codes));
	}
	return out;
}

function time(fn: () => void): number {
	const start = performance.now();
	fn();
	return performance.now() - start;
}

describe("BlockTree performance", () => {
	it("builds and edits a 10,000-block tree quickly", () => {
		const size = 10_000;
		const ids = makeIds(size, 5);
		let tree = new BlockTree();
		const elapsed = time(() => {
			tree = BlockTree.from(ids, () => ({ height: 24 }));
			for (let i = 0; i < 2_000; i++) {
				const index = (i * 7_919) % size;
				const id = ids[index];
				const at = tree.indexOf(id);
				tree.setMetrics(id, { height: 25 });
				if (at !== index || tree.indexAtOffset(tree.offsetOf(at)) !== at) {
					throw new Error(`Block lookup disagreed at ${index}`);
				}
				tree.insert(at, ["transient"]);
				tree.remove(at, 1);
			}
		});
		expect(tree.size).toBe(size);
		expect(tree.totalHeight()).toBe(size * 24 + 2_000);
		expect(elapsed).toBeLessThan(500);
	});

	function benchmarkMillionBlocks() {
		const N = 1_000_000;
		// The budget comes from the design doc and is defined on the Mac dev
		// machine; elsewhere (CI) the bounds only catch complexity regressions.
		const strict = platform() === "darwin";
		const ids = makeIds(N, 1);
		const ids2 = makeIds(N, 2);
		let tree = new BlockTree();
		const fromFirst = time(() => {
			tree = BlockTree.from(ids);
		});
		expect(tree.size).toBe(N);
		const fromSecond = time(() => {
			tree = BlockTree.from(ids2);
		});
		expect(tree.size).toBe(N);
		const fromMetrics = time(() => {
			tree = BlockTree.from(ids, (_id, i) => ({
				height: 20 + (i % 13),
				words: i % 50,
				heading: i % 50 === 0,
			}));
		});
		tree.validate();

		const r = new Random(7);
		const OPS = 200_000;
		const WARM = 10_000;
		let sink = 0;
		const bench = (
			name: string,
			ops: number,
			op: (i: number) => void,
		): [string, number] => {
			for (let i = 0; i < WARM; i++) op(i);
			const ms = time(() => {
				for (let i = WARM; i < WARM + ops; i++) op(i);
			});
			return [name, (ms * 1000) / ops];
		};
		const someIds = Array.from({ length: OPS + WARM }, () => ids[r.int(N)]);
		const fractions = Array.from({ length: OPS + WARM }, () => r.next());
		const results: [string, number][] = [];
		results.push(
			bench("indexOf", OPS, (i) => {
				sink += tree.indexOf(someIds[i]);
			}),
		);
		results.push(
			bench("idAt", OPS, (i) => {
				sink += tree.idAt(Math.floor(fractions[i] * N)).length;
			}),
		);
		results.push(
			bench("setMetrics (height)", OPS, (i) => {
				tree.setMetrics(someIds[i], { height: 20 + (i & 15) });
			}),
		);
		const total = tree.totalHeight();
		results.push(
			bench("indexAtOffset", OPS, (i) => {
				sink += tree.indexAtOffset(fractions[i] * total);
			}),
		);
		results.push(
			bench("offsetOf", OPS, (i) => {
				sink += tree.offsetOf(Math.floor(fractions[i] * N));
			}),
		);
		const INSERTS = 100_000;
		const fresh = makeIds(INSERTS + WARM, 3);
		const height = () => ({ height: 24 });
		results.push(
			bench("insert (1 block)", INSERTS, (i) => {
				const index = Math.floor(fractions[i] * (tree.size + 1));
				tree.insert(index, [fresh[i]], height);
			}),
		);
		results.push(
			bench("remove (1 block)", INSERTS, (i) => {
				tree.remove(Math.floor(fractions[i] * tree.size), 1);
			}),
		);
		const moveIds = Array.from({ length: 20_000 + WARM }, (_, i) =>
			tree.idAt(Math.floor(fractions[i] * tree.size)),
		);
		results.push(
			bench("move (1 block)", 20_000, (i) => {
				tree.move([moveIds[i]], Math.floor(fractions[i] * (tree.size + 1)));
			}),
		);
		const deltaIds = makeIds(20_000 + WARM, 4);
		results.push(
			bench("applyDelta (insert + delete)", 20_000, (i) => {
				const at = Math.floor(fractions[i] * (tree.size - 1));
				tree.applyDelta([
					{ retain: at },
					{ insert: [deltaIds[i]] },
					{ retain: 1 },
					{ delete: 1 },
				]);
			}),
		);
		tree.validate();
		expect(sink).not.toBe(0);

		const lines = [
			`BlockTree with ${N.toLocaleString("en-US")} blocks (Node ${process.version}, ${platform()} ${process.arch})`,
			`  from, first build with fresh ids:  ${fromFirst.toFixed(1)} ms`,
			`  from, second build with fresh ids: ${fromSecond.toFixed(1)} ms`,
			`  from with a metrics callback:  ${fromMetrics.toFixed(1)} ms`,
			...results.map(
				([name, us]) => `  ${`${name}:`.padEnd(31)} ${us.toFixed(3)} µs/op`,
			),
		];
		process.stdout.write(`${lines.join("\n")}\n`);

		expect(fromFirst).toBeLessThan(strict ? 300 : 3000);
		expect(fromSecond).toBeLessThan(strict ? 300 : 3000);
		const required: Record<string, true | undefined> = {
			indexOf: true,
			"setMetrics (height)": true,
			indexAtOffset: true,
			"insert (1 block)": true,
			"remove (1 block)": true,
		};
		for (const [name, us] of results) {
			if (required[name]) expect(us, name).toBeLessThan(strict ? 10 : 100);
		}
	}

	it.runIf(process.env.FOLIO_BENCH === "1")(
		"builds and edits a 1,000,000-block tree",
		benchmarkMillionBlocks,
		120_000,
	);
});
