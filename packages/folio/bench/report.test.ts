import { describe, expect, it } from "vitest";
import { parseBenchParams } from "./params";
import {
	compareRuns,
	formatTable,
	formatValue,
	percentile,
	sizeLabel,
	summarize,
} from "./report";
import type { BenchRun, SizeResult, TypingResult } from "./types";

const TYPING: TypingResult = {
	status: "ok",
	cpuThrottle: 1,
	requested: 60,
	intervalMs: 100,
	latency: { n: 60, min: 8, p50: 10, p95: 14, max: 20, mean: 11 },
	queue: { n: 60, min: 0, p50: 0.1, p95: 0.5, max: 1, mean: 0.2 },
};

const size = (blocks: number, patch: Partial<SizeResult> = {}): SizeResult => ({
	blocks,
	status: "ok",
	issues: [],
	loadavg: [0, 0, 0],
	elapsedMs: 0,
	load: {
		bootMs: 300,
		genMs: 10,
		commitMs: 5,
		paintMs: 80,
		loadMs: 100,
		openMs: 400,
	},
	typing: TYPING,
	memory: {
		heapBeforeLoadMB: 10,
		heapAfterLoadMB: 30,
		domHeapMB: null,
		domNodes: 5000,
		jsEventListeners: 100,
	},
	...patch,
});

const run = (sizes: SizeResult[]): BenchRun => ({
	schema: 1,
	label: "test",
	date: "2026-12-08",
	startedAt: "2026-12-08T00:00:00.000Z",
	finishedAt: null,
	git: null,
	environment: {
		os: "test",
		cpu: "test",
		cores: 1,
		memoryGB: 1,
		node: "v24",
		browser: "chromium",
		headless: true,
		playwright: "1",
		viewport: { width: 1280, height: 720 },
		build: "test",
	},
	params: {
		seed: 1,
		locale: "mixed",
		keys: 60,
		throttledKeys: 30,
		keyIntervalMs: 100,
		cpuThrottle: 4,
		scrollPx: 10_000,
		scrollSpeedPxPerS: 2500,
	},
	sizes,
});

describe("percentile and summarize", () => {
	it("interpolates between ranks", () => {
		expect(percentile([1, 2, 3, 4, 5], 50)).toBe(3);
		expect(percentile([1, 2, 3, 4], 50)).toBe(2.5);
		expect(percentile([10, 20], 95)).toBeCloseTo(19.5);
		expect(percentile([7], 95)).toBe(7);
		expect(percentile([], 50)).toBeNaN();
	});

	it("summarizes unsorted values", () => {
		expect(summarize([5, 1, 3, 2, 4])).toEqual({
			n: 5,
			min: 1,
			p50: 3,
			p95: 4.8,
			max: 5,
			mean: 3,
		});
		expect(summarize([])).toBeNull();
	});
});

describe("formatting", () => {
	it("formats values and sizes", () => {
		expect(formatValue(3.25, "ms")).toBe("3.3 ms");
		expect(formatValue(412.4, "ms")).toBe("412 ms");
		expect(formatValue(2345, "ms")).toBe("2.3 s");
		expect(formatValue(65_432, "ms")).toBe("65 s");
		expect(formatValue(12.34, "MB")).toBe("12.3 MB");
		expect(sizeLabel(1000)).toBe("1k");
		expect(sizeLabel(100_000)).toBe("100k");
		expect(sizeLabel(1_000_000)).toBe("1M");
		expect(sizeLabel(1234)).toBe("1234");
	});

	it("renders one column per size and explains missing values", () => {
		const table = formatTable(
			run([
				size(1000),
				size(100_000, {
					status: "dnf",
					load: undefined,
					typing: undefined,
					memory: undefined,
					issues: [
						{
							phase: "load",
							kind: "dnf",
							message: "too slow",
							limitMs: 300_000,
						},
						{ phase: "typing", kind: "skipped", message: "page not loaded" },
					],
				}),
			]),
		);
		const lines = table.split("\n");
		expect(lines[0]).toBe("| Metric | 1k blocks | 100k blocks |");
		expect(lines[1]).toBe("| --- | ---: | ---: |");
		expect(table).toContain("| Open → editable | 400 ms | DNF (> 300 s) |");
		expect(table).toContain(
			"| Keystroke → next frame, p95 | 14 ms | skipped |",
		);
		expect(table).toContain("| Long tasks while scrolling | — | — |");
	});
	it("reports separate source and preview tables at the same size", () => {
		const table = formatTable(
			run([
				size(1000, {
					mode: "source",
					sourceTyping: TYPING,
					switch: { paintMs: 30, readyMs: 40 },
				}),
				size(1000, { mode: "preview", switch: { paintMs: 60, readyMs: 70 } }),
			]),
		);
		const [source, preview] = table.split("### preview");
		expect(source).toContain("| Mode switch → ready | 40 ms |");
		expect(source).toContain("| Source keystroke → next frame, p95 | 14 ms |");
		expect(preview).toContain("| Mode switch → ready | 70 ms |");
		expect(preview).not.toContain("Keystroke");
		expect(preview).not.toContain("keystroke");
	});
});

