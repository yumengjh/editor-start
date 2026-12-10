import { EditorSelection, type SelectionRange } from "@codemirror/state";
import type { Command, EditorView, KeyBinding } from "@codemirror/view";

/** Delete a non-empty selection; a collapsed caret is left to the browser. */
const deleteSelection: Command = (view) => {
	const { state } = view;
	if (state.readOnly || state.selection.main.empty) return false;
	view.dispatch(state.replaceSelection(""), {
		scrollIntoView: true,
		userEvent: "delete.selection",
	});
	return true;
};

/** Move (or with `extend`, extend) every selection range to `target(range)`. */
function move(
	target: (view: EditorView, range: SelectionRange) => SelectionRange,
	extend: boolean,
): Command {
	return (view) => {
		const ranges = view.state.selection.ranges.map((range) => {
			const to = target(view, range);
			return extend ? EditorSelection.range(range.anchor, to.head) : to;
		});
		view.dispatch({
			selection: EditorSelection.create(ranges, view.state.selection.mainIndex),
			scrollIntoView: true,
			userEvent: "select",
		});
		return true;
	};
}

const lineStart = (view: EditorView, range: SelectionRange) =>
	view.moveToLineBoundary(range, false);
const lineEnd = (view: EditorView, range: SelectionRange) =>
	view.moveToLineBoundary(range, true);
const docStart = () => EditorSelection.cursor(0);
const docEnd = (view: EditorView) =>
	EditorSelection.cursor(view.state.doc.length);

/**
 * Editing keys the browser's contenteditable gets wrong for a document that
 * is only partly rendered (select all, deleting or moving past the rendered
 * lines), or does differently per platform (Home / End go to the line ends,
 * as in the textarea on Windows and Linux).
 */
export const standardKeys: readonly KeyBinding[] = [
	{
		key: "Mod-a",
		run: (view) => {
			view.dispatch({
				selection: { anchor: 0, head: view.state.doc.length },
				userEvent: "select",
			});
			return true;
		},
	},
	{ key: "Backspace", run: deleteSelection, shift: deleteSelection },
	{ key: "Delete", run: deleteSelection },
	{ key: "Home", run: move(lineStart, false), shift: move(lineStart, true) },
	{ key: "End", run: move(lineEnd, false), shift: move(lineEnd, true) },
	{ key: "Mod-Home", run: move(docStart, false), shift: move(docStart, true) },
	{ key: "Mod-End", run: move(docEnd, false), shift: move(docEnd, true) },
	{
		mac: "Mod-ArrowUp",
		run: move(docStart, false),
		shift: move(docStart, true),
	},
	{
		mac: "Mod-ArrowDown",
		run: move(docEnd, false),
		shift: move(docEnd, true),
	},
];
