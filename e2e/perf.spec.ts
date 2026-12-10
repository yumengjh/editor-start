/**
 * Large-document performance benchmark (design doc: 测试策略 and 设计指标).
 *
 * Runs only with playwright.perf.config.ts, against a production build:
 *
 *   pnpm bench                                     build, then measure
 *   BENCH_LABEL=baseline pnpm bench                name the result file
 *   playwright test -c playwright.perf.config.ts   measure the current build
 *
 * For each size (BENCH_SIZES) and mode (BENCH_MODES, default wysiwyg), load
 * the same document from a fresh WYSIWYG context. Measure the switch, heap,
 * DOM and scrolling, plus typing in each available editing surface at 1× and
 * 4× CPU slowdown. A phase that exceeds its time limit is recorded as "dnf".
 * Results go to
 * bench/results/<date>-<label>.json; regressions against the newest
 * *-baseline.json there (or BENCH_BASELINE) are printed as warnings.
 *
 * BENCH_RENDERER=1 measures the vanilla renderer in self and window scrollers
 * at each BENCH_SIZES size and writes <date>-<label>-renderer.json.
 */
import { execSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	statSync,
	writeFileSync,
} from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	type Browser,
	type BrowserContext,
	type CDPSession,
	expect,
	type Page,
	test,
} from "@playwright/test";
import type { BenchLocale } from "../packages/folio/bench/genDoc";
import {
	compareRuns,
	formatTable,
	formatValue,
	modeOf,
	sizeLabel,
	summarize,
	summarizeScroll,
} from "../packages/folio/bench/report";
import { startScrollProbe } from "../packages/folio/bench/scrollProbe";
import {
	type BenchMode,
	type BenchRun,
	type KeySample,
	type LoadTimings,
	type MemoryResult,
	type PhaseIssue,
	type PhaseName,
	RENDERER_SCROLLERS,
	type RendererBenchRun,
	type RendererScroller,
	type RendererSizeResult,
	type ScrollResult,
	type SizeResult,
	type TypingResult,
	type TypingTarget,
} from "../packages/folio/bench/types";

const PERF = Boolean(process.env.FOLIO_PERF);
const env = process.env;
const RENDERER = env.BENCH_RENDERER === "1";

const positive = (value: string | undefined, fallback: number) => {
	const n = Number(value);
	return value && Number.isFinite(n) && n > 0 ? n : fallback;
};

const SIZES = (env.BENCH_SIZES ?? "1000,10000,100000")
	.split(",")
	.map((s) => Number(s.trim()))
	.filter((n) => Number.isSafeInteger(n) && n > 0);
const modes = (RENDERER ? "wysiwyg" : (env.BENCH_MODES ?? "wysiwyg"))
	.split(",")
	.map((mode) => mode.trim());
if (!modes.every((mode): mode is BenchMode =>
	mode === "wysiwyg" || mode === "source" || mode === "split" || mode === "preview"))
	throw new Error("BENCH_MODES must contain wysiwyg, source, split or preview");
const MODES = [...new Set(modes)];
const SEED = Number.isSafeInteger(Number(env.BENCH_SEED))
	? Number(env.BENCH_SEED || 1)
	: 1;
const LOCALE: BenchLocale =
	env.BENCH_LOCALE === "zh" || env.BENCH_LOCALE === "en"
		? env.BENCH_LOCALE
		: "mixed";
const LABEL = (env.BENCH_LABEL || "local").replace(/[^\w.-]+/g, "-");
const KEYS = Math.round(positive(env.BENCH_KEYS, 60));
const THROTTLED_KEYS = Math.round(positive(env.BENCH_THROTTLED_KEYS, 30));
/** One key every 100 ms (a fast typist), or as fast as the editor keeps up. */
const KEY_INTERVAL_MS = 100;
const CPU_THROTTLE = 4;
const SCROLL_PX = 10_000;
const SCROLL_SPEED = 2500;
const LIMIT_SCALE = positive(env.BENCH_LIMIT_SCALE, 1);
/** Lowercase letters and spaces only: no Markdown shortcut can trigger. */
const TYPED =
	"the quick brown fox jumps over the lazy dog and keeps on typing ";

const RESULTS = new URL("../bench/results/", import.meta.url);

