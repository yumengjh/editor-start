import { Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import { offeredSlashItems, type SlashItem } from "../blocks/registry";
import { emptyTable } from "../blocks/schemas";
import { markOf } from "../model/textStyles";
import type { BlockProps } from "../model/types";
import type { CustomItem, ToolbarItem } from "../options";
import type { PluginTextStyle } from "../plugin";
import { CustomButton } from "./CustomButton";
import { useEditor, useRuntime } from "./context";
import { Dropdown, keepFocus, MenuItem } from "./Dropdown";
import { type Anchor, buttonAnchor } from "./floating";
import { type IconComponent, Icons } from "./icons";
import { KindRows } from "./Kinds";
import { placeItems } from "./plugins/place";
import { useButtons } from "./plugins/useButtons";
import {
	AlignSelect,
	ChoiceSelect,
	ColorControl,
	FontSizeSelect,
	LineHeightSelect,
	PaletteControl,
	WeightSelect,
} from "./StyleControls";
import { TableSizePicker } from "./TableSizePicker";
import { DEFAULT_LINE_HEIGHT, type InlineMark, useFormat } from "./useFormat";

const GROUPS: SlashItem["group"][] = ["basic", "list", "advanced", "media"];
export const MARKS: Record<
	InlineMark,
	{ Icon: IconComponent; label: string; kbd: string }
> = {
	bold: { Icon: Icons.Bold, label: "format.bold", kbd: "B" },
	italic: { Icon: Icons.Italic, label: "format.italic", kbd: "I" },
	underline: { Icon: Icons.Underline, label: "format.underline", kbd: "U" },
	strike: { Icon: Icons.Strike, label: "format.strike", kbd: "⇧X" },
	code: { Icon: Icons.CodeInline, label: "format.code", kbd: "E" },
};
export const BLOCK_BUTTONS: Record<
	string,
	{ type: string; Icon: IconComponent; label: string; props?: BlockProps }
> = {
	bulleted: { type: "bulleted", Icon: Icons.Bullet, label: "blocks.bulleted" },
	numbered: {
		type: "numbered",
		Icon: Icons.Numbered,
		label: "blocks.numbered",
	},
	todo: { type: "todo", Icon: Icons.Todo, label: "blocks.todo" },
	quote: { type: "quote", Icon: Icons.Quote, label: "blocks.quote" },
	callout: { type: "callout", Icon: Icons.Info, label: "blocks.callout" },
	codeBlock: { type: "code", Icon: Icons.Code, label: "blocks.code" },
};

export function FormatToolbar({ items: listed }: { items: ToolbarItem[] }) {
	const runtime = useRuntime();
	const items = placeItems(
		placeItems(listed, useButtons(), (button) => button.in.toolbar),
		runtime.extras.textStyles,
		(style) => style.toolbar ?? true,
	);
	const { store, t, mac } = runtime;
	const canUndo = useEditor((s) => s.canUndo);
	const canRedo = useEditor((s) => s.canRedo);
	const mod = mac ? "⌘" : "Ctrl+";
	const readOnly = runtime.options.readOnly;
	const {
		target,
		marks,
		style,
		computedSize,
		computedWeight,
		computed,
		focused,
		painter,
		togglePainter,
		typeItems,
		currentItem,
		toggleMark,
		link,
		clearFormat,
		shiftIndent,
		setType,
		insert,
		applyStyle,
		applyBlockStyle,
		currentAlign,
		currentLineHeight,
		marksEnabled,
		linkEnabled,
		typeEnabled,
		is,
	} = useFormat();

	// Where the tools do not fit they slide sideways, and a mouse only has a
	// wheel that goes up and down.
	const bar = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const outer = bar.current;
		if (!outer) return;
		const onWheel = (e: WheelEvent) => {
			if (e.ctrlKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
			const lines = e.deltaMode === WheelEvent.DOM_DELTA_LINE;
			const by = lines ? e.deltaY * 20 : e.deltaY;
			// Which of the two slides is up to the styles.
			for (const el of [outer.firstElementChild, outer]) {
				const before = el?.scrollLeft;
				el?.scrollBy({ left: by, behavior: "instant" });
				if (el?.scrollLeft !== before) return e.preventDefault();
			}
		};
		outer.addEventListener("wheel", onWheel, { passive: false });
		return () => outer.removeEventListener("wheel", onWheel);
	}, []);

	/* -------------------------------- render --------------------------------- */

	const renderItem = (item: ToolbarItem | PluginTextStyle): ReactNode => {
		if (typeof item === "object" && "css" in item) {
			const Control = item.palette ? PaletteControl : ChoiceSelect;
			return (
				<Control
					of={item}
					current={style[markOf(item)] ?? computed[markOf(item)]}
					disabled={!marksEnabled}
					onPick={(value) => applyStyle(markOf(item), value)}
				/>
			);
		}
		if (typeof item === "object")
			return <CustomButton item={item as CustomItem} keepFocus />;
		if (item === "|") return <span className="fo-sep" />;
		if (item in MARKS) {
			const { Icon, label, kbd } = MARKS[item as InlineMark];
			return (
				<ToolButton
					label={`${t(label)}  ${mod}${kbd}`}
					on={Boolean(marks[item as InlineMark])}
					disabled={!marksEnabled}
					onClick={() => toggleMark(item as InlineMark)}
				>
					<Icon size={20} />
				</ToolButton>
			);
		}
		if (item in BLOCK_BUTTONS) {
			const { type, Icon, label, props } = BLOCK_BUTTONS[item];
			return (
				<ToolButton
					label={t(label)}
					on={is(type)}
					disabled={!typeEnabled}
					onClick={() => setType(type, props)}
				>
					<Icon size={20} />
				</ToolButton>
			);
		}
		switch (item) {
			case "insert":
				return (
					<InsertMenu
						disabled={readOnly}
						onPick={(it, anchor) =>
							it.run
								? it.run(runtime.api)
								: it.action
									? runtime.emoji.current?.(anchor)
									: insert(it.type, it.props, it.id)
						}
					/>
				);
			case "undo":
			case "redo": {
				const undo = item === "undo";
				return (
					<ToolButton
						label={`${t(`help.${item}`)}  ${mod}${undo ? "Z" : "⇧Z"}`}
						disabled={readOnly || !(undo ? canUndo : canRedo)}
						onClick={() => (undo ? store.undo() : store.redo())}
					>
						{undo ? <Icons.Undo size={20} /> : <Icons.Redo size={20} />}
					</ToolButton>
				);
			}
			case "painter":
				return (
					<ToolButton
						label={t("toolbar.painter")}
						on={Boolean(painter)}
						disabled={readOnly || target === "source" || (!focused && !painter)}
						onClick={togglePainter}
					>
						<Icons.Painter size={20} />
					</ToolButton>
				);
			case "clearFormat":
				return (
					<ToolButton
						label={t("toolbar.clearFormat")}
						disabled={!marksEnabled}
						onClick={clearFormat}
					>
						<Icons.Eraser size={20} />
					</ToolButton>
				);
			case "fontSize":
				return (
					<FontSizeSelect
						current={style.size ? Number.parseFloat(style.size) : computedSize}
						disabled={!marksEnabled}
						onPick={(s) => applyStyle("size", s ? `${s}px` : undefined)}
					/>
				);
			case "fontWeight":
				return (
					<WeightSelect
						current={style.weight ? Number(style.weight) : computedWeight}
						disabled={!marksEnabled}
						onPick={(w) => applyStyle("weight", w ? String(w) : undefined)}
					/>
				);
			case "color":
			case "highlight": {
				const key = item === "color" ? "color" : "bg";
				return (
					<ColorControl
						kind={key}
						current={style[key]}
						disabled={!marksEnabled}
						onPick={(c) => applyStyle(key, c)}
					/>
				);
			}
			case "align":
				return (
					<AlignSelect
						current={currentAlign}
						disabled={!typeEnabled}
						onPick={(a) =>
							applyBlockStyle("align", a === "left" ? undefined : a)
						}
					/>
				);
			case "lineHeight":
				return (
					<LineHeightSelect
						current={currentLineHeight}
						disabled={!typeEnabled}
						onPick={(v) =>
							applyBlockStyle(
								"lineHeight",
								v === DEFAULT_LINE_HEIGHT ? undefined : v,
							)
						}
					/>
				);
			case "blockType":
				return (
					<TypeSelect
						items={typeItems}
						current={currentItem}
						disabled={!typeEnabled}
						onPick={(it) => setType(it.type, it.props)}
					/>
				);
			case "link":
				return (
					<ToolButton
						label={`${t("format.link")}  ${mod}K`}
						on={Boolean(marks.link)}
						disabled={!linkEnabled}
						onClick={link}
					>
						<Icons.Link size={20} />
					</ToolButton>
				);
			case "indent":
				return (
					<SplitButton
						label={t("toolbar.indent")}
						menuLabel={t("toolbar.indentMenu")}
						disabled={!typeEnabled}
						onClick={() => shiftIndent(1)}
						icon={<Icons.Indent size={20} />}
					>
						{(close) => (
							<>
								<MenuItem
									icon={<Icons.Indent size={16} />}
									label={t("toolbar.indent")}
									hint={<kbd>Tab</kbd>}
									onClick={() => {
										close();
										shiftIndent(1);
									}}
								/>
								<MenuItem
									icon={<Icons.Outdent size={16} />}
									label={t("toolbar.outdent")}
									hint={<kbd>⇧ Tab</kbd>}
									onClick={() => {
										close();
										shiftIndent(-1);
									}}
								/>
							</>
						)}
					</SplitButton>
				);
			case "outdent":
				return (
					<ToolButton
						label={t("toolbar.outdent")}
						disabled={!typeEnabled}
						onClick={() => shiftIndent(-1)}
					>
						<Icons.Outdent size={20} />
					</ToolButton>
				);
			case "table":
				return (
					<Dropdown
						className="fo-table-menu"
						trigger={({ ref, open, toggle }) => (
							<button
								ref={ref}
								type="button"
								className={`fo-icon-btn${open ? " on" : ""}`}
								title={t("blocks.table")}
								aria-label={t("blocks.table")}
								aria-haspopup="menu"
								aria-expanded={open}
								disabled={readOnly}
								onMouseDown={keepFocus}
								onClick={toggle}
							>
								<Icons.Table size={20} />
							</button>
						)}
					>
						{(close) => (
							<TableSizePicker
								onPick={(rows, cols) => {
									close();
									insert("table", emptyTable(rows, cols));
								}}
							/>
						)}
					</Dropdown>
				);
			case "emoji":
				return runtime.options.emojis ? (
					<button
						type="button"
						className="fo-icon-btn"
						title={t("emoji.title")}
						aria-label={t("emoji.title")}
						aria-haspopup="dialog"
						disabled={readOnly}
						onMouseDown={keepFocus}
						onClick={(e) =>
							runtime.emoji.current?.(
								buttonAnchor(e.currentTarget),
								undefined,
								e.currentTarget,
							)
						}
					>
						<Icons.Smile size={20} />
					</button>
				) : null;
			case "image":
			case "attachment":
			case "divider":
				if (item === "attachment" && !runtime.options.attachments) return null;
				return (
					<ToolButton
						label={t(`blocks.${item}`)}
						disabled={readOnly}
						onClick={() => insert(item)}
					>
						{item === "image" ? (
							<Icons.Image size={20} />
						) : item === "attachment" ? (
							<Icons.Paperclip size={20} />
						) : (
							<Icons.Divider size={20} />
						)}
					</ToolButton>
				);
			default:
				return null;
		}
	};

	return (
		<div
			ref={bar}
			className="fo-format-toolbar"
			role="toolbar"
			aria-label={t("toolbar.label")}
		>
			<div className="fo-format-toolbar-inner">
				{items.map((item, i) => (
					<Fragment key={typeof item === "object" ? item.key : `${item}${i}`}>
						{renderItem(item)}
					</Fragment>
				))}
			</div>
		</div>
	);
}

