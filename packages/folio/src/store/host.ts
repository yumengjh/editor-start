/**
 * Connects an editor store to its host: forwards document and mode changes
 * and persists the document, mode and settings to a `Storage`. Kept apart
 * from the React component so it can be tested without a DOM.
 */
import type { Block, ViewMode } from "../model/types";
import type { Storage } from "./persist";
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
	/** Stop listening; a pending autosave is written first. */
	dispose(): void;
}

export interface HostOptions {
	/** Quiet time before an autosave, in ms. */
	autosaveDelay?: number;
}

/** Same blocks, even if `commit()` received a copied array. */
function sameBlocks(a: Block[], b: Block[]) {
	if (a === b) return true;
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
	return true;
}

/**
 * Forward store events to `host` and persist to `storage` (when given).
 * The document is autosaved once edits pause for `autosaveDelay` ms, at the
 * next idle moment, and only if its blocks differ from the last saved ones.
 */
export function connectHost(
	store: EditorStore,
	storage: Storage | null,
	host: HostCallbacks,
	{ autosaveDelay = 500 }: HostOptions = {},
): HostConnection {
	/** The blocks known to match what storage holds. */
	let saved = store.state.blocks;
	let disposed = false;

	const write = (notify: boolean) => {
		if (!storage) return;
		const blocks = store.state.blocks;
		const ok = storage.saveDoc(blocks);
		if (ok) saved = blocks;
		if (notify) host.onSaveState?.(ok ? "saved" : "error");
	};
	const autosave = idleDebounce(() => {
		if (sameBlocks(store.state.blocks, saved)) {
			saved = store.state.blocks;
			host.onSaveState?.("saved");
			return;
		}
		write(true);
	}, autosaveDelay);

	const offChanges = store.subscribeChanges((change) => {
		if (storage) {
			if (store.state.blocks === saved) {
				// Back to the saved document (e.g. undo): nothing to write.
				autosave.cancel();
				host.onSaveState?.("saved");
			} else {
				host.onSaveState?.("saving");
				autosave.schedule();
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
			if (disposed) return;
			autosave.cancel();
			write(true);
		},
		dispose() {
			if (disposed) return;
			disposed = true;
			offChanges();
			offState();
			if (autosave.pending) {
				autosave.cancel();
				if (!sameBlocks(store.state.blocks, saved)) write(false);
			}
		},
	};
}
