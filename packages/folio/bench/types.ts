/**
 * Shapes shared by the benchmark pieces: the bench page's `window.__folioBench`
 * handle (bench/page.ts), the Playwright suite (e2e/perf.spec.ts) and the
 * result files in bench/results/.
 */
import type { FolioAPI } from "../src/options";
import type { BenchLocale, DocStats } from "./genDoc";

/** Bench page URL options: `?bench=<blocks>&seed=<n>&locale=<zh|en|mixed>&load=manual`. */
export interface BenchParams {
	blocks: number;
	seed: number;
	locale: BenchLocale;
	/** Load the document as soon as the editor is ready; `false` (`load=manual`) waits for `load()`. */
	autoload: boolean;
}

/** Opening the generated document, in milliseconds. */
export interface LoadTimings {
	/** Navigation start → editor mounted (with an empty document). */
	bootMs: number;
	/** Generating the document: benchmark overhead, not editor cost. */
	genMs: number;
	/** The `setBlocks()` call itself (store commit; React renders right after it). */
	commitMs: number;
	/** `setBlocks()` → first frame with the document rendered. */
	paintMs: number;
	/** `setBlocks()` → the main thread is free again (frames < 50 ms apart): editable. */
	loadMs: number;
	/** `bootMs + loadMs`: open-to-editable estimate for a saved document of this size. */
	openMs: number;
}

export interface KeySample {
	/** keydown event → end of the next rendered frame. */
	latencyMs: number;
	/** keydown event → start of its first handler (time waiting in the input queue). */
	queueMs: number;
}

/** Raw measurements of one scroll gesture, collected in the page. */
export interface ScrollSample {
	durationMs: number;
	scrolledPx: number;
	/** Durations of the long tasks (> 50 ms) observed during the gesture. */
	longTasks: number[];
	/** Durations of long animation frames, or null where the API is missing. */
	longFrames: number[] | null;
	/** Gaps between consecutive animation frames. */
	frameIntervals: number[];
}

/** Measurement helpers that run inside the bench page. */
export interface BenchProbes {
	/** Put the caret at the end of the typing target; false if it is not mounted. */
	focusTarget(): boolean;
	/** Scroll the typing target to the top of the editor viewport. */
	revealTarget(): boolean;
	/** Resolve once `count` consecutive frames came less than 50 ms apart (false on timeout). */
	settle(count: number, timeoutMs: number): Promise<boolean>;
	/** Start recording keydown → next-frame latency. */
	startKeys(): void;
	/** The `index`-th key sample, once recorded; null after `timeoutMs`. */
	waitKey(index: number, timeoutMs: number): Promise<KeySample | null>;
	stopKeys(): KeySample[];
	/** Start observing long tasks and frames; false if there is no editor scroller. */
	startScroll(): boolean;
	stopScroll(): ScrollSample;
}

/** `window.__folioBench`, set by the demo page in bench mode. */
export interface FolioBench {
	readonly params: BenchParams;
	/** The editor API (the same object `onReady` and the React ref receive). */
	readonly editor: FolioAPI;
	status: "generated" | "loading" | "ready" | "error";
	error: string | null;
	/** Paragraph near the middle of the document: where the typing test types. */
	targetId: string | null;
	doc: DocStats;
	timings: LoadTimings | null;
	/** Load the generated document; resolves once it is editable. Idempotent. */
	load(): Promise<LoadTimings>;
	/** The `folio-bench:*` performance marks, without the prefix. */
	marks(): Array<{ name: string; startTime: number }>;
	probes: BenchProbes;
}

declare global {
	interface Window {
		__folioBench?: FolioBench;
	}
}

/* ------------------------------------------------------------------ */
/* Result files                                                        */
/* ------------------------------------------------------------------ */

export interface Summary {
	n: number;
	min: number;
	p50: number;
	p95: number;
	max: number;
	mean: number;
}

export type PhaseName =
	| "boot"
	| "load"
	| "memory"
	| "typing"
	| "typing4x"
	| "scroll";

/** A phase that did not produce a result. */
export interface PhaseIssue {
	phase: PhaseName;
	/** `dnf`: exceeded its time limit or crashed the page; `skipped`: not attempted. */
	kind: "dnf" | "skipped" | "error";
	message: string;
	limitMs?: number;
}

export interface TypingResult {
	/** `dnf` when a key was still unprocessed at the time limit (samples are the keys before it). */
	status: "ok" | "dnf";
	cpuThrottle: number;
	requested: number;
	intervalMs: number;
	latency: Summary | null;
	queue: Summary | null;
	/** Every latency sample, in typing order. */
	samplesMs?: number[];
}

export interface ScrollResult {
	requestedPx: number;
	scrolledPx: number;
	speedPxPerS: number;
	durationMs: number;
	longTasks: { count: number; maxMs: number; totalMs: number };
	longAnimationFrames: { count: number; maxMs: number } | null;
	frames: { count: number; fps: number; p95Ms: number; maxMs: number };
}

export interface MemoryResult {
	/** V8 heap after GC, editor mounted and document generated but not loaded. */
	heapBeforeLoadMB: number;
	/** V8 heap after GC, document loaded ("JS heap after load"). */
	heapAfterLoadMB: number;
	/** Blink (DOM) heap after load, where the browser reports it. */
	domHeapMB: number | null;
	domNodes: number;
	jsEventListeners: number;
}

export interface SizeResult {
	blocks: number;
	/** `dnf` if any phase did not finish; `error` if the benchmark itself failed. */
	status: "ok" | "dnf" | "error";
	issues: PhaseIssue[];
	/** Machine load average (1, 5, 15 min) when the size started: a noise hint. */
	loadavg: number[];
	elapsedMs: number;
	doc?: DocStats & { markdownChars: number };
	load?: LoadTimings;
	/** Extra page loads needed after a phase hung the page. */
	reloads?: LoadTimings[];
	memory?: MemoryResult;
	typing?: TypingResult;
	typingThrottled?: TypingResult;
	scroll?: ScrollResult;
}

export interface BenchRun {
	schema: 1;
	label: string;
	/** Local date of the run, YYYY-MM-DD. */
	date: string;
	startedAt: string;
	finishedAt: string | null;
	git: { commit: string; branch: string; dirty: boolean } | null;
	environment: {
		os: string;
		cpu: string;
		cores: number;
		memoryGB: number;
		node: string;
		browser: string;
		headless: boolean;
		playwright: string;
		viewport: { width: number; height: number };
		build: string;
	};
	params: {
		seed: number;
		locale: BenchLocale;
		keys: number;
		throttledKeys: number;
		keyIntervalMs: number;
		cpuThrottle: number;
		scrollPx: number;
		scrollSpeedPxPerS: number;
	};
	sizes: SizeResult[];
}
