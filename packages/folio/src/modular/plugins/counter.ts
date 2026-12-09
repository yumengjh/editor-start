import type { ModularEditor } from "../../modular";
export function mountCounter(editor: ModularEditor, label: string) {
	const node = editor.surface.ownerDocument.createElement("div");
	node.className = "fo-m-footer";
	const draw = (text: string) => {
		const n = Array.from(text).length;
		node.textContent = `${n} ${label}`;
	};
	draw(editor.getText());
	const unsubscribe = editor.subscribe(({ text }) => draw(text));
	const remove = editor.mount("after", node);
	return () => {
		unsubscribe();
		remove();
	};
}
