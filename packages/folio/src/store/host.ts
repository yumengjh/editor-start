/**
 * Connects an editor store to its host: forwards document and mode changes
 * and persists the document, mode and settings to a `Storage`. Kept apart
 * from the React component so it can be tested without a DOM.
 */
import type { ViewMode } from "../model/types";
import type { DocumentSaveHint, Storage } from "./persist";
import { idleDebounce } from "./schedule";
import type { EditorChange, EditorStore } from "./store";

export type SaveState = "saved" | "saving" | "error";

export interface HostCallbacks {
	/** After every document change. */
	onChange?(change: EditorChange): void;
	onModeChange?(mode: ViewMode): void;
	/** Autosave progress: "saving" after a change, then "saved" or "error". */
	onSaveState?(state: SaveState): void;
}

export interface HostConnection {
	/** Save the document now (Ctrl/⌘+S), even if it has not changed. */
	save(): void;
	/** Stop listening and submit any pending autosave. */
	dispose(): void;
}

export interface HostOptions {
	/** Quiet time before an autosave, in ms. */
	autosaveDelay?: number;
	/** The editor may have mounted with defaults after a draft load error. */
	initialSaveState?: "saved" | "error";
}

/**
 * Forward store events to `host` and persist to `storage` (when given).
 * The document is autosaved once edits pause for `autosaveDelay` ms, at the
 * next idle moment. Only the most recent save can report its outcome.
 */
export function connectHost(
	store: EditorStore,
	storage: Storage | null,
	host: HostCallbacks,
	{ autosaveDelay = 500, initialSaveState = "saved" }: HostOptions = {},
): HostConnection {
	let requested = store.state.blocks;
	let observedRevision = store.state.revision;
	let changedIds: Set<string> | null = new Set();
	let lastSave: SaveState = initialSaveState;
	let request = 0;
	let disposed = false;

	const unchanged = (compareUnknown = false) => {
		if (lastSave === "error") return false;
		const blocks = store.state.blocks;
		if (blocks === requested || changedIds?.size === 0) return true;
		return (
			compareUnknown &&
			changedIds === null &&
			blocks.length === requested.length &&
			blocks.every((block, index) => block === requested[index])
		);
	};

	const write = () => {
		if (!storage) return;
		const { blocks, revision } = store.state;
		let hint: DocumentSaveHint | undefined;
		if (changedIds && observedRevision === revision) {
			const positions = new Map<string, number>();
			for (const id of changedIds) positions.set(id, store.indexOf(id));
			hint = { previous: requested, positions };
		}
		requested = blocks;
		observedRevision = revision;
		changedIds = new Set();
		lastSave = "saving";
		const current = ++request;
		const finish = (ok: boolean) => {
			if (current !== request) return;
			lastSave = ok ? "saved" : "error";
			if (!disposed && !autosave.pending) host.onSaveState?.(lastSave);
		};
		try {
			void storage.saveDoc(blocks, hint).then(finish, () => finish(false));
		} catch {
			finish(false);
		}
	};
	const autosave = idleDebounce(() => {
		if (unchanged(true)) {
			changedIds = new Set();
			host.onSaveState?.(lastSave);
		} else {
			write();
		}
	}, autosaveDelay);

	const offChanges = store.subscribeChanges((change) => {
		if (storage) {
			const revision = store.state.revision;
			if (
				!change.blockIds ||
				change.revision !== observedRevision + 1 ||
				change.revision !== revision
			) {
				changedIds = null;
			} else if (changedIds) {
				for (const id of change.blockIds) changedIds.add(id);
			}
			observedRevision = revision;
			if (unchanged()) {
				changedIds = new Set();
				autosave.cancel();
				host.onSaveState?.(lastSave);
			} else {
				autosave.schedule();
				host.onSaveState?.("saving");
			}
		}
		host.onChange?.(change);
	});

	const offState = store.subscribe((changed) => {
		const { mode, settings } = store.state;
		if (changed.has("mode")) {
			storage?.saveMode(mode);
			host.onModeChange?.(mode);
		}
		if (changed.has("settings")) storage?.saveSettings(settings);
	});

	return {
		save() {
			if (disposed || !storage) return;
			autosave.cancel();
			host.onSaveState?.("saving");
			write();
		},
		dispose() {
			if (disposed) return;
			disposed = true;
			offChanges();
			offState();
			if (autosave.pending) {
				autosave.cancel();
				if (!unchanged(true)) write();
			}
		},
	};
}
