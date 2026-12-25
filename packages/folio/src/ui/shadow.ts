import { createBlock } from "../model/schema";
import { EditorStore } from "../store/store";
import type { Runtime } from "./context";

const shadows = new WeakMap<Runtime, Runtime>();

/**
 * For blocks that are drawn to be looked at (another version, a proposed
 * change): read-only, against a store of their own, so that their focus and
 * selection hooks never reach the editor.
 */
export function shadowRuntime(runtime: Runtime): Runtime {
	let shadow = shadows.get(runtime);
	if (!shadow) {
		shadow = {
			...runtime,
			id: `${runtime.id}-shown`,
			store: new EditorStore(
				[createBlock("paragraph")],
				runtime.store.state.settings,
			),
			options: {
				...runtime.options,
				readOnly: true,
				slashMenu: false,
				inlineToolbar: false,
				blockHandles: false,
				markdownShortcuts: false,
			},
			slash: { current: null },
		};
		shadows.set(runtime, shadow);
	}
	return shadow;
}
