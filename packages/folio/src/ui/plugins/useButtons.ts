import type { PluginButton } from "../../plugin";
import { useEditor, useRuntime } from "../context";

/** The plugins' buttons, without those that do not want to be seen now. */
export function useButtons(): readonly PluginButton[] {
	const { api, extras } = useRuntime();
	const all = extras.buttons;
	const shown = useEditor((s) => {
		// `visible` may ask the editor about anything.
		if (all.some((button) => button.visible)) Object.keys(s);
		else void s.mode;
		return all
			.map((button) => (button.visible?.(api) === false ? "0" : "1"))
			.join("");
	});
	return all.filter((_, i) => shown[i] === "1");
}