describe("compareRuns", () => {
	it("flags metrics past both the tolerance and the slack", () => {
		const base = run([size(1000)]);
		const slower = run([
			size(1000, {
				load: {
					bootMs: 300,
					genMs: 10,
					commitMs: 5,
					paintMs: 80,
					loadMs: 100,
					openMs: 700,
				},
				typing: {
					status: "ok",
					cpuThrottle: 1,
					requested: 60,
					intervalMs: 100,
					// p95 +3 ms is within the 4 ms slack, p50 +6 ms is not.
					latency: { n: 60, min: 8, p50: 16, p95: 17, max: 20, mean: 11 },
					queue: null,
				},
			}),
		]);
		const regressions = compareRuns(base, slower);
		expect(regressions.map((r) => r.metric)).toEqual([
			"Open → editable",
			"Keystroke → next frame, p50",
		]);
		expect(regressions[0]).toMatchObject({
			blocks: 1000,
			baseline: "400 ms",
			current: "700 ms",
			ratio: 1.75,
		});
		expect(compareRuns(base, base)).toEqual([]);
	});

	it("flags a metric that stopped finishing, but not one that never did", () => {
		const base = run([
			size(1000),
			size(100_000, {
				typing: undefined,
				issues: [{ phase: "typing", kind: "dnf", message: "x" }],
			}),
		]);
		const current = run([
			size(1000, { typing: { ...TYPING, status: "dnf" } }),
			size(100_000, {
				typing: undefined,
				issues: [{ phase: "typing", kind: "dnf", message: "x" }],
			}),
		]);
		const regressions = compareRuns(base, current);
		expect(regressions.map((r) => [r.blocks, r.metric, r.current])).toEqual([
			[1000, "Keystroke → next frame, p50", "DNF"],
			[1000, "Keystroke → next frame, p95", "DNF"],
		]);
	});
	it("only compares entries with the same mode and size", () => {
		const base = run([
			size(1000, { mode: "source", switch: { paintMs: 50, readyMs: 100 } }),
			size(1000, { mode: "split", switch: { paintMs: 450, readyMs: 500 } }),
		]);
		const current = run([
			size(1000, { mode: "split", switch: { paintMs: 450, readyMs: 500 } }),
			size(1000, { mode: "source", switch: { paintMs: 120, readyMs: 200 } }),
		]);
		expect(compareRuns(base, current)).toEqual([
			{
				blocks: 1000,
				mode: "source",
				metric: "Mode switch → ready",
				baseline: "100 ms",
				current: "200 ms",
				ratio: 2,
			},
		]);
	});
});

describe("parseBenchParams", () => {
	it("is null without a bench parameter", () => {
		expect(parseBenchParams("")).toBeNull();
		expect(parseBenchParams("?seed=3")).toBeNull();
	});

	it("reads size, seed, locale and manual loading", () => {
		expect(
			parseBenchParams("?bench=10000&seed=7&locale=zh&load=manual"),
		).toEqual({
			blocks: 10_000,
			seed: 7,
			locale: "zh",
			autoload: false,
		});
		expect(parseBenchParams("?bench=500")).toEqual({
			blocks: 500,
			seed: 1,
			locale: "mixed",
			autoload: true,
		});
	});

	it("stays in bench mode with defaults for invalid values", () => {
		expect(parseBenchParams("?bench=&locale=fr&seed=x")).toEqual({
			blocks: 1000,
			seed: 1,
			locale: "mixed",
			autoload: true,
		});
		expect(parseBenchParams("?bench=99999999")?.blocks).toBe(2_000_000);
		expect(parseBenchParams("?bench=-5")?.blocks).toBe(1);
	});
});
