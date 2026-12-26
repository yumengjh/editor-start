export interface Job {
	id: string;
	blocks: readonly string[] | "all";
	where: "card" | "side";
	run(signal: AbortSignal): Promise<void>;
}

export type JobState =
	| { id: string; state: "waiting"; after: string | null }
	| { id: string; state: "running" };

interface Item {
	job: Job;
	controller?: AbortController;
}

// The scheduler has no document from which to enumerate a whole-document card.
class AllBlocks extends Set<string> {
	has() {
		return true;
	}
}

export function createSchedule({ most = 3 }: { most?: number } = {}) {
	const limit = Math.min(3, Math.max(1, Math.floor(most)));
	const jobs = new Map<string, Item>();
	const listeners = new Set<() => void>();
	let states: readonly JobState[] = [];

	async function start(job: Job, signal: AbortSignal) {
		try {
			if (!signal.aborted) await job.run(signal);
		} catch {
			// The caller records the failure. Other jobs can still run.
		} finally {
			jobs.delete(job.id);
			update();
		}
	}

	function update() {
		let free = limit;
		for (const item of jobs.values()) if (item.controller) free--;
		const next: JobState[] = [];
		const ready: Item[] = [];
		const owner = new Map<string, string>();
		let side: string | null = null;
		let all: string | null = null;
		let lastBlockJob: string | null = null;
		for (const item of jobs.values()) {
			const { id, where, blocks } = item.job;
			let after = where === "side" ? side : null;
			if (where === "side") side = id;
			// Waiting jobs also reserve their place on every block they need.
			if (blocks !== "all") {
				after ??= all;
				for (const block of blocks) after ??= owner.get(block) ?? null;
				for (const block of blocks) owner.set(block, id);
				if (blocks.length) lastBlockJob = id;
			} else if (where === "card") {
				after = lastBlockJob;
				all = id;
				lastBlockJob = id;
			}
			if (!item.controller && after === null && free > 0) {
				free--;
				item.controller = new AbortController();
				ready.push(item);
			}
			next.push(
				item.controller
					? { id, state: "running" }
					: { id, state: "waiting", after },
			);
		}
		states = next;
		// Publish all reservations before a job can call back into the schedule.
		for (const item of ready)
			if (item.controller) void start(item.job, item.controller.signal);
		for (const listener of listeners) listener();
	}

	function held(except?: string): ReadonlySet<string> {
		const blocks = new Set<string>();
		for (const { job, controller } of jobs.values()) {
			if (!controller || job.where !== "card" || job.id === except) continue;
			if (job.blocks === "all") return new AllBlocks();
			for (const block of job.blocks) blocks.add(block);
		}
		return blocks;
	}

	return {
		add(job: Job) {
			if (jobs.has(job.id)) throw new Error("Duplicate job id");
			jobs.set(job.id, { job });
			update();
		},
		/** It may do more than it began with. What works there already goes on. */
		widen(id: string, blocks: readonly string[]) {
			const item = jobs.get(id);
			if (!item || item.job.blocks === "all") return;
			item.job = {
				...item.job,
				blocks: [...new Set([...item.job.blocks, ...blocks])],
			};
			update();
		},
		stop(id: string) {
			const item = jobs.get(id);
			// Keep the reservation until an aborted job has actually returned.
			if (item?.controller) item.controller.abort();
			else if (jobs.delete(id)) update();
		},
		stopAll() {
			const running: AbortController[] = [];
			const size = jobs.size;
			for (const [id, item] of jobs) {
				if (item.controller) running.push(item.controller);
				else jobs.delete(id);
			}
			if (jobs.size !== size) update();
			for (const controller of running) controller.abort();
		},
		states: () => states,
		subscribe(listener: () => void) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		held,
	};
}
