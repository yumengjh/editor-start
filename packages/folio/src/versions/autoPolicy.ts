const IDLE_MS = 5 * 60_000;
const INTERVAL_MS = 30 * 60_000;

export type AutoVersionTrigger =
	| "idle"
	| "interval"
	| "before-import"
	| "before-restore"
	| "before-bulk"
	| "session-end";

type DangerousOperation =
	| { kind: "import" | "restore" }
	| { kind: "replace"; matches: number }
	| { kind: "paste" | "source-sync"; blocks: number };

export type AutoVersionState =
	| {
			readonly savedRoot: string | null;
			readonly dirtySince: null;
			readonly editedAt: null;
	  }
	| {
			readonly savedRoot: string | null;
			readonly dirtySince: number;
			readonly editedAt: number;
	  };

export type AutoVersionEvent = { now: number; root: string } & (
	| { kind: "edit" | "tick" | "hidden" }
	| { kind: "before"; operation: DangerousOperation }
	| { kind: "saved"; currentRoot: string }
);

export function initialAutoVersionState(
	savedRoot: string | null = null,
): AutoVersionState {
	return { savedRoot, dirtySince: null, editedAt: null };
}

function beforeOperation(
	operation: DangerousOperation,
): AutoVersionTrigger | undefined {
	switch (operation.kind) {
		case "import":
			return "before-import";
		case "restore":
			return "before-restore";
		case "replace":
			return operation.matches > 1000 ? "before-bulk" : undefined;
		case "paste":
		case "source-sync":
			return operation.blocks > 200 ? "before-bulk" : undefined;
	}
}

/**
 * Advance one document's policy with the caller's clock and current root.
 * Confirm persistence with `saved` (manual or automatic). A failed save leaves
 * the dirty state eligible for the next event. For an in-flight save, pass the
 * latest observed `currentRoot` so intervening edits stay dirty.
 */
export function advanceAutoVersion(
	state: AutoVersionState,
	event: AutoVersionEvent,
): { state: AutoVersionState; trigger?: AutoVersionTrigger } {
	const { root, now } = event;
	if (event.kind === "saved") {
		if (event.currentRoot === root)
			return { state: initialAutoVersionState(root) };
		return {
			state: {
				savedRoot: root,
				dirtySince: now,
				editedAt: state.editedAt ?? now,
			},
		};
	}
	if (root === state.savedRoot) return { state: initialAutoVersionState(root) };
	if (event.kind === "edit") {
		state = { ...state, dirtySince: state.dirtySince ?? now, editedAt: now };
	}
	if (state.dirtySince === null) return { state };
	let trigger: AutoVersionTrigger | undefined;
	if (event.kind === "before") trigger = beforeOperation(event.operation);
	else if (event.kind === "hidden") trigger = "session-end";
	else if (now - state.editedAt >= IDLE_MS) trigger = "idle";
	else if (now - state.dirtySince >= INTERVAL_MS) trigger = "interval";
	return { state, trigger };
}
