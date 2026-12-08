import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	type AutoVersionClock,
	createAutoVersionRunner,
	type VersionSource,
} from "./autoRunner";
import { MemoryKV } from "./kv";
import {
	StoredVersionStore,
	type VersionSnapshot,
	type VersionStore,
} from "./versionStore";

const MINUTE = 60_000;
const DOC_ID = "doc";

const clock: AutoVersionClock = {
	now: () => Date.now(),
	setTimer(callback, delay) {
		const timer = setTimeout(callback, delay);
		return () => clearTimeout(timer);
	},
};

function snapshotFor(text: string): VersionSnapshot {
	return {
		blocks: [
			{ id: "block", type: "paragraph", props: {}, content: [{ text }] },
		],
		frontier: Uint8Array.of(text.length),
		contributors: ["editor"],
	};
}

function setup() {
	let current = snapshotFor("initial");
	const listeners = new Set<() => void>();
	const source = {
		snapshot: vi.fn(() => current),
		subscribe(onEdit) {
			listeners.add(onEdit);
			return () => listeners.delete(onEdit);
		},
	} satisfies VersionSource;
	const store = new StoredVersionStore(new MemoryKV(), {
		capture: () => source.snapshot(),
		now: clock.now,
	});
	const create = vi.fn<VersionStore["create"]>((...args) =>
		store.create(...args),
	);
	const runner = createAutoVersionRunner({
		docId: DOC_ID,
		source,
		store: { create },
		clock,
	});
	return {
		runner,
		source,
		store,
		create,
		listeners,
		edit(text: string) {
			current = snapshotFor(text);
			for (const notify of listeners) notify();
			return current;
		},
		triggers: () => create.mock.calls.map(([, info]) => info.trigger),
	};
}

function pause() {
	let resume!: () => void;
	const untilResumed = new Promise<void>((resolve) => {
		resume = resolve;
	});
	return { untilResumed, resume };
}

