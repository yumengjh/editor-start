/**
 * Markdown highlighting for the CodeMirror source editor: decorations for
 * the rendered lines only, with the same `fo-tk-*` classes as the textarea's
 * highlighted layer. Fence states are tracked incrementally (`FenceStates`);
 * code inside a fence is tokenized from the fence's first line (or a bounded
 * distance above the viewport) so tokens spanning lines come out right.
 */
import { type Range, StateEffect } from "@codemirror/state";
import {
	Decoration,
	type DecorationSet,
	type EditorView,
	ViewPlugin,
	type ViewUpdate,
} from "@codemirror/view";
import { FenceStates } from "./fences";
import {
	closesFence,
	codeTokens,
	fenceOpening,
	markdownLineTokens,
	type Token,
} from "./tokens";

/** Inclusive 0-based line range to mark as the active block, or null. */
export const setActiveLines = StateEffect.define<[number, number] | null>();

/** How far above the viewport a code fence is tokenized from. */
const LOOKBACK_LINES = 300;
/** Lines scanned per background step while filling in fence states. */
const FILL_LINES = 20_000;

const marks = new Map<string, Decoration>();
function mark(cls: string): Decoration {
	let deco = marks.get(cls);
	if (!deco) {
		deco = Decoration.mark({ class: `fo-tk-${cls}` });
		marks.set(cls, deco);
	}
	return deco;
}
const activeLine = Decoration.line({ class: "fo-ln-active" });

class Highlighter {
	decorations: DecorationSet;
	private fences = new FenceStates();
	private active: [number, number] | null = null;
	private timer = 0;

	constructor(private view: EditorView) {
		this.decorations = this.build();
		this.schedule();
	}

	update(update: ViewUpdate) {
		let rebuild = update.viewportChanged;
		if (update.docChanged) {
			this.fences.apply(
				update.startState.doc,
				update.state.doc,
				update.changes,
			);
			rebuild = true;
			this.schedule();
		}
		for (const tr of update.transactions)
			for (const effect of tr.effects)
				if (effect.is(setActiveLines)) {
					this.active = effect.value;
					rebuild = true;
				}
		if (rebuild) this.decorations = this.build();
	}

	destroy() {
		clearTimeout(this.timer);
	}

	/** Fill in the remaining fence states in small background steps, so a
	 * jump far down the document does not have to scan up to it. */
	private schedule() {
		if (this.timer) return;
		const step = () => {
			this.timer = 0;
			const doc = this.view.state.doc;
			if (!this.fences.compute(doc, doc.lines, FILL_LINES))
				this.timer = window.setTimeout(step, 16);
		};
		this.timer = window.setTimeout(step, 200);
	}

	private build(): DecorationSet {
		const { state, viewport } = this.view;
		const doc = state.doc;
		const first = doc.lineAt(viewport.from).number - 1;
		const last = doc.lineAt(viewport.to).number - 1;
		const fences = this.fences;
		fences.compute(doc, last + 1);
		const out: Range<Decoration>[] = [];
		const active = this.active;
		const addTokens = (tokens: Token[], from: number, to: number) => {
			for (const t of tokens) {
				const a = Math.max(t.from, from);
				const b = Math.min(t.to, to);
				if (a < b) out.push(mark(t.cls).range(a, b));
			}
		};
		const lineMarks = (n: number, from: number) => {
			if (active && n >= active[0] && n <= active[1])
				out.push(activeLine.range(from));
		};
		for (let n = first; n <= last; ) {
			const line = doc.line(n + 1);
			const id = fences.at(doc, n);
			if (!id) {
				lineMarks(n, line.from);
				if (fenceOpening(line.text)) {
					if (line.length) out.push(mark("fence").range(line.from, line.to));
				} else
					addTokens(
						markdownLineTokens(line.text, line.from),
						line.from,
						line.to,
					);
				n++;
				continue;
			}
			const { marker, lang } = fences.fence(id);
			if (closesFence(marker, line.text)) {
				lineMarks(n, line.from);
				out.push(mark("fence").range(line.from, line.to));
				n++;
				continue;
			}
			// A run of code lines, [n, end].
			let end = n;
			while (end < last && !closesFence(marker, doc.line(end + 2).text)) end++;
			let start = n;
			while (
				start > 0 &&
				n - start < LOOKBACK_LINES &&
				fences.at(doc, start - 1) === id
			)
				start--;
			const from = doc.line(start + 1).from;
			const code = codeTokens(
				doc.sliceString(from, doc.line(end + 1).to),
				lang,
				from,
			);
			for (let k = n; k <= end; k++) {
				const l = doc.line(k + 1);
				lineMarks(k, l.from);
				if (l.length) out.push(mark("codeblock").range(l.from, l.to));
			}
			// Split tokens at line ends so each nests inside its line's mark.
			for (const t of code) {
				if (t.to <= line.from) continue;
				let a = Math.max(t.from, line.from);
				while (a < t.to) {
					const l = doc.lineAt(a);
					const b = Math.min(t.to, l.to);
					if (b > a) out.push(mark(t.cls).range(a, b));
					if (l.number - 1 >= end) break;
					a = l.to + 1;
				}
			}
			n = end + 1;
		}
		return Decoration.set(out, true);
	}
}

export const markdownHighlighter = ViewPlugin.fromClass(Highlighter, {
	decorations: (h) => h.decorations,
});