function ToolButton(props: {
	label: string;
	on?: boolean;
	disabled?: boolean;
	onClick(): void;
	children: ReactNode;
}) {
	return (
		<button
			type="button"
			className={`fo-icon-btn${props.on ? " on" : ""}`}
			title={props.label}
			aria-label={props.label}
			aria-pressed={props.on === undefined ? undefined : props.on}
			disabled={props.disabled}
			onMouseDown={keepFocus}
			onClick={props.onClick}
		>
			{props.children}
		</button>
	);
}

/** Main action plus a chevron that opens related options. */
function SplitButton(props: {
	label: string;
	menuLabel: string;
	icon: ReactNode;
	disabled?: boolean;
	onClick(): void;
	children(close: () => void): ReactNode;
}) {
	return (
		<span className={`fo-split-btn${props.disabled ? " disabled" : ""}`}>
			<button
				type="button"
				className="fo-icon-btn"
				title={props.label}
				aria-label={props.label}
				disabled={props.disabled}
				onMouseDown={keepFocus}
				onClick={props.onClick}
			>
				{props.icon}
			</button>
			<Dropdown
				trigger={({ ref, open, toggle }) => (
					<button
						ref={ref}
						type="button"
						className={`fo-chevron-btn${open ? " on" : ""}`}
						title={props.menuLabel}
						aria-label={props.menuLabel}
						aria-haspopup="menu"
						aria-expanded={open}
						disabled={props.disabled}
						onMouseDown={keepFocus}
						onClick={toggle}
					>
						<Icons.ChevronDown size={12} />
					</button>
				)}
			>
				{props.children}
			</Dropdown>
		</span>
	);
}

