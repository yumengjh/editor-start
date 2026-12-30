import {
	memo,
	type ReactNode,
	type PointerEvent as ReactPointerEvent,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { type BlockTap, getBlockTap, getBlockView } from "../blocks/registry";
import { TextBlock } from "../blocks/TextBlock";
import { hasContent, indentOf } from "../model/schema";
import { floats } from "../model/sticker";
import type { Block } from "../model/types";
import {
	useEditor,
	useIsActive,
	useIsSelected,
	useRuntime,
	useStore,
} from "./context";
import { useLooks } from "./domView";
import { glideHandle, hasSizes, placeHandle } from "./handle";
import { Icons } from "./icons";
import { Coming } from "./review/Frame";

/** Fields one types in, as opposed to checkboxes and sliders. */
const TYPING =
	"input:not([type=checkbox], [type=radio], [type=range], [type=button], [type=submit], [type=color], [type=file]), textarea, select, [contenteditable]:not([contenteditable=false])";

/**
 * The body of a block added by the host. Whatever is drawn in it, the block
 * can be selected with a finger (`data-tap`, see style.css and BlockList) and
 * by moving the caret to it, without the block having to know.
 */
function CustomBody({
	id,
	tap,
	selected,
	children,
}: {
	id: string;
	tap: BlockTap;
	selected: boolean;
	children: ReactNode;
}) {
	const store = useStore();
	const [typing, setTyping] = useState(false);
	// Effects of the block's own view ran before: its handler comes first.
	useLayoutEffect(
		() => store.registerFocus(id, () => false, true),
		[store, id],
	);
	const unselected = tap !== "content" && !selected && !typing;
	const first = tap === "select" && unselected;
	const pointer = useRef("");
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: only notes the focus of the controls inside
		<div
			className="fo-blk-body"
			data-tap={first ? "first" : "through"}
			// Before what is in it: a tap that selects must not press it as well.
			onPointerDownCapture={(e) => {
				pointer.current = e.pointerType;
			}}
			onClickCapture={(e) => {
				if (tap !== "parts" || !unselected || pointer.current !== "touch")
					return;
				const { target } = e;
				if (target instanceof Element && target.closest("[data-live]")) return;
				e.stopPropagation();
				e.preventDefault();
				(document.activeElement as HTMLElement | null)?.blur();
				store.select([id]);
			}}
			onFocus={(e) => {
				if (!e.target.matches(TYPING)) return;
				setTyping(true);
				store.clearSelection();
			}}
			onBlur={() => setTyping(false)}
		>
			{children}
		</div>
	);
}

interface BlockViewProps {
	block: Block;
	index: number;
	ordinal: number;
	readOnly: boolean;
	sourceCursor?: boolean;
	/** In the editor itself: it may be hidden, and rows of plugins follow it. */
	live?: boolean;
	/** What is proposed here, for the style sheet. */
	mark?: string;
	/** A change is about to appear at it, and how. */
	coming?: string;
	/** A change that conflicts with it is right below, in one frame with it. */
	held?: string;
	/** It is one of the changes, and written in: `whole` if all that is said about it stays. */
	writing?: "whole" | "only";
	/** What is drawn for that before the text and after it. */
	over?: React.ReactNode;
	under?: React.ReactNode;
	onHandleDown(e: ReactPointerEvent, id: string): void;
}

function BlockViewImpl({
	block,
	index,
	ordinal,
	readOnly,
	sourceCursor,
	live = false,
	mark,
	coming,
	held,
	writing,
	over,
	under,
	onHandleDown,
}: BlockViewProps) {
	const { t, options } = useRuntime();
	// Per-block subscriptions: a selection or focus change re-renders only the blocks it affects.
	const selected = useIsSelected(block.id);
	const active = useIsActive(block.id);
	const hidden = useEditor(
		(s) => s.hidden.has(block.id) && live && s.activeId !== block.id,
	);
	const { looks, slot } = useLooks(block.type);
	const Custom = getBlockView(block.type);
	const text = hasContent(block);
	const indent = indentOf(block);
	const align = text ? (block.props.align as string | undefined) : undefined;
	const lineHeight = text ? Number(block.props.lineHeight) || 0 : 0;
	const style =
		indent || align || lineHeight
			? ({
					...(indent ? { "--indent": indent } : {}),
					...(lineHeight ? { "--lh": lineHeight } : {}),
					...(align ? { textAlign: align } : {}),
				} as React.CSSProperties)
			: undefined;

	const handle = !readOnly && options.blockHandles;
	const root = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		const el = root.current;
		if (!el || !handle || !(selected || el.matches(":hover"))) return;
		// Usually the style sheet has it right: many may be selected at once.
		const gutter = el.firstElementChild as HTMLElement | null;
		if (hasSizes(block) || gutter?.style.top || writing) placeHandle(el);
	}, [block, selected, handle, writing]);

	const slotProps = { block, index, ordinal, readOnly };
	if (hidden)
		return (
			<div className="fo-blk" data-block-id={block.id} data-hidden="">
				{slot("after", slotProps)}
			</div>
		);

	const tap = text || readOnly || !Custom ? undefined : getBlockTap(block.type);

	let body: React.ReactNode;
	if (text) {
		body = (
			<TextBlock
				block={block}
				index={index}
				ordinal={ordinal}
				readOnly={readOnly}
			/>
		);
	} else if (Custom) {
		body = (
			<Custom
				block={block}
				index={index}
				ordinal={ordinal}
				readOnly={readOnly}
			/>
		);
	} else {
		body = (
			<div className="fo-unknown-block" data-select-on-click="">
				<Icons.Code size={14} /> {t("blocks.unknown", { type: block.type })}
			</div>
		);
	}

	const extra = looks.map((look) => look.className?.(block)).filter(Boolean);
	return (
		<div
			ref={root}
			className={`fo-blk fo-blk-${block.type}${selected ? " selected" : ""}${active ? " active" : ""}${sourceCursor ? " fo-source-cursor" : ""}${extra.length ? ` ${extra.join(" ")}` : ""}`}
			data-block-id={block.id}
			data-lh={lineHeight ? "" : undefined}
			data-review={mark}
			data-coming={coming}
			data-review-held={held}
			data-review-writing={writing}
			data-floats={floats(block) ? "" : undefined}
			style={style}
			onPointerEnter={
				handle
					? (e) => {
							if (text) placeHandle(e.currentTarget);
							glideHandle(e.currentTarget);
						}
					: undefined
			}
		>
			{handle && (
				<div
					className="fo-blk-gutter"
					data-middle={text ? undefined : ""}
					contentEditable={false}
				>
					<button
						type="button"
						className="fo-gutter-btn fo-grip"
						tabIndex={-1}
						title={t("gutter.drag")}
						onPointerDown={(e) => onHandleDown(e, block.id)}
					>
						<Icons.Grip size={20} />
					</button>
				</div>
			)}
			{over}
			{tap ? (
				<CustomBody id={block.id} tap={tap} selected={selected}>
					{body}
				</CustomBody>
			) : (
				<div className="fo-blk-body">{body}</div>
			)}
			{under}
			{text ? null : slot("below", slotProps)}
			{live ? slot("after", slotProps) : null}
			{held ? (
				<span className="fo-review-side" contentEditable={false}>
					{t("review.side.now")}
				</span>
			) : null}
			{coming ? <Coming coming={coming} /> : null}
		</div>
	);
}

export const BlockView = memo(BlockViewImpl);
