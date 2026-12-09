import type { EditorCommand, EditorExtension } from "../modular";

export function snapshots(): EditorExtension {
	return {
		id: "snapshots",
		setup(editor) {
			let pending: Promise<Record<string, EditorCommand>> | undefined;
			const cleanups = [
				"saveSnapshot",
				"restoreSnapshot",
				"compareSnapshot",
			].map((name) =>
				editor.registerCommand(name, async (value) => {
					pending ??= import("../modular/plugins/snapshots")
						.then(({ commands }) => commands(editor))
						.catch((error: unknown) => {
							pending = undefined;
							throw error;
						});
					const module = await pending;
					return await module[name]?.(value);
				}),
			);
			return () => {
				for (const dispose of cleanups) dispose();
			};
		},
	};
}
