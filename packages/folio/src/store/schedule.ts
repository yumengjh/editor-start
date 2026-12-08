/**
 * Scheduling helpers for work that must not run on every keystroke:
 * derived views (status bar, outline) and autosave run in idle time.
 */

type IdleHandle = number;
interface IdleGlobals {
	requestIdleCallback?(
		callback: () => void,
		options?: { timeout: number },
	): IdleHandle;
	cancelIdleCallback?(handle: IdleHandle): void;
}

/**
 * Run `fn` when the browser is idle, or after `timeout` ms at the latest.
 * Falls back to a zero-delay timer where `requestIdleCallback` is missing.
 * Returns a function that cancels the call.
 */
export function whenIdle(fn: () => void, timeout = 1000): () => void {
	const g = globalThis as IdleGlobals;
	if (typeof g.requestIdleCallback === "function") {
		const handle = g.requestIdleCallback(fn, { timeout });
		return () => g.cancelIdleCallback?.(handle);
	}
	const handle = setTimeout(fn, 0);
	return () => clearTimeout(handle);
}

/** A deferred task. */
export interface Scheduled {
	/** Ask for a run; calls made while one is pending are merged into it. */
	schedule(): void;
	/** Run now if a run is pending. */
	flush(): void;
	/** Drop the pending run. */
	cancel(): void;
	/** Whether a run is pending. */
	readonly pending: boolean;
}

function deferred(
	fn: () => void,
	delay: (now: number) => number,
	restart: boolean,
	timeout: number,
): Scheduled & { ran(now: number): void } {
	let timer: ReturnType<typeof setTimeout> | undefined;
	let cancelIdle: (() => void) | undefined;
	let pending = false;
	const clear = () => {
		if (timer !== undefined) clearTimeout(timer);
		cancelIdle?.();
		timer = undefined;
		cancelIdle = undefined;
	};
	const task = {
		ran(_now: number) {},
		run() {
			clear();
			pending = false;
			task.ran(Date.now());
			fn();
		},
		schedule() {
			if (pending && !restart) return;
			clear();
			pending = true;
			timer = setTimeout(() => {
				timer = undefined;
				cancelIdle = whenIdle(task.run, timeout);
			}, delay(Date.now()));
		},
		flush() {
			if (pending) task.run();
		},
		cancel() {
			clear();
			pending = false;
		},
		get pending() {
			return pending;
		},
	};
	return task;
}

/**
 * Run `fn` in idle time at most once every `interval` ms. The first request
 * after a quiet period runs at the next idle moment; requests made while a
 * run is pending are merged into it.
 */
export function idleThrottle(
	fn: () => void,
	interval = 500,
	timeout = 1000,
): Scheduled {
	let last = Number.NEGATIVE_INFINITY;
	const task = deferred(
		fn,
		(now) => Math.max(0, last + interval - now),
		false,
		timeout,
	);
	task.ran = (now) => {
		last = now;
	};
	return task;
}

/**
 * Run `fn` in idle time once requests have stopped for `delay` ms; each new
 * request restarts the wait.
 */
export function idleDebounce(
	fn: () => void,
	delay = 500,
	timeout = 2000,
): Scheduled {
	return deferred(fn, () => delay, true, timeout);
}