/** Hard time limit of each phase, in ms; a phase past its limit is "dnf". */
function limitsFor(blocks: number): Record<PhaseName, number> {
	const big = blocks > 20_000;
	const base: Record<PhaseName, number> = {
		boot: big ? 120_000 : 60_000, // page load + document generation
		load: big ? 300_000 : 120_000,
		switch: big ? 300_000 : 120_000,
		memory: 120_000,
		typing: 120_000, // keys are sent during the first half
		typing4x: 120_000,
		sourceTyping: 120_000,
		sourceTyping4x: 120_000,
		scroll: 120_000,
	};
	for (const phase of Object.keys(base) as PhaseName[])
		base[phase] *= LIMIT_SCALE;
	return base;
}

/** Room for every phase plus one reload after a phase hung the page. */
function testTimeout(blocks: number) {
	const l = limitsFor(blocks);
	const sum = Object.values(l).reduce((a, b) => a + b, 0);
	return sum + l.boot + l.load + l.switch + 120_000;
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

class PhaseTimeout extends Error {}

/** Run `task`, rejecting with PhaseTimeout after `ms` (the task may hang on a busy page). */
async function within<T>(ms: number, task: () => Promise<T>): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const running = task();
	running.catch(() => {}); // may still be pending when its page is closed
	const timeout = new Promise<never>((_, reject) => {
		timer = setTimeout(
			() => reject(new PhaseTimeout(`exceeded ${Math.round(ms / 1000)} s`)),
			ms,
		);
	});
	try {
		return await Promise.race([running, timeout]);
	} finally {
		clearTimeout(timer);
	}
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const mb = (bytes: number) => Math.round((bytes / 2 ** 20) * 10) / 10;
const round1 = (n: number) => Math.round(n * 10) / 10;

function sh(command: string): string | null {
	try {
		return execSync(command, {
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		}).trim();
	} catch {
		return null;
	}
}

function localDate(d = new Date()) {
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

interface Session {
	context: BrowserContext;
	page: Page;
	cdp: CDPSession;
	crashed: boolean;
}

function newBenchContext(browser: Browser) {
	const use = test.info().project.use;
	return browser.newContext({
		baseURL: use.baseURL,
		viewport: use.viewport ?? { width: 1280, height: 720 },
		deviceScaleFactor: use.deviceScaleFactor ?? 1,
		userAgent: use.userAgent,
	});
}

/** Wait until `frames` consecutive frames came less than 50 ms apart. */
async function settle(page: Page, frames = 10) {
	const quiet = await page.evaluate(
		(count) => window.__folioBench?.probes.settle(count, 30_000),
		frames,
	);
	if (!quiet) throw new PhaseTimeout("the page did not settle");
}

/** V8 heap usage right after a full garbage collection. */
async function heapUsage(cdp: CDPSession) {
	await cdp.send("HeapProfiler.collectGarbage");
	return cdp.send("Runtime.getHeapUsage");
}

/* ------------------------------------------------------------------ */
/* Phases                                                              */
/* ------------------------------------------------------------------ */

/** Opening the bench page failed in `phase`; the session is already closed. */
class OpenError extends Error {
	constructor(
		readonly phase: PhaseName,
		readonly reason: unknown,
		readonly crashed: boolean,
	) {
		super(reason instanceof Error ? reason.message : String(reason));
	}
}

/**
 * Open the bench page in a fresh context and load the document. With
 * `withHeap`, also report the heap before loading (editor mounted, document
 * generated but not yet handed to the editor).
 */
async function openSession(
	browser: Browser,
	blocks: number,
	limits: Record<PhaseName, number>,
	withHeap: boolean,
): Promise<{
	session: Session;
	load: LoadTimings;
	heapBeforeMB: number | null;
}> {
	const context = await newBenchContext(browser);
	const page = await context.newPage();
	const session: Session = {
		context,
		page,
		cdp: await context.newCDPSession(page),
		crashed: false,
	};
	page.on("crash", () => {
		session.crashed = true;
	});
	let phase: PhaseName = "boot";
	try {
		const url = `/?bench=${blocks}&seed=${SEED}&locale=${LOCALE}&load=manual`;
		await within(limits.boot, async () => {
			await page.goto(url, { timeout: 0 });
			await page.waitForFunction(
				() => window.__folioBench?.status === "generated",
				null,
				{ timeout: 0, polling: 100 },
			);
		});
		const heapBeforeMB = withHeap
			? mb((await heapUsage(session.cdp)).usedSize)
			: null;
		phase = "load";
		const load = await within(limits.load, () =>
			page.evaluate(() => window.__folioBench?.load()),
		);
		if (!load) throw new Error("window.__folioBench is missing");
		return { session, load, heapBeforeMB };
	} catch (error) {
		const crashed = session.crashed;
		await closeSession(session);
		throw new OpenError(phase, error, crashed);
	}
}

async function measureMemory(
	session: Session,
	heapBeforeLoadMB: number,
): Promise<MemoryResult> {
	await settle(session.page);
	const heap = await heapUsage(session.cdp);
	await session.cdp.send("Performance.enable");
	const { metrics } = await session.cdp.send("Performance.getMetrics");
	const metric = (name: string) =>
		metrics.find((m) => m.name === name)?.value ?? 0;
	return {
		heapBeforeLoadMB,
		heapAfterLoadMB: mb(heap.usedSize),
		domHeapMB: heap.embedderHeapUsedSize ? mb(heap.embedderHeapUsedSize) : null,
		domNodes: metric("Nodes"),
		jsEventListeners: metric("JSEventListeners"),
	};
}

/**
 * Type `keys` characters at the end of the target paragraph, one every
 * KEY_INTERVAL_MS (or as soon as the previous one is on screen). Keys are
 * sent during the first half of `limitMs`; a key still unprocessed at the
 * limit makes the result "dnf", keeping the samples before it.
 */
async function measureTyping(
	session: Session,
	target: TypingTarget,
	keys: number,
	cpuThrottle: number,
	limitMs: number,
): Promise<TypingResult> {
	const { page, cdp } = session;
	const focused = await page.evaluate((target) =>
		window.__folioBench?.probes.focusTarget(target), target,
	);
	if (!focused) throw new Error(`Could not focus the ${target} typing target`);
	await settle(page);
	if (cpuThrottle !== 1)
		await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpuThrottle });
	const samples: KeySample[] = [];
	let status: TypingResult["status"] = "ok";
	const start = Date.now();
	try {
		await page.evaluate(() => window.__folioBench?.probes.startKeys());
		for (let i = 0; i < keys && Date.now() - start < limitMs / 2; i++) {
			const keyStart = Date.now();
			const left = limitMs - (keyStart - start);
			const sample = await within(left, async () => {
				await page.keyboard.press(TYPED[i % TYPED.length]);
				return page.evaluate(
					([index, ms]) => window.__folioBench?.probes.waitKey(index, ms),
					[i, left] as const,
				);
			}).catch((error) => {
				if (error instanceof PhaseTimeout) return null;
				throw error;
			});
			if (!sample) {
				status = "dnf";
				break;
			}
			samples.push(sample);
			const wait = KEY_INTERVAL_MS - (Date.now() - keyStart);
			if (wait > 0) await sleep(wait);
		}
		if (samples.length === 0) status = "dnf";
		if (status === "ok")
			await page.evaluate(() => window.__folioBench?.probes.stopKeys());
	} finally {
		if (cpuThrottle !== 1 && status === "ok")
			await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
	}
	const latencies = samples.map((s) => s.latencyMs);
	return {
		status,
		cpuThrottle,
		requested: keys,
		intervalMs: KEY_INTERVAL_MS,
		latency: summarize(latencies),
		queue: summarize(samples.map((s) => s.queueMs)),
		samplesMs: latencies,
	};
}

