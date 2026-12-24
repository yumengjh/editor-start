import {
	type KeyboardEvent,
	memo,
	useCallback,
	useLayoutEffect,
	useRef,
} from "react";
import type { PastePayload } from "../dom/paste";
import { caretOnFirstLine, caretOnLastLine, caretRect } from "../dom/selection";
import { deleteRange, lengthOf, textOf } from "../model/inline";
import { createBlock, getSchema } from "../model/schema";
import type { Run } from "../model/types";
import {
	backspaceAtStart,
	deleteAtEnd,
	duplicateBlocks,
	focusSibling,
	indent,
	insertBlocksAt,
	moveBy,
	splitBlock,
	startSizeOf,
	turnInto,
} from "../store/commands";
import { useEditor, useRuntime } from "../ui/context";
import { useLooks } from "../ui/domView";
import { applyRules, transformPasted } from "../ui/plugins/extras";
import {
	type ChangeInfo,
	type RichApi,
	RichText,
	type RichTextHandle,
} from "../ui/RichText";
import { type BlockViewProps, getDecoration } from "./registry";

/** Markdown prefixes that convert a block while typing, e.g. "## ". */
const PREFIX_RULES: Array<{
	re: RegExp;
	from: string[];
	to: (m: RegExpMatchArray) => {
		type: string;
		props?: Record<string, unknown>;
	};
}> = [
	{
		re: /^(#{1,6}) $/,
		from: ["paragraph", "heading"],
		to: (m) => ({ type: "heading", props: { level: m[1].length } }),
	},
	{ re: /^[-*+] $/, from: ["paragraph"], to: () => ({ type: "bulleted" }) },
	{
		re: /^(\d{1,4})[.)] $/,
		from: ["paragraph"],
		to: (m) => ({
			type: "numbered",
			props: m[1] === "1" ? {} : { start: Number(m[1]) },
		}),
	},
	{
		re: /^(?:[-*+] )?\[([ xX]?)\] $/,
		from: ["paragraph", "bulleted"],
		to: (m) => ({
			type: "todo",
			props: { checked: m[1].toLowerCase() === "x" },
		}),
	},
	{ re: /^> $/, from: ["paragraph"], to: () => ({ type: "quote" }) },
	{
		re: /^!> $/,
		from: ["paragraph", "quote"],
		to: () => ({ type: "callout" }),
	},
];

const HEADING_KEYS = ["0", "1", "2", "3", "4", "5", "6"];

