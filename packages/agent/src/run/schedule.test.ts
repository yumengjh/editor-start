import { describe, expect, it } from "vitest";
import { createSchedule, type Job } from "./schedule";

function queue(most?: number) {
	const schedule = createSchedule({ most });
	const running = new Map<
		string,
		{ signal: AbortSignal; finish: () => void }
	>();
	const changes: string[] = [];
	function add(
		id: string,
		blocks: Job["blocks"],
		where: Job["where"] = "card",
	) {
		schedule.add({
			id,
			blocks,
			where,
			run: (signal) =>
				new Promise<void>((resolve) => {
					running.set(id, {
						signal,
						finish() {
							// A late model reply must not produce a proposal after stop.
							if (!signal.aborted) changes.push(id);
							running.delete(id);
							resolve();
						},
					});
				}),
		});
	}
	return { ...schedule, add, running, changes };
}

describe("schedule", () => {
	it("reserves both blocks for a waiting job but lets unrelated work pass", async () => {
		const q = queue();
		q.add("a", ["x"]);
		q.add("b", ["x", "y"]);
		q.add("c", ["y"]);
		q.add("d", ["z"]);
		expect(q.states()).toEqual([
			{ id: "a", state: "running" },
			{ id: "b", state: "waiting", after: "a" },
			{ id: "c", state: "waiting", after: "b" },
			{ id: "d", state: "running" },
		]);
		expect([...q.held("a")]).toEqual(["z"]);
		q.running.get("a")?.finish();
		await Promise.resolve();
		expect([...q.running.keys()]).toEqual(["d", "b"]);
		q.running.get("b")?.finish();
		await Promise.resolve();
		expect([...q.running.keys()]).toEqual(["d", "c"]);
	});

	it("shares capacity with one side job, yielding only the active cards", () => {
		const q = queue();
		q.add("a", ["x"]);
		q.add("s", "all", "side");
		q.add("t", "all", "side");
		q.add("b", ["y"]);
		q.add("c", ["z"]);
		expect([...q.held()]).toEqual(["x", "y"]);
		expect(q.states()[2]).toEqual({ id: "t", state: "waiting", after: "s" });
		expect(q.states()[4]).toEqual({ id: "c", state: "waiting", after: null });
	});

	it("removes a waiter immediately and holds a stopped card until it exits", async () => {
		const q = queue(2);
		q.add("a", ["x"]);
		q.add("b", ["x", "y"]);
		q.add("c", ["y"]);
		q.add("d", ["x"]);
		q.stop("b");
		q.stop("a");
		expect(q.running.get("a")?.signal.aborted).toBe(true);
		expect([...q.running.keys()]).toEqual(["a", "c"]);
		q.running.get("a")?.finish();
		await Promise.resolve();
		expect([...q.running.keys()]).toEqual(["c", "d"]);
		expect(q.changes).toEqual([]);
	});

	it("keeps stable snapshots and releases slots on throws and rejections", async () => {
		const q = createSchedule({ most: 1 });
		let calls = 0;
		const unsubscribe = q.subscribe(() => calls++);
		const job: Job = {
			id: "a",
			where: "card",
			blocks: ["x"],
			run: () => Promise.reject(new Error()),
		};
		q.add(job);
		const first = q.states();
		q.stop("missing");
		expect(q.states()).toBe(first);
		expect(calls).toBe(1);
		unsubscribe();
		q.add({
			...job,
			id: "b",
			run() {
				throw new Error();
			},
		});
		let started = false;
		q.add({
			...job,
			id: "c",
			async run() {
				started = true;
			},
		});
		await Promise.resolve();
		expect(started).toBe(true);
		await Promise.resolve();
		expect(q.states()).toEqual([]);
		expect(first).toEqual([{ id: "a", state: "running" }]);
		expect(calls).toBe(1);
	});

	it("reserves a whole-document card and serializes targeted side edits", async () => {
		const q = queue();
		q.add("a", "all");
		q.add("b", ["x"], "side");
		q.add("c", ["x"]);
		expect(q.held().has("x")).toBe(true);
		expect([...q.running.keys()]).toEqual(["a"]);
		q.running.get("a")?.finish();
		await Promise.resolve();
		expect([...q.running.keys()]).toEqual(["b"]);
		expect(q.held().has("x")).toBe(false);
	});

	it("keeps rules 5 and 9 through late replies and stops (seed 8173)", async () => {
		let seed = 8173;
		function random(n: number) {
			seed = (seed * 16807) % 2147483647;
			return seed % n;
		}
		const q = queue();
		const stopped = new Set<string>();
		const targets = new Map<string, string[]>();
		const verify = () => {
			const ids = [...q.running.keys()];
			expect(ids.length).toBeLessThanOrEqual(3);
			expect(ids.filter((id) => !targets.has(id)).length).toBeLessThanOrEqual(
				1,
			);
			const blocks = ids.flatMap((id) => targets.get(id) ?? []);
			expect(new Set(blocks).size).toBe(blocks.length);
			expect(q.held()).toEqual(new Set(blocks));
			for (const [id, job] of q.running)
				expect(job.signal.aborted).toBe(stopped.has(id));
		};
		for (let i = 0; i < 500; i++) {
			const action = random(12);
			const states = q.states();
			if (action < 6 || !states.length) {
				const id = String(i);
				if (!random(5)) q.add(id, "all", "side");
				else {
					const blocks = [...new Set([String(random(7)), String(random(7))])];
					targets.set(id, blocks);
					q.add(id, blocks);
				}
			} else if (action === 6) {
				for (const { id } of states) stopped.add(id);
				q.stopAll();
				expect(q.states().every((s) => s.state === "running")).toBe(true);
			} else if (action < 9) {
				const { id } = states[random(states.length)];
				stopped.add(id);
				q.stop(id);
			} else {
				[...q.running.values()][random(q.running.size)].finish();
				await Promise.resolve();
			}
			verify();
		}
		while (q.running.size) {
			[...q.running.values()][0].finish();
			await Promise.resolve();
			verify();
		}
		expect(q.states()).toEqual([]);
		expect(q.changes.filter((id) => stopped.has(id))).toEqual([]);
	});
});
