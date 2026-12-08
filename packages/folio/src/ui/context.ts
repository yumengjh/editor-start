import { createContext, useContext, useSyncExternalStore } from "react";
import type { Translate } from "../i18n";
import type { FolioAPI } from "../options";
import type { EditorState, EditorStore } from "../store/store";

/** Imperative bridge so the focused text block can drive the open slash menu. */
export interface SlashHandle {
	move(delta: number): void;
	choose(): void;
}

/** Instance-level options the views need (already resolved with defaults). */
export interface ViewOptions {
	readOnly: boolean;
	slashMenu: boolean;
	/** Slash / "turn into" item ids to offer; null means every registered item. */
	slashItems: string[] | null;
	inlineToolbar: boolean;
	blockHandles: boolean;
	markdownShortcuts: boolean;
	placeholder?: string;
	uploadImage(file: File): Promise<string>;
}

/**
 * Everything one editor instance shares with its views. Nothing here is
 * global, so several editors can live on the same page.
 */
export interface Runtime {
	/** Unique per instance; prefix for element ids. */
	id: string;
	store: EditorStore;
	/** The public handle, for custom buttons. */
	api: FolioAPI;
	t: Translate;
	options: ViewOptions;
	/** The editor's root element. */
	root: { current: HTMLElement | null };
	/** Container for menus and popovers (carries the theme variables). */
	layer: HTMLElement;
	slash: { current: SlashHandle | null };
	/** Ask the inline toolbar to open its link field for the current selection. */
	linkListeners: Set<() => void>;
	requestLink(): void;
	mac: boolean;
}

export const RuntimeContext = createContext<Runtime | null>(null);

export function useRuntime(): Runtime {
	const runtime = useContext(RuntimeContext);
	if (!runtime)
		throw new Error("Folio: editor views must render inside <FolioEditor>");
	return runtime;
}

export const useStore = (): EditorStore => useRuntime().store;
export const useT = (): Translate => useRuntime().t;
export const useLayer = (): HTMLElement => useRuntime().layer;
export const useViewOptions = (): ViewOptions => useRuntime().options;

/** Subscribe to a slice of editor state. The selector must return stable values. */
export function useEditor<T>(selector: (state: EditorState) => T): T {
	const store = useStore();
	return useSyncExternalStore(
		store.subscribe,
		() => selector(store.state),
		() => selector(store.state),
	);
}

/** Whether `node` belongs to this editor instance (its root or its layer). */
export function owns(runtime: Runtime, node: Node | null | undefined): boolean {
	if (!node) return false;
	return Boolean(
		runtime.root.current?.contains(node) || runtime.layer.contains(node),
	);
}
