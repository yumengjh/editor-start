import { Fragment, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getSlashItems, type SlashItem } from "../blocks/registry";
import { serializeMarkdown } from "../markdown";
import { getSchema } from "../model/schema";
import {
	deleteBlocks,
	duplicateBlocks,
	insertBelow,
	moveBy,
	selectedBlocks,
	turnInto,
} from "../store/commands";
import { useRuntime } from "./context";
import { useDismiss, useFloating } from "./floating";
import { Icons } from "./icons";

const GROUPS: SlashItem["group"][] = ["basic", "list", "advanced", "media"];

interface Props {
	id: string;
	rect: DOMRect;
	onClose(): void;
}

export function BlockMenu({ id, rect, onClose }: Props) {
	const { store, t, layer, options } = useRuntime();
	const ref = useRef<HTMLDivElement>(null);
	useDismiss(ref, onClose);
	const [view, setView] = useState<"main" | "add">("main");
	// A fresh anchor per view re-positions the menu when its height changes.
	// biome-ignore lint/correctness/useExhaustiveDependencies: view is the trigger
	const anchor = useMemo(
		() => ({ left: rect.right + 4, top: rect.top, bottom: rect.top }),
		[rect, view],
	);
	const pos = useFloating(ref, anchor, { offset: 0 });
	const block = store.get(id);
	if (!block || typeof document === "undefined") return null;

	const ids = store.state.selected.includes(id) ? store.state.selected : [id];
	const canTurn = getSchema(block.type)?.content || block.type === "code";
	const items = getSlashItems().filter(
		(i) =>
			i.turnInto && (!options.slashItems || options.slashItems.includes(i.id)),
	);

	const run = (fn: () => void) => {
		fn();
		onClose();
	};

	if (view === "add") {
		const all = getSlashItems()
			.filter((i) => !options.slashItems || options.slashItems.includes(i.id))
			.sort((a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group));
		return createPortal(
			<div
				ref={ref}
				className="fo-floating fo-menu fo-block-menu fo-add-menu"
				role="menu"
				style={
					pos ? { left: pos.left, top: pos.top } : { visibility: "hidden" }
				}
			>
				<button
					type="button"
					className="fo-menu-back"
					onClick={() => setView("main")}
				>
					<Icons.ChevronRight
						size={14}
						style={{ transform: "rotate(180deg)" }}
					/>
					{t("menu.addBelow")}
				</button>
				{all.map((item, i) => {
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
								onClick={() =>
									run(() => insertBelow(store, id, item.type, item.props))
								}
							/>
						</Fragment>
					);
				})}
			</div>,
			layer,
		);
	}

	return createPortal(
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
			{canTurn && ids.length === 1 ? (
				<>
					<div className="fo-menu-group">{t("menu.turnInto")}</div>
					<div className="fo-turn-grid">
						{items.map((item) => {
							const Icon = item.icon;
							const on =
								item.type === block.type &&
								(item.props?.level === undefined ||
									item.props.level === block.props.level);
							return (
								<button
									key={item.id}
									type="button"
									className={`fo-icon-btn${on ? " on" : ""}`}
									title={t(item.label)}
									onClick={() =>
										run(() => turnInto(store, id, item.type, item.props))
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
			<div className="fo-menu-sep" />
			<MenuButton
				icon={<Icons.Trash size={16} />}
				label={t("menu.delete")}
				kbd="Del"
				danger
				onClick={() =>
					run(() =>
						deleteBlocks(
							store,
							selectedBlocks(store).length ? store.state.selected : ids,
						),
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
	onClick(): void;
}) {
	return (
		<button
			type="button"
			role="menuitem"
			className={`fo-menu-item${props.danger ? " danger" : ""}`}
			onClick={props.onClick}
		>
			<span className="fo-menu-icon">{props.icon}</span>
			<span className="fo-menu-label">{props.label}</span>
			{props.kbd ? <kbd className="fo-menu-hint">{props.kbd}</kbd> : null}
		</button>
	);
}