/** The typed characters must have reached the editor's model, in the target block. */
async function checkTyped(session: Session, typed: number) {
	const text = await session.page.evaluate(() => {
		const bench = window.__folioBench;
		const block = bench?.targetId
			? bench.editor.store.get(bench.targetId)
			: undefined;
		return (block?.content ?? []).map((run) => run.text).join("");
	});
	const expected = TYPED.repeat(Math.ceil(typed / TYPED.length)).slice(0, typed);
	expect(text.replace(/ /g, " ").endsWith(expected), "typed suffix in the target block").toBe(true);
}

async function measureScroll(session: Session): Promise<ScrollResult> {
	const { page, cdp } = session;
	const origin = await page.evaluate(() => window.__folioBench?.probes.scrollOrigin());
	if (!origin) throw new Error("The mode scroller is not visible");
	const { x, y } = origin;
	// Claim the source pane as the split scroll driver before positioning it.
	await page.mouse.move(x, y);
	await page.evaluate(() => window.__folioBench?.probes.revealTarget());
	await settle(page);
	const started = await page.evaluate(() => window.__folioBench?.probes.startScroll());
	if (!started) throw new Error("Could not start the scroll probe");
	try {
		// Chrome's own scroll benchmark input: a continuous wheel gesture.
		await cdp.send("Input.synthesizeScrollGesture", {
			x,
			y,
			yDistance: -SCROLL_PX,
			speed: SCROLL_SPEED,
			gestureSourceType: "mouse",
		});
	} catch {
		await page.mouse.move(x, y);
		for (let moved = 0; moved < SCROLL_PX; moved += 100) {
			await page.mouse.wheel(0, 100);
			await sleep((100 / SCROLL_SPEED) * 1000);
		}
	}
	await sleep(500); // let work triggered by the last scroll events show up
	const sample = await page.evaluate(() =>
		window.__folioBench?.probes.stopScroll(),
	);
	if (!sample) throw new Error("window.__folioBench is missing");
	if (sample.scrolledPx <= 0) throw new Error("The scroll gesture did not move the active pane");
	if (sample.syncedPx !== undefined && sample.syncedPx <= 0)
		throw new Error("The split editor pane did not follow the source pane downward");
	return summarizeScroll(sample, SCROLL_PX, SCROLL_SPEED);
}

