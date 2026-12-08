import {
	type AutoVersionEvent,
	type AutoVersionTrigger,
	advanceAutoVersion,
	initialAutoVersionState,
} from "../autoPolicy";
import type { VersionSnapshot, VersionStore } from "./versionStore";

// Match the reducer's idle and interval thresholds when scheduling its next tick.
const IDLE_MS = 5 * 60_000;
const INTERVAL_MS = 30 * 60_000;
// Manifest roots are hexadecimal. This marker represents an unverified revision.
const PENDING_ROOT = "\0pending";

type BeforeEvent = Extract<AutoVersionEvent, { kind: "before" }>;

/** Supplies a document's current version data and synchronous change notifications. */
export interface VersionSource {
	/** The returned blocks and metadata stay unchanged when later edits arrive. */
	snapshot(): VersionSnapshot;
	subscribe(onEdit: () => void): () => void;
}

export interface AutoVersionClock {
	now(): number;
	/** Schedule a one-shot timer and return its cancellation function. */
	setTimer(callback: () => void, delay: number): () => void;
}

export interface AutoVersionRunnerOptions {
	docId: string;
	source: VersionSource;
	store: Pick<VersionStore, "create">;
	clock?: AutoVersionClock;
}

export interface AutoVersionRunner {
	/** Await the safe point before mutating the document. Persistence failures reject. */
	beforeOperation(operation: BeforeEvent["operation"]): Promise<void>;
	/** Try to save edits present when the page became hidden. */
	pageHidden(): Promise<void>;
	/** Unsubscribe and cancel timers. A persistence call already underway can finish. */
	dispose(): void;
}

const systemClock: AutoVersionClock = {
	now: () => Date.now(),
	setTimer(callback, delay) {
		const timer = setTimeout(callback, delay);
		return () => clearTimeout(timer);
	},
};

/** Start one document's automatic version policy until the runner is disposed. */
export function createAutoVersionRunner({
	docId,
	source,
	store,
	clock = systemClock,
}: AutoVersionRunnerOptions): AutoVersionRunner {
	let state = initialAutoVersionState();
	let revision = 0;
	let savedRevision = -1;
	let retryAt = -Infinity;
	let disposed = false;
	let inFlight: Promise<void> | undefined;
	let timer: { at: number; cancel: () => void } | undefined;

	function cancelTimer(): void {
		timer?.cancel();
		timer = undefined;
	}

	function schedule(): void {
		if (disposed || inFlight || state.dirtySince === null) return;
		const at = Math.max(
			retryAt,
			Math.min(state.editedAt + IDLE_MS, state.dirtySince + INTERVAL_MS),
		);
		if (timer?.at === at) return;
		cancelTimer();
		timer = {
			at,
			cancel: clock.setTimer(tick, Math.max(0, at - clock.now())),
		};
	}

	function tick(): void {
		timer = undefined;
		if (disposed) return;
		const { trigger } = advanceAutoVersion(state, {
			kind: "tick",
			root: PENDING_ROOT,
			now: clock.now(),
		});
		if (trigger) void save(trigger).catch(() => undefined);
		else schedule();
	}

	function save(trigger: AutoVersionTrigger): Promise<void> {
		if (inFlight) return inFlight;
		cancelTimer();
		// Register the shared promise before calling the injected source or store.
		inFlight = Promise.resolve()
			.then(async () => {
				if (disposed) throw new Error("Automatic version runner is disposed");
				const savingRevision = revision;
				const version = await store.create(
					docId,
					{ kind: "auto", trigger },
					source.snapshot(),
				);
				savedRevision = savingRevision;
				state = advanceAutoVersion(state, {
					kind: "saved",
					root: version.root,
					currentRoot:
						revision === savingRevision ? version.root : PENDING_ROOT,
					now: clock.now(),
				}).state;
				retryAt = -Infinity;
			})
			.catch((error: unknown) => {
				// Explicit requests can try again immediately. Delay expired timer work.
				retryAt = clock.now() + IDLE_MS;
				throw error;
			})
			.finally(() => {
				inFlight = undefined;
				schedule();
			});
		return inFlight;
	}

	const unsubscribe = source.subscribe(() => {
		if (disposed) return;
		revision += 1;
		state = advanceAutoVersion(state, {
			kind: "edit",
			root: PENDING_ROOT,
			now: clock.now(),
		}).state;
		schedule();
	});

	return {
		async beforeOperation(operation) {
			while (!disposed) {
				const now = clock.now();
				// The initial snapshot may never have been versioned. Check it at the
				// first safe point and let the store deduplicate an existing root.
				const policyState =
					savedRevision === -1 && state.dirtySince === null
						? advanceAutoVersion(state, {
								kind: "edit",
								root: PENDING_ROOT,
								now,
							}).state
						: state;
				const { trigger } = advanceAutoVersion(policyState, {
					kind: "before",
					operation,
					root: PENDING_ROOT,
					now,
				});
				if (!trigger) return;
				await save(trigger);
			}
			throw new Error("Automatic version runner is disposed");
		},
		async pageHidden() {
			const requestedRevision = revision;
			while (!disposed && savedRevision < requestedRevision) {
				const { trigger } = advanceAutoVersion(state, {
					kind: "hidden",
					root: PENDING_ROOT,
					now: clock.now(),
				});
				if (!trigger) return;
				try {
					await save(trigger);
				} catch {
					return;
				}
			}
		},
		dispose() {
			if (disposed) return;
			disposed = true;
			cancelTimer();
			unsubscribe();
		},
	};
}
