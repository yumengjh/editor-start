import type { EditorCommand, ModularEditor } from "../../modular";
import { retryableImport } from "../../ui/lazyImport";

const importDiff = retryableImport(() => import("../../versions/inlineDiff"));

export function commands(editor: ModularEditor): Record<string, EditorCommand> {
	const snapshots = new Map<string, { text: string; html: string }>();
	return {
		saveSnapshot(name) {
			if (!name?.trim()) return false;
			snapshots.set(name, editor.getContent());
			return true;
		},
		restoreSnapshot(name) {
			const saved = name && snapshots.get(name);
			if (!saved) return false;
			editor.setHTML(saved.html, { notify: true });
			return editor.getContent();
		},
		async compareSnapshot(name) {
			const saved = name && snapshots.get(name);
			if (!saved) return undefined;
			const after = editor.getText();
			const { diffText } = await importDiff();
			return diffText(saved.text, after);
		},
	};
}