async function loadRenderer(
	page: Page,
	blocks: number,
	scroller: RendererScroller,
) {
	const url = `/render?mode=vanilla&doc=bench&blocks=${blocks}&scroller=${scroller}`;
	const response = await page.goto(url, {
		waitUntil: "domcontentloaded",
		timeout: 0,
	});
	if (!response?.ok())
		throw new Error(
			`${url} returned HTTP ${response?.status() ?? "no response"}`,
		);
	const ready = await page.waitForFunction(
		() => {
			const state = (window as Window & {
				__folioView?: {
					status: string;
					blocks: number;
					firstScreenMs: number | null;
				};
			}).__folioView;
			return state?.status === "ready" && {
				blocks: state.blocks,
				firstScreenMs: state.firstScreenMs,
			};
		},
		undefined,
		{ timeout: 0, polling: 100 },
	);
	const state = await ready.jsonValue();
	await ready.dispose();
	if (!state || state.blocks !== blocks)
		throw new Error(
			`The renderer reported ${state ? state.blocks : "no"} blocks, expected ${blocks}`,
		);
	const timing = state.firstScreenMs;
	if (timing === null || !Number.isFinite(timing) || timing <= 0)
		throw new Error(
			`The renderer reported an invalid first-screen time (${timing})`,
		);
	return round1(timing);
}

async function measureRendererMemory(page: Page, cdp: CDPSession) {
	// Wait for 10 quiet frames after the first screen, then collect the V8 heap.
	await page.evaluate(() => new Promise<void>((resolve) => {
		let quiet = 0;
		let previous = performance.now();
		const tick = (now: number) => {
			quiet = now - previous < 50 ? quiet + 1 : 0;
			previous = now;
			if (quiet === 10) resolve();
			else requestAnimationFrame(tick);
		};
		requestAnimationFrame(tick);
	}));
	const heap = await heapUsage(cdp);
	await cdp.send("Performance.enable");
	const { metrics } = await cdp.send("Performance.getMetrics");
	const domNodes = metrics.find(({ name }) => name === "Nodes")?.value;
	if (!domNodes) throw new Error("Chromium did not report the DOM node count");
	return { heapAfterLoadMB: mb(heap.usedSize), domNodes };
}

async function measureRendererScroll(page: Page, scroller: RendererScroller) {
	const view = await page.locator(`.folio-view[data-scroller="${scroller}"]`).boundingBox();
	const viewport = page.viewportSize();
	if (!view || !viewport) throw new Error(`The ${scroller} renderer is not visible`);
	const left = Math.max(0, view.x);
	const top = Math.max(0, view.y);
	const right = Math.min(viewport.width, view.x + view.width);
	const bottom = Math.min(viewport.height, view.y + view.height);
	if (right <= left || bottom <= top)
		throw new Error(`The ${scroller} renderer does not intersect the viewport`);
	await page.mouse.move((left + right) / 2, (top + bottom) / 2);
	const probe = await page.evaluateHandle(startScrollProbe, scroller);
	const step = 100;
	for (let moved = 0; moved < SCROLL_PX; moved += step) {
		await page.mouse.wheel(0, step);
		await sleep((step / SCROLL_SPEED) * 1000);
	}
	await sleep(500); // include work triggered by the last wheel input
	const sample = await probe.evaluate((stop) => stop());
	await probe.dispose();
	if (sample.scrolledPx <= 0)
		throw new Error(
			`Wheel input did not move the ${scroller} scroller (${sample.scrolledPx} px)`,
		);
	if (!sample.frameIntervals.length)
		throw new Error("Wheel input produced fewer than two sampled animation frames");
	return summarizeScroll(sample, SCROLL_PX, SCROLL_SPEED);
}

/* ------------------------------------------------------------------ */
/* One document size                                                   */
/* ------------------------------------------------------------------ */

