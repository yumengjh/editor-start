import katexCss from "katex/dist/katex.min.css?raw";
import {
	type Block,
	type BlockContext,
	type Editor,
	make,
	type PanelContext,
	type PieceHandle,
	type Run,
	type Target,
} from "./editor";
import { mathError, mathHtml } from "./engine";
import { MARK, TYPE, texOf } from "./format";
import { icons } from "./icons";
import { messages } from "./locale";
import own from "./math.css?raw";
import { mathPanel } from "./panel";
import { mathPiece, mathSchema } from "./schema";

const PANEL = "math";
/** How long "Copied" is to be seen. */
const COPIED_MS = 1400;

/** The fonts are the page's; here only what they are used for. */
const css = `${katexCss.replace(/@font-face\s*\{[^}]*\}/g, "")}${own}`;

/** A block that is on the screen, to draw in it what is being written. */
interface View {
	el: HTMLElement;
	draft(text: string | null): void;
}
const views = new WeakMap<Editor, Map<string, View[]>>();
const viewsOf = (editor: Editor) => {
	const all = views.get(editor) ?? new Map<string, View[]>();
	views.set(editor, all);
	return all;
};
/** Being written now, for a view that is drawn anew meanwhile. */
const drafts = new WeakMap<Editor, { id: string; text: string | null }>();

/** The formula alone that is selected. */
function selected(editor: Editor): Block | undefined {
	const selection = editor.getSelection();
	if (selection?.kind !== "blocks" || selection.anchor !== selection.focus)
		return;
	const block = editor.getBlock(String(selection.anchor));
	return block?.type === TYPE ? block : undefined;
}

const isFormula = ({ marks }: Run) =>
	Boolean((marks as Record<string, unknown> | undefined)?.[MARK]);

/** A phone's keyboard is not to come up for what only changes a formula. */
const byTouch = () => matchMedia("(pointer: coarse)").matches;

function toInline(editor: Editor, id: string, tex: string) {
	const text = tex.replace(/\s+/g, " ").trim();
	if (!text) return;
	editor.updateBlocks([id], {
		type: "paragraph",
		content: [{ text, marks: { [MARK]: true } }],
	});
	if (byTouch()) return editor.setSelection(null);
	const end = { blockId: id, offset: text.length };
	editor.setSelection({ kind: "text", anchor: end, focus: end });
}

function openBlock(editor: Editor, id: string) {
	const draw = (text: string | null, open: boolean) => {
		if (open) drafts.set(editor, { id, text });
		else drafts.delete(editor);
		for (const view of viewsOf(editor).get(id) ?? []) view.draft(text);
	};
	const target: Target = {
		display: true,
		get text() {
			const block = editor.getBlock(id);
			return block ? texOf(block) : "";
		},
		draft: (text) => draw(text, true),
		write(text) {
			draw(null, false);
			const block = editor.getBlock(id);
			if (block?.type === TYPE && texOf(block) !== text)
				editor.updateBlocks([id], { props: { tex: text } });
		},
		leave: () => editor.setSelection({ kind: "blocks", anchor: id, focus: id }),
		turn(text) {
			draw(null, false);
			toInline(editor, id, text);
		},
	};
	editor.openPanel(PANEL, {
		blockIds: [id],
		anchor: () => viewsOf(editor).get(id)?.[0]?.el,
		data: target,
	});
}

function openInline(editor: Editor, piece: PieceHandle) {
	/** It is all there is in a paragraph: that may as well be a block. */
	const alone = () => {
		const block = editor.getBlock(piece.blockId);
		if (block?.type !== "paragraph") return false;
		const others = (block.content ?? []).filter(
			(run) => !isFormula(run) && run.text.trim(),
		);
		const formulas = (block.content ?? []).filter(isFormula);
		return !others.length && formulas.length <= 1;
	};
	const target: Target = {
		display: false,
		text: piece.text,
		draft: (text) => piece.draft(text),
		write: (text) => piece.write(text),
		leave: () => piece.leave(),
		...(alone() && {
			turn(tex: string) {
				piece.draft(null);
				const { blockId } = piece;
				editor.updateBlocks([blockId], { type: TYPE, props: { tex } });
				editor.setSelection({
					kind: "blocks",
					anchor: blockId,
					focus: blockId,
				});
			},
		}),
	};
	editor.openPanel(PANEL, {
		blockIds: [piece.blockId],
		anchor: () => piece.element,
		data: target,
	});
}

function draw(el: HTMLElement, first: BlockContext) {
	let ctx = first;
	const { editor } = ctx;
	const { id } = ctx.block;
	const root = make("div", "fo-math-view");
	el.append(root);
	let shown: string | undefined;
	const show = (tex: string) => {
		if (tex === shown) return;
		shown = tex;
		if (tex) root.innerHTML = mathHtml(tex, { display: true });
		else {
			const empty = make("div", "fo-math-empty");
			empty.innerHTML = icons.formula;
			empty.append(ctx.editor.t("math.empty"));
			root.replaceChildren(empty);
		}
	};
	const view: View = {
		el: root,
		draft(text) {
			root.toggleAttribute("data-open", drafts.get(editor)?.id === id);
			show(text ?? texOf(ctx.block));
		},
	};
	const all = viewsOf(editor);
	// What is proposed in a review draws the same block once more.
	all.set(id, [...(all.get(id) ?? []), view]);
	const open = drafts.get(editor);
	view.draft(open?.id === id ? open.text : null);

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
		if (!was || ctx.readOnly) return;
		// The editor would select the block with this tap once more.
		e.stopPropagation();
		if (drafts.get(editor)?.id !== id) openBlock(editor, id);
	});
	return {
		update(next: BlockContext) {
			ctx = next;
			const now = drafts.get(editor);
			view.draft(now?.id === id ? now.text : null);
		},
		destroy() {
			const rest = (all.get(id) ?? []).filter((each) => each !== view);
			if (rest.length) all.set(id, rest);
			else all.delete(id);
		},
	};
}

