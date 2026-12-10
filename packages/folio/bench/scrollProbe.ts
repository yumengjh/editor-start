import type { RendererScroller, ScrollSample } from "./types";

// Keep this self-contained so Playwright can also evaluate it in the renderer page.
export function startScrollProbe(
	target: Element | RendererScroller,
	synced?: Element,
): () => ScrollSample {
	const scroller =
		target === "self"
			? document.querySelector('.folio-view[data-scroller="self"]')
			: target === "window"
				? document.scrollingElement
				: target;
	if (!scroller) throw new Error(`The ${target} scroller is missing`);

	const round1 = (n: number) => Math.round(n * 10) / 10;
	const top = scroller.scrollTop;
	const syncedTop = synced?.scrollTop ?? 0;
	const start = performance.now();
	const longTasks: number[] = [];
	const longFrames: number[] | null =
		PerformanceObserver.supportedEntryTypes.includes("long-animation-frame")
			? []
			: null;
	const frames: number[] = [];
	const observers: Array<[PerformanceObserver, number[]]> = [];
	const observe = (type: string, into: number[]) => {
		const observer = new PerformanceObserver((list) => {
			for (const entry of list.getEntries()) into.push(entry.duration);
		});
		observer.observe({ type });
		observers.push([observer, into]);
	};
	observe("longtask", longTasks);
	if (longFrames) observe("long-animation-frame", longFrames);

	const tick = (time: number) => {
		frames.push(time);
		frame = requestAnimationFrame(tick);
	};
	let frame = requestAnimationFrame(tick);

	return () => {
		cancelAnimationFrame(frame);
		for (const [observer, into] of observers) {
			for (const entry of observer.takeRecords()) into.push(entry.duration);
			observer.disconnect();
		}
		return {
			durationMs: round1(performance.now() - start),
			scrolledPx: Math.round(scroller.scrollTop - top),
			syncedPx: synced ? Math.round(synced.scrollTop - syncedTop) : undefined,
			longTasks: longTasks.map(round1),
			longFrames: longFrames?.map(round1) ?? null,
			frameIntervals: frames.slice(1).map((t, i) => round1(t - frames[i])),
		};
	};
}