function issueOf(
	phase: PhaseName,
	error: unknown,
	limits: Record<PhaseName, number>,
	crashed: boolean,
): PhaseIssue {
	if (error instanceof PhaseTimeout)
		return {
			phase,
			kind: "dnf",
			message: `did not finish within ${Math.round(limits[phase] / 1000)} s`,
			limitMs: limits[phase],
		};
	if (crashed) return { phase, kind: "dnf", message: "the page crashed" };
	return {
		phase,
		kind: "error",
		message: error instanceof Error ? error.message : String(error),
	};
}

async function closeSession(session: Session | null) {
	if (session)
		await within(30_000, () => session.context.close()).catch(() => {});
}

async function measureSize(
	browser: Browser,
	blocks: number,
	mode: BenchMode,
): Promise<SizeResult> {
	const limits = limitsFor(blocks);
	const started = Date.now();
	const result: SizeResult = {
		blocks,
		mode,
		status: "ok",
		issues: [],
		loadavg: os.loadavg().map((n) => Math.round(n * 100) / 100),
		elapsedMs: 0,
	};
	const state: {
		session: Session | null;
		opens: number;
		heapBefore: number | null;
	} = {
		session: null,
		opens: 0,
		heapBefore: null,
	};
	const skip = (phase: PhaseName, message: string) =>
		result.issues.push({ phase, kind: "skipped", message });

	/** A page with the document loaded; reopens once after a phase hung the page. */
	const ready = async (): Promise<Session | null> => {
		if (state.session) return state.session;
		if (state.opens >= 2) return null;
		state.opens++;
		const first = state.opens === 1;
		try {
			const opened = await openSession(browser, blocks, limits, first);
			if (first) {
				result.load = opened.load;
				state.heapBefore = opened.heapBeforeMB;
			} else {
				result.reloads = [...(result.reloads ?? []), opened.load];
			}
			state.session = opened.session;
			if (first) {
				const doc = await within(limits.load, () => opened.session.page.evaluate((mode) => {
					const bench = window.__folioBench;
					if (!bench) return undefined;
					return mode === "wysiwyg" ? { ...bench.doc, markdownChars: bench.editor.getMarkdown().length } : bench.doc;
				}, mode));
				if (doc) result.doc = doc;
			}
			if (mode !== "wysiwyg") {
				try {
					const switched = await within(limits.switch, () => opened.session.page.evaluate((mode) => window.__folioBench?.probes.switchMode(mode), mode));
					if (!switched) throw new Error("window.__folioBench is missing");
					if (first) result.switch = switched;
				} catch (error) {
					await fail("switch", error);
					state.opens = 2;
					return null;
				}
			}
			return opened.session;
		} catch (error) {
			if (!(error instanceof OpenError)) throw error;
			result.issues.push(
				issueOf(error.phase, error.reason, limits, error.crashed),
			);
			state.opens = 2; // a document that did not open won't open the second time
			return null;
		}
	};

	/** Record why `phase` failed; its page may be hung, so close it. */
	const fail = async (phase: PhaseName, error: unknown) => {
		result.issues.push(
			issueOf(phase, error, limits, Boolean(state.session?.crashed)),
		);
		await closeSession(state.session);
		state.session = null;
	};

	try {
		await ready();
		const phases: PhaseName[] = ["memory"];
		// A hung editor must not hide the scroll result for the new modes.
		if (mode !== "wysiwyg") phases.push("scroll");
		if (mode === "source" || mode === "split") phases.push("sourceTyping", "sourceTyping4x");
		if (mode === "wysiwyg" || mode === "split") phases.push("typing", "typing4x");
		if (mode === "wysiwyg") phases.push("scroll");
		for (const phase of phases) {
			if (phase === "memory" && state.heapBefore === null) {
				skip(phase, "the document did not open");
				continue;
			}
			const source = phase === "sourceTyping" || phase === "sourceTyping4x";
			const throttled = phase === "typing4x" || phase === "sourceTyping4x";
			if (throttled) {
				const normal = source ? result.sourceTyping : result.typing;
				const p50 = normal?.latency?.p50;
				if (normal?.status !== "ok" || p50 === undefined) {
					skip(phase, "the unthrottled typing test did not finish");
					continue;
				}
				if (p50 * CPU_THROTTLE > limits[phase] / 2) {
					skip(
						phase,
						`unthrottled keys already take ${formatValue(p50, "ms")} (p50)`,
					);
					continue;
				}
			}
			const s = await ready();
			if (!s) {
				if (!result.issues.some((i) => i.phase === phase))
					skip(phase, "the document did not open");
				continue;
			}
			try {
				if (phase === "memory") {
					const before = state.heapBefore ?? 0;
					result.memory = await within(limits.memory, () =>
						measureMemory(s, before),
					);
				} else if (phase === "scroll") {
					result.scroll = await within(limits.scroll, () => measureScroll(s));
				} else {
					const typing = await within(limits[phase] + 30_000, () =>
						measureTyping(
							s,
							source ? "source" : "blocks",
							throttled ? THROTTLED_KEYS : KEYS,
							throttled ? CPU_THROTTLE : 1,
							limits[phase],
						),
					);
					if (source && throttled) result.sourceTypingThrottled = typing;
					else if (source) result.sourceTyping = typing;
					else if (throttled) result.typingThrottled = typing;
					else result.typing = typing;
					if (typing.status === "dnf") {
						await fail(phase, new PhaseTimeout("a key did not finish"));
						continue;
					}
					await within(limits[phase], () => checkTyped(s, typing.latency?.n ?? 0));
				}
			} catch (error) {
				await fail(phase, error);
			}
		}
		// Bench mode must never write to localStorage (it would overwrite a saved document).
		const last = state.session;
		if (last) {
			const stored = await within(10_000, () =>
				last.page.evaluate(() => window.localStorage.length),
			).catch(() => null);
			if (stored)
				result.issues.push({
					phase: "load",
					kind: "error",
					message: `bench mode wrote ${stored} localStorage entries`,
				});
		}
	} finally {
		await closeSession(state.session);
		result.elapsedMs = Date.now() - started;
		result.status = result.issues.some((i) => i.kind === "error")
			? "error"
			: result.issues.some((i) => i.kind === "dnf")
				? "dnf"
				: "ok";
	}
	return result;
}