/** The green "+" button: insert any block type. */
function InsertMenu({
	disabled,
	onPick,
}: {
	disabled: boolean;
	onPick(item: SlashItem, anchor: Anchor): void;
}) {
	const { t, options } = useRuntime();
	const anchor = useRef<Anchor>({ left: 0, top: 0, bottom: 0 });
	const items = offeredSlashItems(options).sort(
		(a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group),
	);
	return (
		<Dropdown
			className="fo-insert-menu"
			trigger={({ ref, open, toggle }) => (
				<button
					ref={ref}
					type="button"
					className={`fo-insert-btn${open ? " open" : ""}`}
					title={t("toolbar.insert")}
					aria-label={t("toolbar.insert")}
					aria-haspopup="menu"
					aria-expanded={open}
					disabled={disabled}
					onMouseDown={keepFocus}
					onClick={(e) => {
						anchor.current = buttonAnchor(e.currentTarget);
						toggle();
					}}
				>
					<Icons.Plus size={16} strokeWidth={2.2} />
				</button>
			)}
		>
			{(close, replaced) => (
				<InsertRows
					items={items}
					replaced={replaced}
					onPick={(item) => {
						close();
						onPick(item, anchor.current);
					}}
				/>
			)}
		</Dropdown>
	);
}

function InsertRows({
	items,
	replaced,
	onPick,
}: {
	items: SlashItem[];
	replaced(): void;
	onPick(item: SlashItem): void;
}) {
	const { t } = useRuntime();
	const [parent, setParent] = useState<SlashItem | null>(null);
	const show = (next: SlashItem | null) => {
		setParent(next);
		replaced();
	};
	if (parent)
		return <KindRows item={parent} onBack={() => show(null)} onPick={onPick} />;
	return items.map((item, i) => {
		const Icon = item.icon;
		return (
			<Fragment key={item.id}>
				{item.group !== items[i - 1]?.group ? (
					<div className="fo-menu-group">{t(`slash.groups.${item.group}`)}</div>
				) : null}
				<MenuItem
					icon={<Icon size={16} />}
					label={t(item.label)}
					hint={item.hint ? <kbd>{item.hint}</kbd> : undefined}
					onClick={() => (item.kinds ? show(item) : onPick(item))}
				/>
			</Fragment>
		);
	});
}

