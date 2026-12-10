import type { EditorStore } from "../store/store";

/** The source pane, whichever editor renders it (textarea or CodeMirror). */
export interface SourceViewHandle {
	/** Scroll so that source line `line` (0-based) is near the top. */
	scrollToLine(line: number): void;
}

/** The preview, when it renders only part of the document. */
export interface PreviewViewHandle {
	/** Scroll so that the block's rendering is near the top. */
	scrollToBlock(id: string): void;
}

interface ViewHandles {
	source?: SourceViewHandle;
	preview?: PreviewViewHandle;
}

const handles = new WeakMap<EditorStore, ViewHandles>();

/** Register the mounted view's handle; returns the unregister function. */
export function setViewHandle<K extends keyof ViewHandles>(
	store: EditorStore,
	kind: K,
	handle: NonNullable<ViewHandles[K]>,
): () => void {
	let entry = handles.get(store);
	if (!entry) handles.set(store, (entry = {}));
	entry[kind] = handle;
	return () => {
		if (entry[kind] === handle) delete entry[kind];
	};
}

export function getViewHandle<K extends keyof ViewHandles>(
	store: EditorStore,
	kind: K,
): ViewHandles[K] {
	return handles.get(store)?.[kind];
}
