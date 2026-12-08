import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { idleDebounce, idleThrottle, whenIdle } from "./schedule";

beforeEach(() => {
	vi.useFakeTimers();
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe("whenIdle", () => {
	it("falls back to a timer without requestIdleCallback", () => {
		const fn = vi.fn();
		whenIdle(fn);
		expect(fn).not.toHaveBeenCalled();
		vi.advanceTimersByTime(0);
		expect(fn).toHaveBeenCalledTimes(1);
		const cancelled = vi.fn();
		whenIdle(cancelled)();
		vi.advanceTimersByTime(10);
		expect(cancelled).not.toHaveBeenCalled();
	});

	it("uses requestIdleCallback with a timeout when available", () => {
		const callbacks = new Map<number, () => void>();
		let next = 0;
		const request = vi.fn((cb: () => void) => {
			callbacks.set(++next, cb);
			return next;
		});
		const cancel = vi.fn((handle: number) => callbacks.delete(handle));
		vi.stubGlobal("requestIdleCallback", request);
		vi.stubGlobal("cancelIdleCallback", cancel);
		const fn = vi.fn();
		whenIdle(fn, 1500);
		expect(request).toHaveBeenCalledWith(fn, { timeout: 1500 });
		for (const cb of callbacks.values()) cb();
		expect(fn).toHaveBeenCalledTimes(1);
		whenIdle(fn)();
		expect(cancel).toHaveBeenCalledWith(2);
	});
});

describe("idleThrottle", () => {
	// Fake timers delay a zero-delay timer set while timers run by 1 ms, so
	// the idle fallback runs 1 ms after the wait ends.
	it("runs once per interval and merges the requests in between", () => {
		const fn = vi.fn();
		const task = idleThrottle(fn, 500);
		task.schedule();
		task.schedule();
		expect(task.pending).toBe(true);
		vi.advanceTimersByTime(1);
		expect(fn).toHaveBeenCalledTimes(1);
		expect(task.pending).toBe(false);
		// Ten requests over 400 ms: the next run waits for the interval (t = 501).
		for (let i = 0; i < 10; i++) {
			task.schedule();
			vi.advanceTimersByTime(40);
		}
		vi.advanceTimersByTime(98);
		expect(fn).toHaveBeenCalledTimes(1);
		vi.advanceTimersByTime(4);
		expect(fn).toHaveBeenCalledTimes(2);
		vi.advanceTimersByTime(1000);
		expect(fn).toHaveBeenCalledTimes(2);
	});

	it("flushes and cancels a pending run", () => {
		const fn = vi.fn();
		const task = idleThrottle(fn, 500);
		task.flush();
		expect(fn).not.toHaveBeenCalled();
		task.schedule();
		task.flush();
		expect(fn).toHaveBeenCalledTimes(1);
		task.schedule();
		task.cancel();
		vi.advanceTimersByTime(2000);
		expect(fn).toHaveBeenCalledTimes(1);
	});
});

describe("idleDebounce", () => {
	it("waits until the requests stop", () => {
		const fn = vi.fn();
		const task = idleDebounce(fn, 300);
		for (let i = 0; i < 5; i++) {
			task.schedule();
			vi.advanceTimersByTime(200);
		}
		// The last request was at t = 800: the wait ends at 1100.
		vi.advanceTimersByTime(99);
		expect(fn).not.toHaveBeenCalled();
		vi.advanceTimersByTime(2);
		expect(fn).toHaveBeenCalledTimes(1);
		task.schedule();
		task.flush();
		expect(fn).toHaveBeenCalledTimes(2);
		vi.advanceTimersByTime(1000);
		expect(fn).toHaveBeenCalledTimes(2);
	});
});
