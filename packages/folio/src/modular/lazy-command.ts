import type { EditorExtension, ModularEditor } from "../modular";

type Loader = () => Promise<
	(editor: ModularEditor, command: string, value?: string) => unknown
>;
export function lazyCommands(
	id: string,
	names: readonly string[],
	rich: boolean,
	load: Loader,
): EditorExtension {
	return {
		id,
		rich,
		setup(editor) {
			let pending: ReturnType<Loader> | undefined;
			const cleanups = names.map((name) =>
				editor.registerCommand(name, async (value) => {
					pending ??= load().catch((error: unknown) => {
						pending = undefined;
						throw error;
					});
					const run = await pending;
					return await run(editor, name, value);
				}),
			);
			return () => {
				for (const dispose of cleanups) dispose();
			};
		},
	};
}