export type MathPlugin = ReturnType<typeof mathPlugin>;

/**
 * ```ts
 * createEditor("#editor", { plugins: [mathPlugin()] });
 * ```
 */
export function mathPlugin() {
	const copied = new WeakSet<Editor>();
	const target = (editor: Editor) =>
		editor.getTargets().find(({ type }) => type === TYPE);
	const insert = (editor: Editor) =>
		openBlock(editor, editor.insertBlock(TYPE));
	return {
		name: TYPE,
		messages,
		blocks: [
			{
				type: TYPE,
				defaults: mathSchema.defaults,
				schema: mathSchema,
				render: draw,
				toolbar: {
					items: ["math-edit", "math-copy", "math-inline"],
					frame: ".fo-math-view",
				},
				// It is among the plugin's own items, to be opened at once.
				slash: false as const,
			},
		],
		inline: [{ ...mathPiece, css, open: openInline }],
		panels: {
			[PANEL]: {
				title: "math.title",
				follows: true,
				render: (el: HTMLElement, ctx: PanelContext) => mathPanel(el, ctx),
			},
		},
		slash: [
			{
				id: "math",
				label: "math.block",
				icon: icons.formula,
				hint: "$$",
				keywords: [
					"math",
					"formula",
					"latex",
					"tex",
					"equation",
					"公式",
					"数学",
					"gongshi",
					"shuxue",
				],
				run: insert,
			},
			{
				id: "math-inline",
				label: "math.inline",
				icon: icons.inline,
				hint: "$x$",
				keywords: [
					"inline math",
					"formula",
					"latex",
					"行内公式",
					"公式",
					"hangnei",
					"gongshi",
				],
				run: (editor: Editor) => void editor.openPiece(MARK),
			},
		],
		inputRules: [
			{
				match: /^\$\$/,
				types: ["paragraph"],
				apply: (_match: RegExpMatchArray, block: Block) =>
					(block.content ?? []).map(({ text }) => text).join("") === "$$"
						? { type: TYPE, props: { tex: "" }, after: openBlock }
						: null,
			},
		],
		buttons: [
			{
				key: "math-edit",
				title: "math.edit",
				icon: icons.edit,
				in: {},
				onClick(editor: Editor) {
					const block = target(editor);
					if (block) openBlock(editor, block.id);
				},
				/** What is wrong can be read before it is opened. */
				state(editor: Editor) {
					const block = target(editor);
					const error = block && mathError(texOf(block), true);
					if (!error) return null;
					const { kind, name, at } = error;
					return {
						icon: icons.wrong,
						title: editor.t(`math.error.${kind}`, { name, at: at + 1 }),
					};
				},
			},
			{
				key: "math-copy",
				title: "math.copy",
				icon: icons.copy,
				in: {},
				visible: (editor: Editor) => {
					const block = target(editor);
					return Boolean(block && texOf(block));
				},
				state: (editor: Editor) =>
					copied.has(editor)
						? { icon: icons.check, title: "math.copied" }
						: null,
				async onClick(editor: Editor) {
					const block = target(editor);
					if (!block) return;
					if (!(await editor.copy({ format: "text", ids: [block.id] }))) return;
					copied.add(editor);
					editor.refresh();
					setTimeout(() => {
						copied.delete(editor);
						editor.refresh();
					}, COPIED_MS);
				},
			},
			{
				key: "math-inline",
				title: "math.toInline",
				icon: icons.intoText,
				in: {},
				visible: (editor: Editor) => {
					const block = target(editor);
					return Boolean(block && texOf(block));
				},
				onClick(editor: Editor) {
					const block = target(editor);
					if (block) toInline(editor, block.id, texOf(block));
				},
			},
		],
		keys: {
			"Mod-Shift-e": {
				label: "math.open",
				run(editor: Editor) {
					const block = selected(editor);
					if (block) return openBlock(editor, block.id);
					return editor.openPiece(MARK);
				},
			},
		},
		keyHelp: {
			title: "math.title",
			items: [
				{ keys: "$x^2$", label: "math.typeInline" },
				{ keys: "$$", label: "math.typeBlock" },
			],
		},
		/** A line that is nothing but a formula was one of its own over there. */
		transformPasted: (blocks: Block[]) =>
			blocks.length < 2
				? blocks
				: blocks.map((block) => {
						const [run, ...more] = block.content ?? [];
						return block.type === "paragraph" &&
							!more.length &&
							run &&
							isFormula(run)
							? { id: block.id, type: TYPE, props: { tex: run.text } }
							: block;
					}),
		/** Text of which formulas are all the Markdown there is. */
	};
}