async function measureRenderer(
	browser: Browser,
	blocks: number,
	scroller: RendererScroller,
): Promise<RendererSizeResult> {
	const limits = limitsFor(blocks);
	const started = Date.now();
	const result: RendererSizeResult = {
		blocks,
		scroller,
		status: "ok",
		issues: [],
		loadavg: os.loadavg().map((n) => Math.round(n * 100) / 100),
		elapsedMs: 0,
	};
	let context: BrowserContext | null = null;
	let phase: PhaseName = "boot";
	let crashed = false;
	try {
		context = await newBenchContext(browser);
		const page = await context.newPage();
		page.on("crash", () => {
			crashed = true;
		});
		result.firstScreenMs = await within(limits.boot, () => {
			const pageError = page.waitForEvent("pageerror", { timeout: 0 }).then((error) => {
				throw error;
			});
			return Promise.race([loadRenderer(page, blocks, scroller), pageError]);
		});
		phase = "memory";
		try {
			result.memory = await within(limits.memory, async () => {
				const cdp = await page.context().newCDPSession(page);
				return measureRendererMemory(page, cdp);
			});
		} catch (error) {
			if (crashed || error instanceof PhaseTimeout) throw error;
			result.issues.push(issueOf(phase, error, limits, crashed));
		}
		phase = "scroll";
		result.scroll = await within(limits.scroll, () =>
			measureRendererScroll(page, scroller),
		);
	} catch (error) {
		result.issues.push(issueOf(phase, error, limits, crashed));
	} finally {
		const opened = context;
		if (opened) await within(30_000, () => opened.close()).catch(() => {});
		result.elapsedMs = Date.now() - started;
		if (result.issues.some(({ kind }) => kind === "error")) result.status = "error";
		else if (result.issues.some(({ kind }) => kind === "dnf")) result.status = "dnf";
	}
	return result;
}

/* ------------------------------------------------------------------ */
/* Run                                                                 */
/* ------------------------------------------------------------------ */

function environment(browser: Browser): BenchRun["environment"] {
	const use = test.info().project.use;
	const mac = sh("sw_vers -productVersion");
	const server = fileURLToPath(
		new URL("../.output/server/index.mjs", import.meta.url),
	);
	const built = existsSync(server) ? statSync(server).mtime.toISOString() : "?";
	const playwright = JSON.parse(
		readFileSync(
			new URL("../node_modules/@playwright/test/package.json", import.meta.url),
			"utf8",
		),
	) as { version: string };
	return {
		os: mac
			? `macOS ${mac} (${os.arch()})`
			: `${os.type()} ${os.release()} (${os.arch()})`,
		cpu: os.cpus()[0]?.model ?? "unknown",
		cores: os.cpus().length,
		memoryGB: Math.round(os.totalmem() / 2 ** 30),
		node: process.version,
		browser: `${browser.browserType().name()} ${browser.version()}`,
		headless: use.headless !== false,
		playwright: playwright.version,
		viewport: use.viewport ?? { width: 1280, height: 720 },
		build: `production: vite build, served by node .output/server/index.mjs (built ${built})`,
	};
}

