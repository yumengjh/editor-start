import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { FolioEditor } from "./FolioEditor";
import type { FolioAPI, FolioOptions } from "./options";

/** A mounted editor: the full `FolioAPI` plus option updates and teardown. */
export interface FolioInstance extends FolioAPI {
	/** Change options after mounting (merged into the current ones). */
	update(options: Partial<FolioOptions>): void;
	/** Unmount and release everything. */
	destroy(): void;
}

/**
 * Mount an editor into a DOM element. No framework needed on the host page.
 *
 * ```ts
 * import { createEditor } from "@folio/editor";
 * import "@folio/editor/style.css";
 *
 * const editor = createEditor("#editor", {
 *   defaultValue: "# Hello",
 *   locale: "zh",
 *   // No Markdown in the event: read it on demand.
 *   onChange: (change, editor) => console.log(change.origin, editor.getTitle()),
 * });
 * ```
 */
export function createEditor(
	target: HTMLElement | string,
	options: FolioOptions = {},
): FolioInstance {
	const host =
		typeof target === "string"
			? document.querySelector<HTMLElement>(target)
			: target;
	if (!host)
		throw new Error(`Folio: mount target not found: ${String(target)}`);
	const root = createRoot(host);
	let current = options;
	let api: FolioAPI | null = null;
	let destroyed = false;

	const render = () =>
		flushSync(() => {
			root.render(
				<FolioEditor
					{...current}
					immediate
					ref={(handle) => {
						if (handle) api = handle;
					}}
				/>,
			);
		});
	render();

	const update = (next: Partial<FolioOptions>) => {
		if (destroyed) return;
		current = { ...current, ...next };
		render();
	};
	const destroy = () => {
		if (destroyed) return;
		destroyed = true;
		root.unmount();
		api = null;
	};

	return new Proxy({} as FolioInstance, {
		get(_, key) {
			if (key === "update") return update;
			if (key === "destroy") return destroy;
			if (!api) throw new Error("Folio: the editor has been destroyed");
			const value = (api as unknown as Record<PropertyKey, unknown>)[key];
			return typeof value === "function" ? value.bind(api) : value;
		},
	});
}
