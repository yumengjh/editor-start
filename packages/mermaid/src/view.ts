import { type Block, type BlockContext, type Editor, make } from "./editor";
import { draw, mermaidHtml } from "./engine";
import { codeOf, TYPE } from "./format";
import { icons } from "./icons";
import { loadFor } from "./load";
import { say } from "./say";

/** A block that is on the screen, to draw in it what is being written. */
interface View {
	el: HTMLElement;
	draft(text: string | null): void;
}
const views = new WeakMap<Editor, Map<string, View[]>>();
export const viewsOf = (editor: Editor) => {
	const all = views.get(editor) ?? new Map<string, View[]>();
	views.set(editor, all);
	return all;
};
/** Being written now, for a view that is drawn anew meanwhile. */
export const drafts = new WeakMap<
	Editor,
	{ id: string; text: string | null }
>();

/** The diagram alone that is selected. */
export function selected(editor: Editor): Block | undefined {
	const selection = editor.getSelection();
	if (selection?.kind !== "blocks" || selection.anchor !== selection.focus)
		return;
	const block = editor.getBlock(String(selection.anchor));
	return block?.type === TYPE ? block : undefined;
}

export function view(open: (editor: Editor, id: string) => void) {
	return (el: HTMLElement, first: BlockContext) => {
		let ctx = first;
		const { editor } = ctx;
		const { id } = ctx.block;
		const root = make("div", "fo-mermaid-view");
		el.append(root);
		/** What is there to be seen, with how far it got. */
		let shown = "";
		let code = "";
		let failed = false;

		const note = (text: string, icon = icons.diagram) => {
			const line = make("div", "fo-mermaid-note");
			line.innerHTML = icon;
			line.append(text);
			return line;
		};
		const show = () => {
			const drawn = code ? draw(code) : null;
			const state = !code
				? "empty"
				: drawn
					? drawn.error
						? "wrong"
						: "drawn"
					: failed
						? "failed"
						: "waiting";
			if (shown === `${state} ${code}`) return;
			shown = `${state} ${code}`;
			root.dataset.state = state;
			if (state === "drawn") root.innerHTML = mermaidHtml(code);
			else if (state === "wrong" && drawn?.error) {
				root.innerHTML = mermaidHtml(code);
				root.prepend(note(say(editor, drawn.error), icons.wrong));
			} else root.replaceChildren(note(editor.t(`mermaid.${state}`)));
			if (state === "waiting") load();
		};
		const load = () => {
			const asked = code;
			loadFor(code)?.then(
				() => asked === code && show(),
				() => {
					if (asked !== code) return;
					failed = true;
					show();
				},
			);
		};
		const own: View = {
			el: root,
			draft(text) {
				root.toggleAttribute("data-open", drafts.get(editor)?.id === id);
				code = text ?? codeOf(ctx.block);
				show();
			},
		};
		const all = viewsOf(editor);
		// What is proposed in a review draws the same block once more.
		all.set(id, [...(all.get(id) ?? []), own]);
		const now = () => {
			const draft = drafts.get(editor);
			own.draft(draft?.id === id ? draft.text : null);
		};
		now();
		const online = () => {
			if (!failed) return;
			failed = false;
			show();
		};
		window.addEventListener("online", online);

		/** The press that selects it is not the one that opens it. */
		let was = false;
		el.addEventListener("pointerdown", (e) => {
			was = selected(editor)?.id === id;
			// It is open already, and goes on being written.
			if (drafts.get(editor)?.id !== id) return;
			e.preventDefault();
			e.stopPropagation();
		});
		el.addEventListener("click", (e) => {
			if (ctx.readOnly) return;
			// Links are for reading: here a press is about the diagram.
			if ((e.target as Element).closest?.("a")) e.preventDefault();
			if (!was) return;
			// The editor would select the block with this tap once more.
			e.stopPropagation();
			if (failed) return online();
			if (drafts.get(editor)?.id !== id) open(editor, id);
		});
		return {
			update(next: BlockContext) {
				ctx = next;
				now();
			},
			destroy() {
				window.removeEventListener("online", online);
				const rest = (all.get(id) ?? []).filter((each) => each !== own);
				if (rest.length) all.set(id, rest);
				else all.delete(id);
			},
		};
	};
}
