import type { Block, Editor, PanelContext, Target } from "./editor";
import { draw, mermaidError } from "./engine";
import { bare, codeOf, TYPE } from "./format";
import { icons } from "./icons";
import { messages } from "./locale";
import { mermaidPanel } from "./panel";
import { mermaidReader } from "./reader";
import { say } from "./say";
import { drafts, selected, view, viewsOf } from "./view";

const PANEL = "mermaid";
/** How long "Copied" is to be seen. */
const COPIED_MS = 1400;

function open(editor: Editor, id: string) {
	const show = (text: string | null, writing: boolean) => {
		if (writing) drafts.set(editor, { id, text });
		else drafts.delete(editor);
		for (const each of viewsOf(editor).get(id) ?? []) each.draft(text);
	};
	const target: Target = {
		get text() {
			const block = editor.getBlock(id);
			return block ? codeOf(block) : "";
		},
		draft: (text) => show(text, true),
		write(text) {
			show(null, false);
			const block = editor.getBlock(id);
			if (block?.type === TYPE && codeOf(block) !== text)
				editor.updateBlocks([id], { props: { code: text } });
		},
		leave: () => editor.setSelection({ kind: "blocks", anchor: id, focus: id }),
	};
	editor.openPanel(PANEL, {
		blockIds: [id],
		anchor: () => viewsOf(editor).get(id)?.[0]?.el,
		data: target,
	});
}

/** Code that says it is Mermaid, from before there was this plugin or from elsewhere. */
const isCode = ({ type, props }: Block) =>
	type === "code" && /^mermaid$/i.test(String(props.language ?? ""));
const textOf = ({ content }: Block) =>
	(content ?? []).map(({ text }) => text).join("");
const sourceOf = (block: Block) =>
	bare(textOf(block) || String(block.props.code ?? ""));

const KEYWORDS = [
	"mermaid",
	"diagram",
	"flowchart",
	"mindmap",
	"gantt",
	"图表",
	"流程图",
	"时序图",
	"思维导图",
	"甘特图",
	"画图",
	"tubiao",
	"liuchengtu",
	"siweidaotu",
];

export type MermaidPlugin = ReturnType<typeof mermaidPlugin>;

/**
 * ```ts
 * createEditor("#editor", { plugins: [mermaidPlugin()] });
 * ```
 */
export function mermaidPlugin() {
	const copied = new WeakSet<Editor>();
	const target = (editor: Editor) =>
		editor.getTargets().find(({ type }) => type === TYPE);
	const targetCode = (editor: Editor) => editor.getTargets().find(isCode);
	const [block] = mermaidReader.blocks;
	return {
		name: TYPE,
		messages,
		blocks: [
			{
				...block,
				render: view(open),
				toolbar: {
					items: ["mermaid-edit", "mermaid-copy"],
					frame: ".fo-mermaid-view",
				},
				// It is among the plugin's own items, to be opened at once.
				slash: false as const,
			},
		],
		panels: {
			[PANEL]: {
				title: "mermaid.title",
				follows: true,
				render: (el: HTMLElement, ctx: PanelContext) => mermaidPanel(el, ctx),
			},
		},
		slash: [
			{
				id: "mermaid",
				label: "mermaid.block",
				icon: icons.diagram,
				hint: "```mermaid",
				keywords: KEYWORDS,
				run: (editor: Editor) => open(editor, editor.insertBlock(TYPE)),
			},
		],
		inputRules: [
			{
				match: /^```mermaid$/i,
				types: ["paragraph"],
				apply: (_match: RegExpMatchArray, block: Block) =>
					/^```mermaid$/i.test(textOf(block))
						? { type: TYPE, props: { code: "" }, after: open }
						: null,
			},
		],
		buttons: [
			{
				key: "mermaid-edit",
				title: "mermaid.edit",
				icon: icons.edit,
				in: {},
				onClick(editor: Editor) {
					const block = target(editor);
					if (block) open(editor, block.id);
				},
				/** What is wrong can be read before it is opened. */
				state(editor: Editor) {
					const block = target(editor);
					const error = block && mermaidError(codeOf(block));
					return error
						? { icon: icons.wrong, title: say(editor, error) }
						: null;
				},
			},
			{
				key: "mermaid-copy",
				title: "mermaid.copy",
				icon: icons.copy,
				in: {},
				visible: (editor: Editor) => {
					const block = target(editor);
					return Boolean(block && codeOf(block));
				},
				state: (editor: Editor) =>
					copied.has(editor)
						? { icon: icons.check, title: "mermaid.copied" }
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
				key: "mermaid-draw",
				title: "mermaid.draw",
				icon: icons.diagram,
				in: { block: { types: ["code"] } },
				visible: (editor: Editor) => Boolean(targetCode(editor)),
				onClick(editor: Editor) {
					const block = targetCode(editor);
					if (!block) return;
					const code = sourceOf(block);
					editor.updateBlocks([block.id], { type: TYPE, props: { code } });
				},
			},
		],
		keys: {
			"Mod-Shift-e": {
				label: "mermaid.open",
				run(editor: Editor) {
					const block = selected(editor);
					if (block) open(editor, block.id);
					return Boolean(block);
				},
			},
		},
		keyHelp: {
			title: "mermaid.title",
			items: [{ keys: "```mermaid", label: "mermaid.type" }],
		},
		/** Code of a page or a file that says it is Mermaid, and can be drawn. */
		transformPasted: (blocks: Block[]) =>
			blocks.map((block) => {
				if (!isCode(block)) return block;
				const code = sourceOf(block);
				if (!code || draw(code)?.error) return block;
				return { id: block.id, type: TYPE, props: { code } };
			}),
	};
}
