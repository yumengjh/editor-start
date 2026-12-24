/**
 * Built-in block types. Each block type is a schema (Markdown/HTML, editing
 * behaviour) plus a view; register more the same way to extend the editor.
 */
import type { CSSProperties } from "react";
import "./schemas";
import { hasSizes, leadingSize } from "../model/inline";
import { indentOf } from "../model/schema";
import { useStore, useT } from "../ui/context";
import { Icons } from "../ui/icons";
import { CodeBlock } from "./CodeBlock";
import { AttachmentBlock, DividerBlock, ImageBlock } from "./MediaBlocks";
import { CALLOUT_VARIANTS, type CalloutVariant, calloutVariant } from "./props";
import {
	type BlockViewProps,
	registerBuiltInView,
	registerSlashItem,
	registerTextBlock,
} from "./registry";
import { StickerBlock } from "./StickerBlock";
import { emptyTable } from "./schemas";
import { TableBlock } from "./TableBlock";

/* ------------------------------------------------------------------ */
/* Text block decorations                                              */
/* ------------------------------------------------------------------ */

registerTextBlock("paragraph", {
	placeholder: () => "placeholder.paragraph",
});

registerTextBlock<{ level: number }>("heading", {
	className: (b) => `h${b.props.level}`,
	placeholder: (b) => `placeholder.h${Math.min(b.props.level, 6)}`,
	role: (b) => ({ role: "heading", level: b.props.level }),
	multiline: false,
});

registerTextBlock("quote", {
	placeholder: () => "placeholder.quote",
});

const BULLETS = ["•", "◦", "▪"];

function BulletPrefix({ block }: BlockViewProps) {
	return (
		<span className="fo-marker" contentEditable={false}>
			{BULLETS[indentOf(block) % BULLETS.length]}
		</span>
	);
}

function NumberPrefix({ ordinal }: BlockViewProps) {
	return (
		<span className="fo-marker num" contentEditable={false}>
			{ordinal}.
		</span>
	);
}

function TodoPrefix({
	block,
	readOnly,
	startSize,
}: BlockViewProps & { startSize?: string }) {
	const store = useStore();
	const size = leadingSize(block.content) ?? startSize;
	const t = useT();
	const checked = Boolean(block.props.checked);
	return (
		// biome-ignore lint/a11y/useSemanticElements: a button keeps the caret in the text while toggling
		<button
			type="button"
			className={`fo-todo-box${checked ? " checked" : ""}`}
			style={size ? ({ "--fo-todo-size": size } as CSSProperties) : undefined}
			role="checkbox"
			aria-checked={checked}
			aria-label={t("blocks.todo")}
			disabled={readOnly}
			contentEditable={false}
			onMouseDown={(e) => e.preventDefault()}
			onClick={() => store.updateProps(block.id, { checked: !checked })}
		>
			{checked ? <Icons.Check size={12} strokeWidth={2.6} /> : null}
		</button>
	);
}

const CALLOUT_ICONS: Record<CalloutVariant, typeof Icons.Info> = {
	note: Icons.Info,
	tip: Icons.Bulb,
	warning: Icons.Warning,
	danger: Icons.Danger,
};

function CalloutPrefix({ block, readOnly }: BlockViewProps) {
	const store = useStore();
	const t = useT();
	const variant = calloutVariant(block.props.variant);
	const Icon = CALLOUT_ICONS[variant];
	const next =
		CALLOUT_VARIANTS[
			(CALLOUT_VARIANTS.indexOf(variant) + 1) % CALLOUT_VARIANTS.length
		];
	return (
		<button
			type="button"
			className="fo-callout-icon"
			contentEditable={false}
			disabled={readOnly}
			title={t("callout.switch", { name: t(`callout.${next}`) })}
			onMouseDown={(e) => e.preventDefault()}
			onClick={() => store.updateProps(block.id, { variant: next })}
		>
			<Icon size={17} />
		</button>
	);
}

registerTextBlock("bulleted", {
	Prefix: BulletPrefix,
	placeholder: () => "placeholder.list",
});
registerTextBlock("numbered", {
	Prefix: NumberPrefix,
	placeholder: () => "placeholder.list",
});
registerTextBlock("todo", {
	Prefix: TodoPrefix,
	className: (b, startSize) =>
		`${b.props.checked ? "done" : ""}${startSize || hasSizes(b.content) ? " sized" : ""}`,
	placeholder: () => "placeholder.todo",
});
registerTextBlock<{ variant: CalloutVariant }>("callout", {
	Prefix: CalloutPrefix,
	className: (b) => `fo-callout-${calloutVariant(b.props.variant)}`,
	placeholder: () => "placeholder.callout",
});

/* ------------------------------------------------------------------ */
/* Custom views                                                        */
/* ------------------------------------------------------------------ */

