import { Fragment, useMemo, useRef, useState } from "react";
import { offeredSlashItems, type SlashItem } from "../blocks/registry";
import { serializeMarkdown } from "../markdown";
import {
	convertibleIds,
	deleteBlocks,
	deleteSelectedBlocks,
	duplicateBlocks,
	insertBelow,
	isBlockOfType,
	moveBy,
	setBlocksType,
	turnInto,
} from "../store/commands";
import { IconSlot } from "./CustomButton";
import { useRuntime } from "./context";
import { floatingPortal, useDismiss, useFloating } from "./floating";
import { Icons } from "./icons";
import { BackRow, KindRows } from "./Kinds";
import { useButtons } from "./plugins/useButtons";
import { VersionIcons } from "./versions/icons";

const GROUPS: SlashItem["group"][] = ["basic", "list", "advanced", "media"];

interface Props {
	id: string;
	rect: DOMRect;
	onClose(): void;
}

export function BlockMenu({ id, rect, onClose }: Props) {
	const { store, t, layer, options, api, panels, root, review } = useRuntime();
	const buttons = useButtons().filter((button) => button.in.menu);
	const ref = useRef<HTMLDivElement>(null);
	useDismiss(ref, onClose);
	const [view, setView] = useState<"main" | "add">("main");
	const [parent, setParent] = useState<SlashItem | null>(null);
	// A fresh anchor per view re-positions the menu when its height changes.
	// biome-ignore lint/correctness/useExhaustiveDependencies: what it shows is the trigger
	const anchor = useMemo(
		() => ({
			left: rect.right + 4,
			top: rect.top,
			bottom: rect.top,
			button: rect,
		}),
		[rect, view, parent],
	);
	const pos = useFloating(ref, anchor, { offset: 0, beside: true });
	const block = store.get(id);
	if (!block || typeof document === "undefined") return null;

	const ids = store.isSelected(id) ? store.selectedIds() : [id];
	const turning = convertibleIds(store, ids)
		.map((each) => store.get(each))
		.filter((each) => each !== undefined);
	const items = offeredSlashItems(options).filter((i) => i.turnInto);

	const run = (fn: () => void) => {
		fn();
		onClose();
	};

	if (view === "add") {
		const all = offeredSlashItems(options)
			.filter((i) => !i.action && !i.run)
			.sort((a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group));
		const add = (item: SlashItem) =>
			run(() => insertBelow(store, id, item.type, item.props));
		return floatingPortal(
			ref,
			<div
				ref={ref}
				className="fo-floating fo-menu fo-block-menu fo-add-menu"
				role="menu"
				style={
					pos ? { left: pos.left, top: pos.top } : { visibility: "hidden" }
				}
			>
				{parent ? (
					<KindRows item={parent} onBack={() => setParent(null)} onPick={add} />
				) : (
					<BackRow label={t("menu.addBelow")} onBack={() => setView("main")} />
				)}
				{(parent ? [] : all).map((item, i) => {
					const Icon = item.icon;
					return (
						<Fragment key={item.id}>
							{item.group !== all[i - 1]?.group ? (
								<div className="fo-menu-group">
									{t(`slash.groups.${item.group}`)}
								</div>
							) : null}
							<MenuButton
								icon={<Icon size={16} />}
								label={t(item.label)}
								kbd={item.hint}
								onClick={() => (item.kinds ? setParent(item) : add(item))}
							/>
						</Fragment>
					);
				})}
			</div>,
			layer,
		);
	}

	return floatingPortal(
		ref,
		<div
			ref={ref}
			className="fo-floating fo-menu fo-block-menu"
			role="menu"
			style={pos ? { left: pos.left, top: pos.top } : { visibility: "hidden" }}
		>
			<MenuButton
				icon={<Icons.Plus size={16} />}
				label={t("menu.addBelow")}
				kbd="›"
				onClick={() => setView("add")}
			/>
			<div className="fo-menu-sep" />
			{turning.length ? (
				<>
					<div className="fo-menu-group">{t("menu.turnInto")}</div>
					<div className="fo-turn-grid">
						{items.map((item) => {
							const Icon = item.icon;
							const on = turning.every((each) =>
								isBlockOfType(each, item.type, item.props),
							);
							return (
								<button
									key={item.id}
									type="button"
									className={`fo-icon-btn${on ? " on" : ""}`}
									title={t(item.label)}
									onClick={() =>
										run(() =>
											ids.length > 1
												? setBlocksType(store, item.type, item.props)
												: turnInto(store, id, item.type, item.props),
										)
									}
								>
									<Icon size={17} />
								</button>
							);
						})}
					</div>
					<div className="fo-menu-sep" />
				</>
			) : null}
			{buttons.map((button) => (
				<MenuButton
					key={button.key}
					icon={<IconSlot icon={button.icon} />}
					label={t(button.label ?? button.title)}
					on={button.active?.(api)}
					disabled={button.disabled?.(api)}
					onClick={(e) =>
						run(() => {
							button.onClick?.(api, e);
							if (button.panel)
								panels.open(button.panel, {
									blockIds: ids,
									focus: !e.detail,
									anchor:
										root.current?.querySelector(
											`.fo-blk[data-block-id="${CSS.escape(id)}"] > .fo-blk-gutter`,
										) ?? undefined,
								});
						})
					}
				/>
			))}
			{buttons.length ? <div className="fo-menu-sep" /> : null}
			<MenuButton
				icon={<Icons.Copy size={16} />}
				label={t("menu.duplicate")}
				kbd="⌘D"
				onClick={() => run(() => duplicateBlocks(store, ids))}
			/>
			<MenuButton
				icon={<Icons.Markdown size={16} />}
				label={t("menu.copyMarkdown")}
				onClick={() =>
					run(() => {
						const set = new Set(ids);
						const md = serializeMarkdown(
							store.state.blocks.filter((b) => set.has(b.id)),
						);
						void navigator.clipboard?.writeText(md.trimEnd());
					})
				}
			/>
			<MenuButton
				icon={<Icons.ArrowUp size={16} />}
				label={t("menu.moveUp")}
				kbd="⌥⇧↑"
				onClick={() => run(() => moveBy(store, ids, -1))}
			/>
			<MenuButton
				icon={<Icons.ArrowDown size={16} />}
				label={t("menu.moveDown")}
				kbd="⌥⇧↓"
				onClick={() => run(() => moveBy(store, ids, 1))}
			/>
			{ids.length === 1 && review.hasRecords(id) ? (
				<MenuButton
					icon={<VersionIcons.History size={16} />}
					label={t("review.records.title")}
					onClick={() => run(() => void review.openRecords(id))}
				/>
			) : null}
			<div className="fo-menu-sep" />
			<MenuButton
				icon={<Icons.Trash size={16} />}
				label={t("menu.delete")}
				kbd="Del"
				danger
				onClick={() =>
					run(() =>
						store.blockRange()
							? deleteSelectedBlocks(store)
							: deleteBlocks(store, ids),
					)
				}
			/>
		</div>,
		layer,
	);
}

function MenuButton(props: {
	icon: React.ReactNode;
	label: string;
	kbd?: string;
	danger?: boolean;
	on?: boolean;
	disabled?: boolean;
	onClick(event: MouseEvent): void;
}) {
	return (
		<button
			type="button"
			role="menuitem"
			className={`fo-menu-item${props.danger ? " danger" : ""}${props.on ? " on" : ""}`}
			disabled={props.disabled}
			onClick={(e) => props.onClick(e.nativeEvent)}
		>
			<span className="fo-menu-icon">{props.icon}</span>
			<span className="fo-menu-label">{props.label}</span>
			{props.kbd ? <kbd className="fo-menu-hint">{props.kbd}</kbd> : null}
		</button>
	);
}