function TypeSelect({
	items,
	current,
	disabled,
	onPick,
}: {
	items: SlashItem[];
	current?: SlashItem;
	disabled: boolean;
	onPick(item: SlashItem): void;
}) {
	const { t } = useRuntime();
	const Icon = current?.icon ?? Icons.Heading;
	const now = t("menu.turnInto") + (current ? `  ${t(current.label)}` : "");
	return (
		<Dropdown
			className="fo-type-menu"
			role="listbox"
			trigger={({ ref, open, toggle }) => (
				<button
					ref={ref}
					type="button"
					className={`fo-type-select${open ? " open" : ""}`}
					disabled={disabled}
					aria-haspopup="listbox"
					aria-expanded={open}
					title={now}
					aria-label={now}
					onMouseDown={keepFocus}
					onClick={toggle}
				>
					{/* For a skin that shows it in place of the words. */}
					<span key={current?.id} className="fo-type-icon" aria-hidden="true">
						<Icon size={20} />
					</span>
					{/* Every label sits in the same grid cell, hidden but the current
					    one, so the button is as wide as the longest label: no
					    ellipsis and no jump when the type changes. The chevron
					    follows the current label; spare width stays at the end. */}
					<span className="fo-type-label">
						{items.map((item) => (
							<span key={item.id} className="fo-type-sizer" aria-hidden="true">
								{t(item.label)}
							</span>
						))}
						<span className="fo-type-sizer" aria-hidden="true">
							{t("toolbar.mixed")}
						</span>
						<span className="fo-type-current">
							<span className="fo-type-text">
								{current ? t(current.label) : t("toolbar.mixed")}
							</span>
							<Icons.ChevronDown size={12} />
						</span>
					</span>
				</button>
			)}
		>
			{(close) =>
				items.map((item) => {
					const ItemIcon = item.icon;
					const on = item === current;
					return (
						<MenuItem
							key={item.id}
							icon={<ItemIcon size={16} />}
							label={<span data-look={item.id}>{t(item.label)}</span>}
							on={on}
							hint={
								on ? (
									<Icons.Check size={14} />
								) : item.hint ? (
									<kbd>{item.hint}</kbd>
								) : undefined
							}
							onClick={() => {
								close();
								onPick(item);
							}}
						/>
					);
				})
			}
		</Dropdown>
	);
}