/** Load a tiny bench page once, so the first measured size doesn't pay for a cold server. */
async function warmUp(browser: Browser) {
	const context = await browser.newContext({
		baseURL: test.info().project.use.baseURL,
	});
	try {
		const page = await context.newPage();
		await page.goto("/?bench=10&load=manual");
		await page.waitForFunction(
			() => window.__folioBench?.status === "generated",
			null,
			{ polling: 100 },
		);
	} finally {
		await context.close();
	}
}

function gitInfo(): BenchRun["git"] {
	const commit = sh("git rev-parse HEAD");
	if (!commit) return null;
	return {
		commit,
		branch: sh("git rev-parse --abbrev-ref HEAD") ?? "",
		dirty: Boolean(sh("git status --porcelain -- . ':(exclude)bench/results'")),
	};
}

function save(run: BenchRun | RendererBenchRun, file: URL) {
	mkdirSync(RESULTS, { recursive: true });
	writeFileSync(file, `${JSON.stringify(run, null, "\t")}\n`);
}

/** Explicit baseline, or the newest saved baseline sharing a measured mode. */
function findBaseline(out: URL): BenchRun | null {
	const readRun = (file: string) => JSON.parse(readFileSync(file, "utf8")) as BenchRun;
	if (env.BENCH_BASELINE)
		return existsSync(env.BENCH_BASELINE) ? readRun(env.BENCH_BASELINE) : null;
	const dir = fileURLToPath(RESULTS);
	if (!existsSync(dir)) return null;
	const outPath = fileURLToPath(out);
	for (const name of readdirSync(dir).sort().reverse()) {
		if (!name.endsWith("-baseline.json")) continue;
		const file = join(dir, name);
		if (file === outPath) continue;
		const run = readRun(file);
		if (run.sizes.some((size) => MODES.includes(modeOf(size)))) return run;
	}
	return null;
}

function describeSize(r: SizeResult) {
	const parts = [`${sizeLabel(r.blocks)} blocks ${r.mode ?? "wysiwyg"}: ${r.status}`];
	if (r.load)
		parts.push(
			`open ${formatValue(r.load.openMs, "ms")} (load ${formatValue(r.load.loadMs, "ms")})`,
		);
	if (r.switch)
		parts.push(`switch ${formatValue(r.switch.readyMs, "ms")}${r.switch.sourceSurface ? ` (${r.switch.sourceSurface})` : ""}`);
	if (r.memory)
		parts.push(
			`heap ${r.memory.heapAfterLoadMB} MB, ${r.memory.domNodes} nodes`,
		);
	for (const [surface, t] of [["blocks", r.typing], ["blocks", r.typingThrottled], ["source", r.sourceTyping], ["source", r.sourceTypingThrottled]] as const) {
		if (t?.latency)
			parts.push(
				`${surface} keys${t.cpuThrottle > 1 ? ` ${t.cpuThrottle}×` : ""} p50 ${formatValue(t.latency.p50, "ms")} p95 ${formatValue(t.latency.p95, "ms")} (n=${t.latency.n}${t.status === "dnf" ? ", dnf" : ""})`,
			);
	}
	if (r.scroll)
		parts.push(
			`scroll ${r.scroll.longTasks.count} long tasks, max ${formatValue(r.scroll.longTasks.maxMs, "ms")}, ${r.scroll.frames.fps} fps`,
		);
	for (const issue of r.issues)
		parts.push(`[${issue.phase} ${issue.kind}: ${issue.message}]`);
	return parts.join(" · ");
}

