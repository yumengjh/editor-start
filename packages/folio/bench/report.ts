/**
 * Pure helpers for benchmark results: summaries, the comparison against a
 * baseline run (flag a metric that exceeds its tolerance) and the Markdown
 * table printed by the perf suite and used in docs/design/perf-baseline.md.
 */
import type {
	BenchMode,
	BenchRun,
	PhaseName,
	ScrollResult,
	ScrollSample,
	SizeResult,
	Summary,
} from "./types";

/** Percentile `p` (0–100) of ascending values, interpolating between ranks. */
export function percentile(sorted: readonly number[], p: number): number {
	if (!sorted.length) return Number.NaN;
	const rank = (p / 100) * (sorted.length - 1);
	const lo = Math.floor(rank);
	const hi = Math.ceil(rank);
	return sorted[lo] + (sorted[hi] - sorted[lo]) * (rank - lo);
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Count, min, p50, p95, max and mean (rounded to 0.1), or null for no values. */
export function summarize(values: readonly number[]): Summary | null {
	if (!values.length) return null;
	const sorted = [...values].sort((a, b) => a - b);
	return {
		n: sorted.length,
		min: round1(sorted[0]),
		p50: round1(percentile(sorted, 50)),
		p95: round1(percentile(sorted, 95)),
		max: round1(sorted[sorted.length - 1]),
		mean: round1(sorted.reduce((sum, v) => sum + v, 0) / sorted.length),
	};
}

export function summarizeScroll(
	sample: ScrollSample,
	requestedPx: number,
	speedPxPerS: number,
): ScrollResult {
	const frames = summarize(sample.frameIntervals);
	const longest = (values: number[]) =>
		values.length ? Math.max(...values) : 0;
	return {
		requestedPx,
		scrolledPx: sample.scrolledPx,
		syncedPx: sample.syncedPx,
		speedPxPerS,
		durationMs: sample.durationMs,
		longTasks: {
			count: sample.longTasks.length,
			maxMs: longest(sample.longTasks),
			totalMs: round1(sample.longTasks.reduce((a, b) => a + b, 0)),
		},
		longAnimationFrames: sample.longFrames
			? { count: sample.longFrames.length, maxMs: longest(sample.longFrames) }
			: null,
		frames: {
			count: sample.frameIntervals.length + 1,
			fps: frames ? round1(1000 / frames.mean) : 0,
			p95Ms: frames?.p95 ?? 0,
			maxMs: frames?.max ?? 0,
		},
	};
}

export interface Metric {
	key: string;
	label: string;
	unit: "ms" | "MB" | "count" | "fps";
	phase: PhaseName;
	/** Absolute change treated as noise even past the tolerance. */
	slack: number;
	/** Informational only: never reported as a regression. */
	compare?: false;
	modes?: readonly BenchMode[];
	value(size: SizeResult): number | undefined;
}

const finished = <T extends { status: "ok" | "dnf" }>(r: T | undefined) =>
	r?.status === "ok" ? r : undefined;

export const modeOf = (size: SizeResult): BenchMode => size.mode ?? "wysiwyg";

/** Metrics in table order. Lower is better for every compared metric. */
export const METRICS: readonly Metric[] = [
	{
		key: "openMs",
		label: "Open → editable",
		unit: "ms",
		phase: "load",
		slack: 50,
		value: (s) => s.load?.openMs,
	},
	{
		key: "loadMs",
		label: "setBlocks → editable",
		unit: "ms",
		phase: "load",
		slack: 50,
		value: (s) => s.load?.loadMs,
	},
	{
		key: "switchMs",
		label: "Mode switch → ready",
		unit: "ms",
		phase: "switch",
		slack: 50,
		modes: ["source", "split", "preview"],
		value: (s) => s.switch?.readyMs,
	},
	{
		key: "keyP50",
		label: "Keystroke → next frame, p50",
		unit: "ms",
		phase: "typing",
		slack: 4,
		modes: ["wysiwyg", "split"],
		value: (s) => finished(s.typing)?.latency?.p50,
	},
	{
		key: "keyP95",
		label: "Keystroke → next frame, p95",
		unit: "ms",
		phase: "typing",
		slack: 4,
		modes: ["wysiwyg", "split"],
		value: (s) => finished(s.typing)?.latency?.p95,
	},
	{
		key: "key4xP95",
		label: "Keystroke → next frame, p95, 4× CPU slowdown",
		unit: "ms",
		phase: "typing4x",
		slack: 8,
		modes: ["wysiwyg", "split"],
		value: (s) => finished(s.typingThrottled)?.latency?.p95,
	},
	{
		key: "sourceKeyP50",
		label: "Source keystroke → next frame, p50",
		unit: "ms",
		phase: "sourceTyping",
		slack: 4,
		modes: ["source", "split"],
		value: (s) => finished(s.sourceTyping)?.latency?.p50,
	},
	{
		key: "sourceKeyP95",
		label: "Source keystroke → next frame, p95",
		unit: "ms",
		phase: "sourceTyping",
		slack: 4,
		modes: ["source", "split"],
		value: (s) => finished(s.sourceTyping)?.latency?.p95,
	},
	{
		key: "sourceKey4xP95",
		label: "Source keystroke → next frame, p95, 4× CPU slowdown",
		unit: "ms",
		phase: "sourceTyping4x",
		slack: 8,
		modes: ["source", "split"],
		value: (s) => finished(s.sourceTypingThrottled)?.latency?.p95,
	},
	{
		key: "scrollLongTasks",
		label: "Long tasks while scrolling",
		unit: "count",
		phase: "scroll",
		slack: 2,
		value: (s) => s.scroll?.longTasks.count,
	},
	{
		key: "scrollMaxTask",
		label: "Longest task while scrolling",
		unit: "ms",
		phase: "scroll",
		slack: 20,
		value: (s) => s.scroll?.longTasks.maxMs,
	},
	{
		key: "scrollFps",
		label: "Frame rate while scrolling",
		unit: "fps",
		phase: "scroll",
		slack: 0,
		compare: false,
		value: (s) => s.scroll?.frames.fps,
	},
	{
		key: "scrollSyncedPx",
		label: "Right pane movement during left scroll (px)",
		unit: "count",
		phase: "scroll",
		slack: 0,
		compare: false,
		modes: ["split"],
		value: (s) => s.scroll?.syncedPx,
	},
	{
		key: "heapMB",
		label: "JS heap after load",
		unit: "MB",
		phase: "memory",
		slack: 2,
		value: (s) => s.memory?.heapAfterLoadMB,
	},
	{
		key: "domNodes",
		label: "DOM nodes after load",
		unit: "count",
		phase: "memory",
		slack: 0,
		compare: false,
		value: (s) => s.memory?.domNodes,
	},
];

export function formatValue(value: number, unit: Metric["unit"]): string {
	switch (unit) {
		case "ms":
			if (value >= 10_000) return `${Math.round(value / 1000)} s`;
			if (value >= 1000) return `${(value / 1000).toFixed(1)} s`;
			return value >= 10 ? `${Math.round(value)} ms` : `${value.toFixed(1)} ms`;
		case "MB":
			return `${value.toFixed(1)} MB`;
		case "fps":
			return `${Math.round(value)} fps`;
		default:
			return String(Math.round(value));
	}
}

/** "1k", "10k", "100k", "1.5M"; other sizes as plain numbers. */
export function sizeLabel(blocks: number): string {
	if (blocks >= 1_000_000 && blocks % 100_000 === 0)
		return `${blocks / 1_000_000}M`;
	if (blocks >= 1000 && blocks % 1000 === 0) return `${blocks / 1000}k`;
	return String(blocks);
}

/** Why a metric has no value for a size: "DNF (> 300 s)", "skipped", "error" or "—". */
function missing(size: SizeResult, phase: PhaseName): string {
	const issue = size.issues.find((i) => i.phase === phase);
	if (!issue) {
		const typing =
			phase === "typing"
				? size.typing
				: phase === "typing4x"
					? size.typingThrottled
					: phase === "sourceTyping"
						? size.sourceTyping
						: phase === "sourceTyping4x"
							? size.sourceTypingThrottled
							: undefined;
		return typing?.status === "dnf" ? "DNF" : "—";
	}
	if (issue.kind !== "dnf") return issue.kind;
	return issue.limitMs
		? `DNF (> ${Math.round(issue.limitMs / 1000)} s)`
		: "DNF";
}

function metricsFor(mode: BenchMode) {
	return METRICS.filter(
		(metric) => !metric.modes || metric.modes.includes(mode),
	);
}

/** One table per mode, with one column per document size. */
export function formatTable(run: BenchRun): string {
	const modes = [...new Set(run.sizes.map(modeOf))];
	return modes
		.map((mode) => {
			const sizes = run.sizes.filter((size) => modeOf(size) === mode);
			const header = `| Metric | ${sizes.map((s) => `${sizeLabel(s.blocks)} blocks`).join(" | ")} |`;
			const rule = `| --- | ${sizes.map(() => "---:").join(" | ")} |`;
			const rows = metricsFor(mode).map((metric) => {
				const cells = sizes.map((size) => {
					const value = metric.value(size);
					return value === undefined
						? missing(size, metric.phase)
						: formatValue(value, metric.unit);
				});
				return `| ${metric.label} | ${cells.join(" | ")} |`;
			});
			const table = [header, rule, ...rows].join("\n");
			return modes.length === 1 && mode === "wysiwyg"
				? table
				: `### ${mode}\n\n${table}`;
		})
		.join("\n\n");
}

export interface Regression {
	blocks: number;
	mode: BenchMode;
	metric: string;
	baseline: string;
	current: string;
	/** current / baseline, when both have values. */
	ratio: number | null;
}

/**
 * Metrics of `current` that are worse than in `baseline` by more than
 * `tolerance` (a fraction) and more than the metric's slack, plus metrics
 * that had a value in the baseline and have none now (e.g. a new DNF).
 */
export function compareRuns(
	baseline: BenchRun,
	current: BenchRun,
	tolerance = 0.25,
): Regression[] {
	const out: Regression[] = [];
	for (const size of current.sizes) {
		const mode = modeOf(size);
		const base = baseline.sizes.find(
			(s) => s.blocks === size.blocks && modeOf(s) === mode,
		);
		if (!base) continue;
		for (const metric of metricsFor(mode)) {
			if (metric.compare === false) continue;
			const before = metric.value(base);
			if (before === undefined) continue;
			const now = metric.value(size);
			const entry = {
				blocks: size.blocks,
				mode,
				metric: metric.label,
				baseline: formatValue(before, metric.unit),
			};
			if (now === undefined) {
				out.push({
					...entry,
					current: missing(size, metric.phase),
					ratio: null,
				});
			} else if (
				now > before * (1 + tolerance) &&
				now - before > metric.slack
			) {
				out.push({
					...entry,
					current: formatValue(now, metric.unit),
					ratio: before > 0 ? Math.round((now / before) * 100) / 100 : null,
				});
			}
		}
	}
	return out;
}
