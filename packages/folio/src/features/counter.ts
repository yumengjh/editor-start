import type { EditorExtension } from "../modular";

export function counter(label = "characters"): EditorExtension {
	return {
		id: "counter",
		async setup(editor) {
			const { mountCounter } = await import("../modular/plugins/counter");
			return mountCounter(editor, label);
		},
	};
}
