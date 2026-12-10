/**
 * Browser side of the benchmark, loaded lazily by the demo page in bench mode
 * (`?bench=<blocks>`). It generates the document, loads it with
 * `setBlocks(…, { history: false })` and publishes `window.__folioBench`: the
 * editor API, load timings, `folio-bench:*` performance marks and the probes
 * e2e/perf.spec.ts uses to measure typing and scrolling.
 */
import { flushSync } from "react-dom";
import type { Block } from "../src/model/types";
import type { FolioAPI } from "../src/options";
import { docStats, findTypingTarget, generateBlocks } from "./genDoc";
import {
	blockScroller,
	focusSourceTarget,
	modeScroller,
	revealScrollTarget,
	sourceSurface,
	surfaceReady,
} from "./surfaces";
import type {
	BenchParams,
	BenchProbes,
	FolioBench,
	KeySample,
	LoadTimings,
	ScrollSample,
} from "./types";

const PREFIX = "folio-bench:";
/** Frames closer together than this mean the main thread is free (the long-task threshold). */
const QUIET_FRAME_MS = 50;

const round1 = (n: number) => Math.round(n * 10) / 10;

function mark(name: string, startTime?: number) {
	performance.mark(
		PREFIX + name,
		startTime === undefined ? undefined : { startTime },
	);
}

/** Resolves with the time right after the next frame has been rendered. */
function afterNextFrame(): Promise<number> {
	return new Promise((resolve) => {
		requestAnimationFrame(() => {
			const channel = new MessageChannel();
			channel.port1.onmessage = () => resolve(performance.now());
			channel.port2.postMessage(null);
		});
	});
}

/**
 * Start the benchmark on a mounted editor: generate the document and load it
 * now, or when `load()` is called (`load=manual`). Runs once per page.
 */
export function startBench(editor: FolioAPI, params: BenchParams): FolioBench {
	if (window.__folioBench) return window.__folioBench;
	const ready = performance.getEntriesByName(`${PREFIX}ready`)[0];
	const bootMs = ready ? ready.startTime : performance.now();

	mark("gen-start");
	const genStart = performance.now();
	let pending: Block[] | null = generateBlocks(params);
	const genMs = performance.now() - genStart;
	mark("gen-end");

	const targetId = pending[findTypingTarget(pending)]?.id ?? null;
	const targetEl = () =>
		targetId
			? (editor.root?.querySelector<HTMLElement>(
					`[data-block-id="${targetId}"]`,
				) ?? null)
			: null;

	const load = async (): Promise<LoadTimings> => {
		const blocks = pending;
		if (!blocks) throw new Error("The document is already loaded");
		pending = null; // from here on the editor store holds the only copy
		bench.status = "loading";
		mark("load-start");
		const start = performance.now();
		editor.setBlocks(blocks, { history: false });
		const commitMs = performance.now() - start;
		mark("load-commit");
		// React renders right after the commit; wait for the first frame that
		// shows the document, then for the main thread to be free again.
		let paintedAt = 0;
		let prev = 0;
		let quietWithoutEditable = 0;
		for (;;) {
			const now = await afterNextFrame();
			if (paintedAt) {
				if (now - prev < QUIET_FRAME_MS) break;
			} else if (
				editor.root?.querySelector(".fo-editor-scroller [data-rich]")
			) {
				paintedAt = now;
				mark("paint", now);
			} else if (prev && now - prev < QUIET_FRAME_MS) {
				if (++quietWithoutEditable > 120)
					throw new Error("No editable block rendered in the first viewport");
			}
			prev = now;
		}
		mark("editable", prev);
		performance.measure(`${PREFIX}load`, { start, end: prev });
		const timings: LoadTimings = {
			bootMs: round1(bootMs),
			genMs: round1(genMs),
			commitMs: round1(commitMs),
			paintMs: round1(paintedAt - start),
			loadMs: round1(prev - start),
			openMs: round1(bootMs + prev - start),
		};
		bench.timings = timings;
		bench.status = "ready";
		return timings;
	};

	let loading: Promise<LoadTimings> | null = null;
	const bench: FolioBench = {
		params,
		editor,
		status: "generated",
		error: null,
		targetId,
		doc: docStats(pending),
		timings: null,
		load() {
			loading ??= load().catch((error: unknown) => {
				bench.status = "error";
				bench.error = String(error);
				throw error;
			});
			return loading;
		},
		marks: () =>
			performance
				.getEntriesByType("mark")
				.filter((m) => m.name.startsWith(PREFIX))
				.map((m) => ({
					name: m.name.slice(PREFIX.length),
					startTime: round1(m.startTime),
				})),
		probes: createProbes(editor, targetId, targetEl),
	};
	window.__folioBench = bench;
	if (params.autoload) bench.load().catch(() => {});
	return bench;
}

interface ScrollState {
	scroller: HTMLElement;
	top: number;
	synced?: { scroller: HTMLElement; top: number };
	start: number;
	longTasks: number[];
	longFrames: number[] | null;
	frames: number[];
	observers: Array<[PerformanceObserver, number[]]>;
	running: boolean;
}

