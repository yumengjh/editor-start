/**
 * Pictures and files kept inside the document are hundreds of thousands of
 * characters on one line. The source shows their beginning and size; the text
 * itself stays as it is, and the caret steps over what is not shown.
 */
import {
	EditorSelection,
	type EditorState,
	type Range,
	StateField,
} from "@codemirror/state";
import {
	type Command,
	Decoration,
	type DecorationSet,
	EditorView,
	keymap,
	WidgetType,
} from "@codemirror/view";
import { formatBytes } from "../../model/media";
import { embedded } from "./embedded";

class Fold extends WidgetType {
	constructor(readonly size: number) {
		super();
	}
	eq(other: Fold) {
		return other.size === this.size;
	}
	toDOM() {
		const chip = document.createElement("span");
		chip.className = "fo-source-fold";
		chip.textContent = `… ${formatBytes(Math.round(this.size * 0.75))} …`;
		return chip;
	}
}

function foldsIn(state: EditorState, from: number, to: number) {
	const folds: Range<Decoration>[] = [];
	const { doc } = state;
	const last = doc.lineAt(to).number;
	for (let n = doc.lineAt(from).number; n <= last; n++) {
		const line = doc.line(n);
		for (const [start, end] of embedded(line.text))
			folds.push(
				Decoration.replace({ widget: new Fold(end - start) }).range(
					line.from + start,
					line.from + end,
				),
			);
	}
	return folds;
}

const field = StateField.define<DecorationSet>({
	create: (state) => Decoration.set(foldsIn(state, 0, state.doc.length)),
	update(folds, tr) {
		if (!tr.docChanged) return folds;
		let next = folds.map(tr.changes);
		tr.changes.iterChangedRanges((_fromA, _toA, fromB, toB) => {
			const { doc } = tr.state;
			const from = doc.lineAt(fromB).from;
			const to = doc.lineAt(toB).to;
			next = next.update({
				filterFrom: from,
				filterTo: to,
				filter: () => false,
				add: foldsIn(tr.state, from, to),
			});
		});
		return next;
	},
	provide: (self) => [
		EditorView.decorations.from(self),
		EditorView.atomicRanges.of((view) => view.state.field(self)),
	],
});

/** The fold that begins or ends right at the caret. */
function beside(state: EditorState, forward: boolean) {
	const { head } = state.selection.main;
	let found: { from: number; to: number } | null = null;
	state.field(field).between(head, head, (from, to) => {
		if ((forward ? from : to) !== head) return;
		found = { from, to };
		return false;
	});
	return found as { from: number; to: number } | null;
}

/** The browser's own caret stops at what is not text. */
const step =
	(forward: boolean, extend: boolean): Command =>
	(view) => {
		const { main } = view.state.selection;
		const fold = beside(view.state, forward);
		if (!fold || (!main.empty && !extend)) return false;
		const to = forward ? fold.to : fold.from;
		view.dispatch({
			selection: EditorSelection.range(extend ? main.anchor : to, to),
			scrollIntoView: true,
			userEvent: "select",
		});
		return true;
	};

const remove =
	(forward: boolean): Command =>
	(view) => {
		const { state } = view;
		const fold = beside(state, forward);
		if (!fold || state.readOnly || !state.selection.main.empty) return false;
		view.dispatch({ changes: fold, userEvent: "delete" });
		return true;
	};

export const embeddedFolds = [
	field,
	keymap.of([
		{ key: "ArrowLeft", run: step(false, false), shift: step(false, true) },
		{ key: "ArrowRight", run: step(true, false), shift: step(true, true) },
		{ key: "Backspace", run: remove(false) },
		{ key: "Delete", run: remove(true) },
	]),
];
