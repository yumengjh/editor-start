import type { EditorExtension } from "../modular";
import { retryableImport } from "../ui/lazyImport";

// A failed download can be retried: see retryableImport.
const importCounter = retryableImport(
	() => import("../modular/plugins/counter"),
);

export function counter(label = "characters"): EditorExtension {
	return {
		id: "counter",
		async setup(editor) {
			const { mountCounter } = await importCounter();
			return mountCounter(editor, label);
		},
	};
}