function TextBlockImpl(props: BlockViewProps) {
	const { block, readOnly } = props;
	const runtime = useRuntime();
	const { store, t, options, uploads, api: editor, extras } = runtime;
	const slashController = runtime.slash;
	const handle = useRef<RichTextHandle>(null);
	const deco = getDecoration(block.type) ?? {};
	const typewriter = useEditor((s) => s.settings.typewriter);
	const id = block.id;

	useLayoutEffect(
		() =>
			store.registerFocus(id, (position) => {
				handle.current?.focus(position);
				return true;
			}),
		[store, id],
	);

	const afterInput = useCallback(
		(runs: Run[], info: ChangeInfo) => {
			const text = textOf(runs);
			const caret = info.caret;
			const current = store.get(id);
			if (!current) return;

			// "---" typed on an empty line: that line becomes the divider. Smart
			// punctuation (on by default on iPhones) has made a dash of the first two.
			if (
				options.markdownShortcuts &&
				info.inputType === "insertText" &&
				info.data === "-" &&
				current.type === "paragraph" &&
				/^(?:--|[—–])-$/.test(text)
			) {
				const index = store.indexOf(id);
				const next = store.state.blocks[index + 1];
				const reuse =
					next?.type === "paragraph" && lengthOf(next.content) === 0;
				const para = reuse ? next : createBlock("paragraph");
				store.splice(
					index,
					1,
					reuse ? [createBlock("divider")] : [createBlock("divider"), para],
					{
						focus: { blockId: para.id, position: "start" },
					},
				);
				return;
			}

			// Slash menu
			const slash = store.state.slash;
			if (
				options.slashMenu &&
				info.inputType === "insertText" &&
				info.data === "/"
			) {
				const before = text[caret - 2];
				if (caret === 1 || before === undefined || /\s/.test(before)) {
					const rect = caretRect();
					if (rect) {
						store.setSlash({
							blockId: id,
							from: caret - 1,
							query: "",
							rect: { left: rect.left, top: rect.top, bottom: rect.bottom },
						});
					}
					return;
				}
			}
			if (slash && slash.blockId === id) {
				const query = text.slice(slash.from + 1, caret);
				if (
					caret <= slash.from ||
					text[slash.from] !== "/" ||
					/[\n]/.test(query) ||
					query.length > 32
				) {
					store.setSlash(null);
				} else if (query !== slash.query) {
					store.setSlash({ ...slash, query });
				}
			}

			// What plugins make of it, also of what a phone's keyboard composed
			if (
				extras.rules.length &&
				/^insert(?:Composition)?Text$/.test(info.inputType ?? "") &&
				applyRules(extras.rules, store, current, runs, caret)
			)
				return;

			// Block-level Markdown prefixes
			if (
				options.markdownShortcuts &&
				info.inputType === "insertText" &&
				info.data === " "
			) {
				const prefix = text.slice(0, caret);
				for (const rule of PREFIX_RULES) {
					const m = prefix.match(rule.re);
					if (!m || !rule.from.includes(current.type)) continue;
					const { type, props: extra } = rule.to(m);
					const schema = getSchema(type);
					if (!schema) continue;
					const content = deleteRange(runs, 0, caret);
					store.update(
						id,
						(b) => ({
							...b,
							type,
							content,
							props: {
								...schema.defaults(),
								...(schema.indentable
									? { indent: Number(b.props.indent ?? 0) }
									: {}),
								...extra,
							},
						}),
						{ focus: { blockId: id, position: 0 } },
					);
					return;
				}
			}
		},
		[store, id, options, extras],
	);

	const onChange = useCallback(
		(runs: Run[], info: ChangeInfo) => {
			store.update(id, (b) => ({ ...b, content: runs }), {
				coalesce: `text:${id}`,
			});
			store.caret = { blockId: id, position: info.caret };
			afterInput(runs, info);
			if (typewriter) centerCaret(handle.current?.el());
		},
		[store, id, afterInput, typewriter],
	);

	const onEnter = useCallback(
		(api: RichApi) => {
			if (store.state.slash?.blockId === id && slashController.current) {
				slashController.current.choose();
				return;
			}
			const sel = api.offsets() ?? { start: 0, end: 0 };
			const current = store.get(id);
			if (!current) return;
			const text = textOf(api.runs());
			if (current.type === "paragraph" && options.markdownShortcuts) {
				const fence = text.match(/^```([\w+#.-]*)$/);
				if (fence) {
					store.update(
						id,
						() => ({
							id,
							type: "code",
							props: { language: fence[1], code: "" },
						}),
						{
							focus: { blockId: id, position: "start" },
						},
					);
					return;
				}
				if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(text)) {
					const next = createBlock("paragraph");
					store.splice(store.indexOf(id), 1, [createBlock("divider"), next], {
						focus: { blockId: next.id, position: "start" },
					});
					return;
				}
			}
			splitBlock(store, id, sel.start, sel.end);
		},
		[store, id, options, slashController],
	);

	const onDeleteOut = useCallback(
		(dir: -1 | 1) => {
			if (dir < 0) backspaceAtStart(store, id);
			else deleteAtEnd(store, id);
			return true;
		},
		[store, id],
	);

	// biome-ignore lint/correctness/useExhaustiveDependencies: slashController is a ref read at call time
	const onKeyDown = useCallback(
		(e: KeyboardEvent<HTMLDivElement>, api: RichApi) => {
			const mod = e.metaKey || e.ctrlKey;
			const slashOpen =
				store.state.slash?.blockId === id && slashController.current;
			if (slashOpen) {
				if (e.key === "ArrowDown" || e.key === "ArrowUp") {
					e.preventDefault();
					slashController.current?.move(e.key === "ArrowDown" ? 1 : -1);
					return;
				}
				if (e.key === "Tab") {
					e.preventDefault();
					slashController.current?.choose();
					return;
				}
				if (e.key === "Escape") {
					e.preventDefault();
					store.setSlash(null);
					return;
				}
			}
			const sel = api.offsets();
			const len = lengthOf(api.runs());
			const collapsed = sel && sel.start === sel.end;
			const current = store.get(id);
			if (!current) return;

			if (e.key === "Backspace" && !mod && collapsed && sel.start === 0) {
				e.preventDefault();
				backspaceAtStart(store, id);
				return;
			}
			if (e.key === "Delete" && collapsed && sel.end === len) {
				e.preventDefault();
				deleteAtEnd(store, id);
				return;
			}
			if (e.key === "Tab" && !mod) {
				e.preventDefault();
				indent(store, id, e.shiftKey ? -1 : 1);
				return;
			}
			if (
				e.altKey &&
				e.shiftKey &&
				(e.key === "ArrowUp" || e.key === "ArrowDown")
			) {
				e.preventDefault();
				moveBy(store, [id], e.key === "ArrowUp" ? -1 : 1);
				return;
			}
			if (!mod && !e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
				const up = e.key === "ArrowUp";
				// Shift + ↑/↓ past the first / last line is a cross-block text
				// selection (ui/selection); within the block it is native.
				if (e.shiftKey) return;
				const edge = up ? caretOnFirstLine(api.el) : caretOnLastLine(api.el);
				if (!edge) return;
				const rect = caretRect(api.el);
				const moved = focusSibling(
					store,
					id,
					up ? -1 : 1,
					rect ? { x: rect.left, edge: up ? "bottom" : "top" } : undefined,
				);
				if (moved) e.preventDefault();
				return;
			}
			if (!e.shiftKey && !mod && collapsed) {
				if (e.key === "ArrowLeft" && sel.start === 0) {
					if (focusSibling(store, id, -1, "end")) e.preventDefault();
					return;
				}
				if (e.key === "ArrowRight" && sel.end === len) {
					if (focusSibling(store, id, 1, "start")) e.preventDefault();
					return;
				}
			}
			if (e.key === "Escape") {
				e.preventDefault();
				api.el.blur();
				store.select([id]);
				return;
			}
			if (mod && e.key.toLowerCase() === "a" && !e.shiftKey) {
				if (len === 0 || (sel && sel.start === 0 && sel.end === len)) {
					e.preventDefault();
					api.el.blur();
					store.selectAllBlocks();
				}
				return;
			}
			if (mod && e.key.toLowerCase() === "d") {
				e.preventDefault();
				duplicateBlocks(store, [id]);
				return;
			}
			if (mod && e.key === "Enter" && current.type === "todo") {
				e.preventDefault();
				store.updateProps(id, { checked: !current.props.checked });
				return;
			}
			if (mod && e.altKey && HEADING_KEYS.includes(e.key)) {
				e.preventDefault();
				const level = Number(e.key);
				turnInto(
					store,
					id,
					level === 0 ? "paragraph" : "heading",
					level === 0 ? {} : { level },
				);
				return;
			}
			if (mod && e.shiftKey && /^Digit[789]$/.test(e.code)) {
				e.preventDefault();
				const type = { Digit7: "numbered", Digit8: "bulleted", Digit9: "todo" }[
					e.code
				] as string;
				turnInto(store, id, current.type === type ? "paragraph" : type);
			}
		},
		[store, id],
	);

	const onPaste = useCallback(
		(payload: PastePayload, api: RichApi) => {
			const sel = api.offsets() ?? { start: 0, end: 0 };
			if (payload.kind === "files") {
				const { blocks, start } = uploads.prepare(payload.files);
				if (!blocks.length) return true;
				const current = store.get(id);
				const empty =
					current?.type === "paragraph" && lengthOf(current.content) === 0;
				const index = store.indexOf(id);
				store.splice(empty ? index : index + 1, empty ? 1 : 0, blocks);
				api.el.blur();
				store.select([blocks[blocks.length - 1].id]);
				start();
				return true;
			}
			if (payload.kind === "blocks") {
				const wanted = transformPasted(extras, payload, editor);
				const [only] = wanted.blocks;
				if (
					wanted === payload &&
					wanted.blocks.length === 1 &&
					only.type === "paragraph"
				)
					return false;
				insertBlocksAt(store, id, sel.start, sel.end, wanted.blocks);
				return true;
			}
			return false;
		},
		[store, id, uploads, extras, editor],
	);

	const onFocus = useCallback(() => {
		store.setActive(id);
		// A cross-block text selection keeps focus in its start block.
		store.clearSelection("blocks");
	}, [store, id]);

	const onBlur = useCallback(() => {
		if (store.state.slash?.blockId === id) store.setSlash(null);
		if (store.state.activeId === id) store.setActive(null);
	}, [store, id]);

	const Prefix = deco.Prefix;
	const startSize = startSizeOf(store, block);
	const aria = deco.role?.(block) ?? {};
	const { looks, slot } = useLooks(block.type);
	const hint = looks.reduce(
		(all, look) => look.placeholder?.(block) ?? all,
		deco.placeholder?.(block),
	);
	return (
		<div
			className={`fo-tb fo-tb-${block.type} ${deco.className?.(block, startSize) ?? ""}`}
		>
			{slot("prefix", props) ??
				(Prefix ? <Prefix {...props} startSize={startSize} /> : null)}
			<RichText
				handle={handle}
				value={block.content ?? []}
				startSize={startSize}
				onChange={onChange}
				onEnter={onEnter}
				onDeleteOut={onDeleteOut}
				onKeyDown={onKeyDown}
				onPaste={onPaste}
				onFocus={onFocus}
				onBlur={onBlur}
				readOnly={readOnly}
				multiline={deco.multiline ?? true}
				placeholder={
					options.placeholder === false
						? undefined
						: block.type === "paragraph" && options.placeholder !== undefined
							? options.placeholder
							: hint && t(hint)
				}
				role={aria.role}
				ariaLevel={aria.level}
			/>
			{slot("end", props)}
			{slot("below", props)}
		</div>
	);
}

function centerCaret(el?: HTMLElement | null) {
	if (!el) return;
	const scroller = el.closest<HTMLElement>("[data-scroller]");
	const rect = caretRect(el);
	if (!scroller || !rect) return;
	const box = scroller.getBoundingClientRect();
	const target = box.top + box.height * 0.42;
	scroller.scrollTop += rect.top - target;
}

export const TextBlock = memo(TextBlockImpl);