registerBuiltInView("code", CodeBlock);
registerBuiltInView("divider", DividerBlock);
registerBuiltInView("image", ImageBlock);
registerBuiltInView("sticker", StickerBlock);
registerBuiltInView("attachment", AttachmentBlock);
registerBuiltInView("table", TableBlock);

/* ------------------------------------------------------------------ */
/* Slash menu                                                          */
/* ------------------------------------------------------------------ */

registerSlashItem({
	id: "paragraph",
	label: "blocks.paragraph",
	icon: Icons.Text,
	keywords: ["text", "p", "wenben", "正文", "文本"],
	group: "basic",
	type: "paragraph",
	turnInto: true,
});
registerSlashItem({
	id: "h1",
	label: "blocks.h1",
	icon: Icons.H1,
	keywords: ["heading", "title", "h1", "biaoti", "标题"],
	group: "basic",
	type: "heading",
	props: { level: 1 },
	hint: "#",
	turnInto: true,
});
registerSlashItem({
	id: "h2",
	label: "blocks.h2",
	icon: Icons.H2,
	keywords: ["heading", "subtitle", "h2", "biaoti", "标题"],
	group: "basic",
	type: "heading",
	props: { level: 2 },
	hint: "##",
	turnInto: true,
});
registerSlashItem({
	id: "h3",
	label: "blocks.h3",
	icon: Icons.H3,
	keywords: ["heading", "h3", "biaoti", "标题"],
	group: "basic",
	type: "heading",
	props: { level: 3 },
	hint: "###",
	turnInto: true,
});
registerSlashItem({
	id: "bulleted",
	label: "blocks.bulleted",
	icon: Icons.Bullet,
	keywords: ["list", "ul", "bullet", "liebiao", "列表", "无序"],
	group: "list",
	type: "bulleted",
	hint: "-",
	turnInto: true,
});
registerSlashItem({
	id: "numbered",
	label: "blocks.numbered",
	icon: Icons.Numbered,
	keywords: ["list", "ol", "number", "ordered", "liebiao", "列表", "有序"],
	group: "list",
	type: "numbered",
	hint: "1.",
	turnInto: true,
});
registerSlashItem({
	id: "todo",
	label: "blocks.todo",
	icon: Icons.Todo,
	keywords: ["todo", "task", "check", "daiban", "待办", "任务"],
	group: "list",
	type: "todo",
	hint: "[]",
	turnInto: true,
});
registerSlashItem({
	id: "quote",
	label: "blocks.quote",
	icon: Icons.Quote,
	keywords: ["quote", "blockquote", "yinyong", "引用"],
	group: "basic",
	type: "quote",
	hint: ">",
	turnInto: true,
});
registerSlashItem({
	id: "callout",
	label: "blocks.callout",
	icon: Icons.Info,
	keywords: [
		"callout",
		"note",
		"tip",
		"warning",
		"alert",
		"tishi",
		"提示",
		"标注",
	],
	group: "advanced",
	type: "callout",
	hint: "!>",
	kinds: CALLOUT_VARIANTS.map((variant) => ({
		id: variant,
		label: `callout.${variant}`,
		icon: CALLOUT_ICONS[variant],
		props: { variant },
		color: `var(--fo-callout-${variant}-fg)`,
	})),
	turnInto: true,
});
registerSlashItem({
	id: "code",
	label: "blocks.code",
	icon: Icons.Code,
	keywords: ["code", "pre", "daima", "代码"],
	group: "advanced",
	type: "code",
	hint: "```",
	turnInto: true,
});
registerSlashItem({
	id: "table",
	label: "blocks.table",
	icon: Icons.Table,
	keywords: ["table", "grid", "biaoge", "表格"],
	group: "advanced",
	type: "table",
	props: emptyTable(),
});
registerSlashItem({
	id: "image",
	label: "blocks.image",
	icon: Icons.Image,
	keywords: ["image", "picture", "img", "tupian", "图片"],
	group: "media",
	type: "image",
});
registerSlashItem({
	id: "attachment",
	label: "blocks.attachment",
	icon: Icons.Paperclip,
	keywords: [
		"attachment",
		"file",
		"upload",
		"fujian",
		"wenjian",
		"附件",
		"文件",
	],
	group: "media",
	type: "attachment",
});
registerSlashItem({
	id: "emoji",
	label: "emoji.title",
	icon: Icons.Smile,
	keywords: ["emoji", "smile", "biaoqing", "表情"],
	group: "media",
	type: "emoji",
	action: "emoji",
});
registerSlashItem({
	id: "divider",
	label: "blocks.divider",
	icon: Icons.Divider,
	keywords: ["divider", "hr", "line", "fengexian", "分割线"],
	group: "media",
	type: "divider",
	hint: "---",
});

export { getBlockView, getDecoration, getSlashItems } from "./registry";