if (!RENDERER) test.describe("large-document performance", () => {
	test.skip(
		() => !PERF,
		"Run with: playwright test -c playwright.perf.config.ts",
	);
	test.describe.configure({ mode: "serial" });

	const out = new URL(`${localDate()}-${LABEL}.json`, RESULTS);
	let run: BenchRun | null = null;

	test.beforeAll(async ({ browser }) => {
		if (!PERF) return;
		await warmUp(browser);
		run = {
			schema: 1,
			label: LABEL,
			date: localDate(),
			startedAt: new Date().toISOString(),
			finishedAt: null,
			git: gitInfo(),
			environment: environment(browser),
			params: {
				seed: SEED,
				locale: LOCALE,
				keys: KEYS,
				throttledKeys: THROTTLED_KEYS,
				keyIntervalMs: KEY_INTERVAL_MS,
				cpuThrottle: CPU_THROTTLE,
				scrollPx: SCROLL_PX,
				scrollSpeedPxPerS: SCROLL_SPEED,
				modes: MODES,
			},
			sizes: [],
		};
	});

	for (const blocks of SIZES) {
		for (const mode of MODES) {
			test(`${sizeLabel(blocks)} blocks ${mode}`, async ({ browser }) => {
				test.setTimeout(testTimeout(blocks));
				if (!run) throw new Error("The run was not initialized");
				const result = await measureSize(browser, blocks, mode);
				run.sizes.push(result);
				save(run, out);
				console.log(describeSize(result));
				expect(
					result.issues.filter((i) => i.kind === "error"),
					"benchmark errors",
				).toEqual([]);
			});
		}
	}

	test.afterAll(() => {
		if (!run) return;
		run.finishedAt = new Date().toISOString();
		save(run, out);
		console.log(`\n${formatTable(run)}\n\nResults: ${fileURLToPath(out)}`);
		const baseline = findBaseline(out);
		if (!baseline) return;
		const regressions = compareRuns(baseline, run);
		const against = `${baseline.label} (${baseline.date}, ${baseline.git?.commit.slice(0, 7) ?? "?"})`;
		if (!regressions.length) {
			console.log(`No regressions against ${against}.`);
			return;
		}
		console.warn(`Possible regressions against ${against} (tolerance 25%):`);
		for (const r of regressions)
			console.warn(
				`  ${r.mode} · ${sizeLabel(r.blocks)} · ${r.metric}: ${r.baseline} → ${r.current}${r.ratio ? ` (×${r.ratio})` : ""}`,
			);
	});
});

if (RENDERER) test.describe("renderer performance", () => {
	test.skip(
		() => !PERF,
		"Run with: playwright test -c playwright.perf.config.ts",
	);
	test.describe.configure({ mode: "serial" });

	const out = new URL(`${localDate()}-${LABEL}-renderer.json`, RESULTS);
	let run: RendererBenchRun | null = null;

	test.beforeAll(({ browser }) => {
		run = {
			schema: 1,
			kind: "renderer",
			label: LABEL,
			date: localDate(),
			startedAt: new Date().toISOString(),
			finishedAt: null,
			git: gitInfo(),
			environment: environment(browser),
			params: {
				mode: "vanilla",
				scrollers: RENDERER_SCROLLERS,
				scrollPx: SCROLL_PX,
				scrollSpeedPxPerS: SCROLL_SPEED,
			},
			sizes: [],
		};
	});

	for (const blocks of SIZES) {
		for (const scroller of RENDERER_SCROLLERS) {
			test(`${sizeLabel(blocks)} blocks ${scroller}`, async ({ browser }) => {
				const { boot, memory, scroll } = limitsFor(blocks);
				test.setTimeout(boot + memory + scroll + 60_000);
				if (!run) throw new Error("The renderer run was not initialized");
				const result = await measureRenderer(browser, blocks, scroller);
				run.sizes.push(result);
				save(run, out);
				const parts = [`${sizeLabel(blocks)} blocks ${scroller}: ${result.status}`];
				if (result.firstScreenMs !== undefined)
					parts.push(
						`first screen ${formatValue(result.firstScreenMs, "ms")}`,
					);
				if (result.memory)
					parts.push(
						`heap ${result.memory.heapAfterLoadMB} MB, ${result.memory.domNodes} nodes`,
					);
				if (result.scroll)
					parts.push(
						`wheel ${result.scroll.scrolledPx} px, ${result.scroll.longTasks.count} long tasks, ${result.scroll.frames.fps} fps`,
					);
				for (const issue of result.issues)
					parts.push(`[${issue.phase} ${issue.kind}: ${issue.message}]`);
				console.log(parts.join(" · "));
			});
		}
	}

	test.afterAll(() => {
		if (!run) return;
		run.finishedAt = new Date().toISOString();
		save(run, out);
		console.log(`\nResults: ${fileURLToPath(out)}`);
		// Fail after saving every case, so an early failure cannot skip later sizes.
		const failures = run.sizes.flatMap(({ blocks, scroller, issues }) =>
			issues.map((issue) => ({ blocks, scroller, ...issue })),
		);
		expect(failures, "renderer benchmark failures").toEqual([]);
	});
});