describe("automatic version runner", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it("saves after five minutes of idle and reads the snapshot only at save time", async () => {
		const { runner, edit, source, create, store, triggers } = setup();
		edit("first edit");
		await vi.advanceTimersByTimeAsync(3 * MINUTE);
		const latest = edit("second edit");
		await vi.advanceTimersByTimeAsync(5 * MINUTE - 1);
		expect(source.snapshot).not.toHaveBeenCalled();
		expect(create).not.toHaveBeenCalled();

		await vi.advanceTimersByTimeAsync(1);
		expect(triggers()).toEqual(["idle"]);
		await runner.pageHidden();
		expect(create).toHaveBeenCalledWith(
			DOC_ID,
			{ kind: "auto", trigger: "idle" },
			latest,
		);
		expect(source.snapshot).toHaveBeenCalledTimes(1);
		const [version] = await store.list(DOC_ID);
		expect(version.frontier).toEqual(latest.frontier);
		expect(version.contributors).toEqual(latest.contributors);

		await vi.advanceTimersByTimeAsync(30 * MINUTE);
		expect(create).toHaveBeenCalledTimes(1);
	});

	it("saves every thirty minutes during continuous editing", async () => {
		const { runner, edit, triggers } = setup();
		edit("edit 0");
		for (let minute = 2; minute <= 60; minute += 2) {
			await vi.advanceTimersByTimeAsync(2 * MINUTE - 1);
			expect(triggers()).toHaveLength(minute <= 30 ? 0 : 1);
			await vi.advanceTimersByTimeAsync(1);
			if (minute % 30 === 0) {
				expect(triggers()).toHaveLength(minute / 30);
				await runner.pageHidden();
			}
			edit(`edit ${minute}`);
		}
		expect(triggers()).toEqual(["interval", "interval"]);
	});

	it("unsubscribes and clears an idle timer on disposal", async () => {
		const { runner, edit, source, listeners } = setup();
		edit("pending");
		runner.dispose();
		expect(listeners.size).toBe(0);
		edit("after disposal");
		await vi.advanceTimersByTimeAsync(30 * MINUTE);
		expect(source.snapshot).not.toHaveBeenCalled();
	});

	it("saves before import, restore, and operations beyond the bulk thresholds", async () => {
		const { runner, edit, triggers } = setup();
		await runner.beforeOperation({ kind: "import" });
		edit("pre-restore");
		await runner.beforeOperation({ kind: "restore" });
		edit("pre-replace");
		await runner.beforeOperation({ kind: "replace", matches: 1000 });
		await runner.beforeOperation({ kind: "paste", blocks: 200 });
		await runner.beforeOperation({ kind: "source-sync", blocks: 200 });
		expect(triggers()).toEqual(["before-import", "before-restore"]);

		await runner.beforeOperation({ kind: "replace", matches: 1001 });
		edit("pre-paste");
		await runner.beforeOperation({ kind: "paste", blocks: 201 });
		edit("pre-sync");
		await runner.beforeOperation({ kind: "source-sync", blocks: 201 });
		expect(triggers()).toEqual([
			"before-import",
			"before-restore",
			"before-bulk",
			"before-bulk",
			"before-bulk",
		]);
	});

	it("lets the store deduplicate unchanged roots and marks the revision saved", async () => {
		const { runner, edit, create, store, triggers } = setup();
		await runner.pageHidden();
		expect(create).not.toHaveBeenCalled();
		edit("saved text");
		await runner.pageHidden();
		const [original] = await store.list(DOC_ID);
		edit("changed text");
		edit("saved text");
		await runner.pageHidden();
		expect(triggers()).toEqual(["session-end", "session-end"]);
		expect(await store.list(DOC_ID)).toEqual([original]);

		await runner.pageHidden();
		await runner.beforeOperation({ kind: "restore" });
		await vi.advanceTimersByTimeAsync(30 * MINUTE);
		expect(create).toHaveBeenCalledTimes(2);
	});

	it("coalesces idle, hidden, and before requests for the same in-flight revision", async () => {
		const { runner, edit, store, create, triggers } = setup();
		const gate = pause();
		create.mockImplementationOnce(async (...args) => {
			await gate.untilResumed;
			return store.create(...args);
		});
		edit("pending");
		await vi.advanceTimersByTimeAsync(5 * MINUTE);
		const hidden = runner.pageHidden();
		const before = runner.beforeOperation({ kind: "import" });
		expect(triggers()).toEqual(["idle"]);

		gate.resume();
		await Promise.all([hidden, before]);
		expect(create).toHaveBeenCalledTimes(1);
		expect(await store.list(DOC_ID)).toHaveLength(1);
	});

	it("keeps an edit made during a save dirty and awaits it at a later safe point", async () => {
		const { runner, edit, create, store, triggers } = setup();
		const gate = pause();
		create.mockImplementationOnce(async (...args) => {
			await gate.untilResumed;
			return store.create(...args);
		});
		const first = edit("first");
		const hidden = runner.pageHidden();
		await Promise.resolve();
		const latest = edit("latest");
		const before = runner.beforeOperation({ kind: "restore" });
		expect(triggers()).toEqual(["session-end"]);

		gate.resume();
		await Promise.all([hidden, before]);
		expect(triggers()).toEqual(["session-end", "before-restore"]);
		expect(create.mock.calls.map(([, , snapshot]) => snapshot)).toEqual([
			first,
			latest,
		]);
		expect(await store.list(DOC_ID)).toHaveLength(2);
	});

	it("retries background failures with a delay and rejects a failed safe point", async () => {
		const { runner, edit, create, triggers } = setup();
		const failure = new Error("write failed");
		create.mockRejectedValueOnce(failure);
		edit("pending");
		await vi.advanceTimersByTimeAsync(5 * MINUTE);
		await vi.advanceTimersByTimeAsync(5 * MINUTE - 1);
		expect(triggers()).toEqual(["idle"]);

		create.mockRejectedValueOnce(failure);
		await vi.advanceTimersByTimeAsync(1);
		expect(triggers()).toEqual(["idle", "idle"]);
		create.mockRejectedValueOnce(failure);
		await expect(runner.pageHidden()).resolves.toBeUndefined();
		create.mockRejectedValueOnce(failure);
		await expect(runner.beforeOperation({ kind: "import" })).rejects.toBe(
			failure,
		);
		await runner.beforeOperation({ kind: "import" });
		await vi.advanceTimersByTimeAsync(5 * MINUTE);
		expect(triggers()).toEqual([
			"idle",
			"idle",
			"session-end",
			"before-import",
			"before-import",
		]);
	});

	it("cancels a scheduled or queued save upon disposal", async () => {
		const { runner, edit, create, listeners } = setup();
		edit("pending");
		const hidden = runner.pageHidden();
		runner.dispose();
		runner.dispose();
		await hidden;
		await vi.advanceTimersByTimeAsync(30 * MINUTE);
		expect(listeners.size).toBe(0);
		expect(create).not.toHaveBeenCalled();
	});

	it("allows an in-flight write to settle without saving more or releasing a safe point after disposal", async () => {
		const { runner, edit, create, store } = setup();
		const gate = pause();
		create.mockImplementationOnce(async (...args) => {
			await gate.untilResumed;
			return store.create(...args);
		});
		edit("first");
		const hidden = runner.pageHidden();
		await Promise.resolve();
		edit("pending");
		const before = expect(
			runner.beforeOperation({ kind: "import" }),
		).rejects.toThrow("disposed");
		runner.dispose();
		gate.resume();
		await Promise.all([hidden, before]);
		await vi.advanceTimersByTimeAsync(30 * MINUTE);
		expect(create).toHaveBeenCalledTimes(1);
		expect(await store.list(DOC_ID)).toHaveLength(1);
	});
});