function createProbes(
	editor: FolioAPI,
	targetId: string | null,
	targetEl: () => HTMLElement | null,
): BenchProbes {
	let keys: KeySample[] = [];
	const waiters = new Set<() => void>();
	// Capture phase on window: runs before any editor handler.
	const onKeyDown = (event: KeyboardEvent) => {
		const handled = performance.now();
		const created = Math.min(event.timeStamp, handled);
		requestAnimationFrame(() => {
			const channel = new MessageChannel();
			channel.port1.onmessage = () => {
				keys.push({
					latencyMs: round1(performance.now() - created),
					queueMs: round1(handled - created),
				});
				for (const notify of [...waiters]) notify();
			};
			channel.port2.postMessage(null);
		});
	};

	let scroll: ScrollState | null = null;

	return {
		async switchMode(mode) {
			if (mode === "split" && !editor.getSettings().syncScroll)
				editor.setSettings({ syncScroll: true });
			const start = performance.now();
			editor.setMode(mode);
			let paintedAt = 0;
			let previous = 0;
			for (;;) {
				const now = await afterNextFrame();
				if (paintedAt && now - previous < QUIET_FRAME_MS) {
					return {
						paintMs: round1(paintedAt - start),
						readyMs: round1(previous - start),
						sourceSurface: sourceSurface(editor),
					};
				}
				if (!paintedAt && surfaceReady(editor, mode)) paintedAt = now;
				previous = now;
			}
		},
		async focusTarget(target) {
			if (target === "source") return focusSourceTarget(editor, targetId);
			if (!targetId) return false;
			if (!targetEl()) {
				flushSync(() => editor.store.scrollToBlock(targetId, "center"));
				if (!targetEl()) return false;
			}
			editor.store.focus(targetId, "end");
			const active = document.activeElement;
			return Boolean(active && targetEl()?.contains(active));
		},
		revealTarget() {
			revealScrollTarget(editor, targetId);
		},
		async settle(count, timeoutMs) {
			const deadline = performance.now() + timeoutMs;
			let prev = await afterNextFrame();
			let quiet = 0;
			while (quiet < count) {
				if (performance.now() > deadline) return false;
				const now = await afterNextFrame();
				quiet = now - prev < QUIET_FRAME_MS ? quiet + 1 : 0;
				prev = now;
			}
			return true;
		},
		startKeys() {
			keys = [];
			window.addEventListener("keydown", onKeyDown, true);
		},
		waitKey(index, timeoutMs) {
			return new Promise((resolve) => {
				if (keys[index]) {
					resolve(keys[index]);
					return;
				}
				const done = (sample: KeySample | null) => {
					clearTimeout(timer);
					waiters.delete(check);
					resolve(sample);
				};
				const check = () => {
					if (keys[index]) done(keys[index]);
				};
				const timer = setTimeout(() => done(null), timeoutMs);
				waiters.add(check);
			});
		},
		stopKeys() {
			window.removeEventListener("keydown", onKeyDown, true);
			return keys;
		},
		scrollOrigin() {
			const scroller = modeScroller(editor);
			if (!scroller) return null;
			const box = scroller.getBoundingClientRect();
			if (!box.width || !box.height) return null;
			return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
		},
		startScroll() {
			const scroller = modeScroller(editor);
			if (!scroller) return false;
			const synced =
				editor.getMode() === "split" ? blockScroller(editor) : undefined;
			const types = PerformanceObserver.supportedEntryTypes;
			const state: ScrollState = {
				scroller,
				top: scroller.scrollTop,
				synced: synced
					? { scroller: synced, top: synced.scrollTop }
					: undefined,
				start: performance.now(),
				longTasks: [],
				longFrames: types.includes("long-animation-frame") ? [] : null,
				frames: [],
				observers: [],
				running: true,
			};
			const observe = (type: string, into: number[]) => {
				const observer = new PerformanceObserver((list) => {
					for (const entry of list.getEntries()) into.push(entry.duration);
				});
				observer.observe({ type });
				state.observers.push([observer, into]);
			};
			observe("longtask", state.longTasks);
			if (state.longFrames) observe("long-animation-frame", state.longFrames);
			const tick = (time: number) => {
				if (!state.running) return;
				state.frames.push(time);
				requestAnimationFrame(tick);
			};
			requestAnimationFrame(tick);
			scroll = state;
			return true;
		},
		stopScroll(): ScrollSample {
			const state = scroll;
			if (!state) throw new Error("Call startScroll() first");
			scroll = null;
			state.running = false;
			for (const [observer, into] of state.observers) {
				for (const entry of observer.takeRecords()) into.push(entry.duration);
				observer.disconnect();
			}
			const { frames } = state;
			return {
				durationMs: round1(performance.now() - state.start),
				scrolledPx: Math.round(state.scroller.scrollTop - state.top),
				syncedPx: state.synced
					? Math.round(state.synced.scroller.scrollTop - state.synced.top)
					: undefined,
				longTasks: state.longTasks.map(round1),
				longFrames: state.longFrames?.map(round1) ?? null,
				frameIntervals: frames.slice(1).map((t, i) => round1(t - frames[i])),
			};
		},
	};
}
