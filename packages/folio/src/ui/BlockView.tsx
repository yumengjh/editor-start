import { memo, type PointerEvent as ReactPointerEvent } from "react";
import { getBlockView } from "../blocks/registry";
import { TextBlock } from "../blocks/TextBlock";
import { hasContent, indentOf } from "../model/schema";
import type { Block } from "../model/types";
import { useIsActive, useIsSelected, useRuntime } from "./context";
import { Icons } from "./icons";

interface BlockViewProps {
	block: Block;
	index: number;
	ordinal: number;
	readOnly: boolean;
	sourceCursor?: boolean;
	onHandleDown(e: ReactPointerEvent, id: string): void;
}

function BlockViewImpl({
	block,
	index,
	ordinal,
	readOnly,
	sourceCursor,
	onHandleDown,
}: BlockViewProps) {
	const { t, options } = useRuntime();
	// Per-block subscriptions: a selection or focus change re-renders only the blocks it affects.
	const selected = useIsSelected(block.id);
	const active = useIsActive(block.id);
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

	return (
		<div
			className={`fo-blk fo-blk-${block.type}${selected ? " selected" : ""}${active ? " active" : ""}${sourceCursor ? " fo-source-cursor" : ""}`}
			data-block-id={block.id}
			data-lh={lineHeight ? "" : undefined}
			style={style}
		>
			{!readOnly && options.blockHandles && (
				<div className="fo-blk-gutter" contentEditable={false}>
					<button
						type="button"
						className="fo-gutter-btn fo-grip"
						tabIndex={-1}
						title={t("gutter.drag")}
						onPointerDown={(e) => onHandleDown(e, block.id)}
					>
						<Icons.Grip size={16} />
					</button>
				</div>
			)}
			<div className="fo-blk-body">{body}</div>
		</div>
	);
}

export const BlockView = memo(BlockViewImpl);
