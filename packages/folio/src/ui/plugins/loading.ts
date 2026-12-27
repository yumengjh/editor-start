import type { FolioAPI } from "../../options";
import type { FolioPlugin, LoadingView } from "../../plugin";

/** What a plugin shows until the editor is there; it outlives the placeholder. */
export class LoadingHost {
	private view: LoadingView | null = null;

	/** Whether there was a plugin that shows something. */
	begin(
		plugins: readonly FolioPlugin[],
		element: HTMLElement,
		label: string,
	): boolean {
		this.end();
		for (const plugin of plugins) {
			try {
				this.view = plugin.loading?.(element, { label }) ?? null;
			} catch (error) {
				// The editor comes all the same.
				console.error("[folio]", error);
			}
			if (this.view) return true;
			element.replaceChildren();
		}
		return false;
	}

	ready(editor: FolioAPI) {
		this.view?.ready?.(editor);
	}

	end() {
		this.view?.destroy?.();
		this.view = null;
	}
}
