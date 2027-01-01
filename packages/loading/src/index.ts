import type { Editor } from "./editor";
import { type LoadingOptions, Wait, waitFor } from "./wait";

export type { LoadingOptions } from "./wait";

export interface Begun {
	/**
	 * Something is there, and no editor will come: it goes as it would for one.
	 * For an editor with the plugin this is not needed.
	 */
	ready(element: HTMLElement): void;
	/** It is gone at once. */
	destroy(): void;
}

/**
 * Begins before the editor's own code is there. `target`: what the editor is
 * put in, or its own element while it loads; a selector is looked for again
 * when that is replaced. The plugin goes on with it when the editor comes.
 */
export function beginLoading(
	target: Element | string,
	options: LoadingOptions = {},
): Begun {
	if (typeof window === "undefined") return { ready() {}, destroy() {} };
	const wait = new Wait(target, options);
	wait.soon();
	return wait;
}

/**
 * A caret that writes two lines while the editor loads, and then goes to the
 * end of its title. Make it once, outside of components.
 */
export function loadingPlugin(options: LoadingOptions = {}) {
	return {
		name: "loading",
		/** The editor waits already for 0.3 s when it asks. */
		loading(element: HTMLElement, { label }: { label: string }) {
			const wait = waitFor(element) ?? new Wait(element, options);
			wait.label ||= label;
			if (!wait.show()) {
				wait.destroy();
				return null;
			}
			return {
				ready: (editor: Editor) => {
					if (editor.root) wait.ready(editor.root);
				},
				destroy: () => wait.destroy(),
			};
		},
		/** One that began before the editor, which itself had nothing to wait for. */
		setup(editor: Editor): undefined {
			if (editor.root) waitFor(editor.root)?.ready(editor.root);
		},
	};
}
