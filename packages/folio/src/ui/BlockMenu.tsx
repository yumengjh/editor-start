import {
	Fragment,
	type RefObject,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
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
import {
	type Anchor,
	floatingPortal,
	useDismiss,
	useFloating,
} from "./floating";
import { Icons } from "./icons";
import { KindRows } from "./Kinds";
import { useButtons } from "./plugins/useButtons";
import { VersionIcons } from "./versions/icons";

const GROUPS: SlashItem["group"][] = ["basic", "list", "advanced", "media"];
/** The menu beside this one opens once the pointer rests on its row. */
const OPEN_MS = 100;
/** On its way there the pointer may cross other rows. */
const CLOSE_MS = 250;

interface Props {
	id: string;
	rect: DOMRect;
	/** How far down the handle was pressed. */
	at: number;
	onClose(): void;
}

export function BlockMenu({ id, rect, at, onClose }: Props) {
	const { store, t, layer, options, api, panels, root, review } = useRuntime();
	const buttons = useButtons().filter((button) => button.in.menu);
	const ref = useRef<HTMLDivElement>(null);
	const addRef = useRef<HTMLDivElement>(null);
	useDismiss(ref, onClose, true, addRef);
	/** Where the menu of what to add is, while it is open. */
	const [adding, setAdding] = useState<Anchor | null>(null);
	const timer = useRef(0);
	/** A finger rests on nothing: a second tap on the row closes it again. */
	const touch = useRef(false);
	useEffect(() => () => window.clearTimeout(timer.current), []);
	const anchor = useMemo(
		() => ({
			left: rect.right + 4,
			top: rect.top,
			bottom: rect.top,
			button: rect,
			at,
		}),
		[rect, at],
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

	const openAdd = () => {
		window.clearTimeout(timer.current);
		const menu = ref.current;
		const row = menu?.querySelector<HTMLElement>("[aria-haspopup]");
		if (!pos || !menu || !row || adding) return;
		// Not as drawn: a skin may still be letting the menu grow.
		const top = pos.top + menu.clientTop + row.offsetTop - menu.scrollTop;
		const { offsetWidth: width, offsetHeight: height } = row;
		const left = pos.left + menu.clientLeft + row.offsetLeft;
		setAdding({
			left: pos.left + menu.offsetWidth + 4,
			before: pos.left - 4,
			top,
			bottom: top,
			at: top + height / 2,
			button: { left, top, width, height },
		});
	};

	const main = floatingPortal(
		ref,
		<div
			ref={ref}
			className="fo-floating fo-menu fo-block-menu"
			role="menu"
			style={pos ? { left: pos.left, top: pos.top } : { visibility: "hidden" }}
			onPointerDown={(e) => {
				touch.current = e.pointerType !== "mouse";
			}}
			onPointerOver={(e) => {
				if (e.pointerType !== "mouse") return;
				const row = (e.target as Element).closest("button");
				if (!row) return;
				window.clearTimeout(timer.current);
				timer.current = row.hasAttribute("aria-haspopup")
					? window.setTimeout(openAdd, OPEN_MS)
					: window.setTimeout(() => setAdding(null), CLOSE_MS);
			}}
			onPointerLeave={() => {
				if (!adding) window.clearTimeout(timer.current);
			}}
		>
			<MenuButton
				icon={<Icons.Plus size={16} />}
				label={t("menu.addBelow")}
				kbd="›"
				opens={Boolean(adding)}
				onClick={() => (adding && touch.current ? setAdding(null) : openAdd())}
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
	return (
		<>
			{main}
			{adding ? (
				<AddMenu
					of={addRef}
					anchor={adding}
					onEnter={() => window.clearTimeout(timer.current)}
					onPick={(item) =>
						run(() => insertBelow(store, id, item.type, item.props))
					}
				/>
			) : null}
		</>
	);
}

/** What can be added below, beside the menu it is opened from. */
function AddMenu({
	of,
	anchor,
	onEnter,
	onPick,
}: {
	of: RefObject<HTMLDivElement | null>;
	anchor: Anchor;
	onEnter(): void;
	onPick(item: SlashItem): void;
}) {
	const { t, layer, options } = useRuntime();
	const [parent, setParent] = useState<SlashItem | null>(null);
	/** Its kinds go to where it was picked. */
	const [at, setAt] = useState<number>();
	// A fresh anchor places it again when its height changes.
	const placed = useMemo(
		() => (parent && at !== undefined ? { ...anchor, at } : { ...anchor }),
		[anchor, parent, at],
	);
	const pos = useFloating(of, placed, { offset: 0, beside: true });
	const items = offeredSlashItems(options)
		.filter((i) => !i.action && !i.run)
		.sort((a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group));
	return floatingPortal(
		of,
		<div
			ref={of}
			className="fo-floating fo-menu fo-block-menu fo-add-menu"
			role="menu"
			aria-label={t("menu.addBelow")}
			style={pos ? { left: pos.left, top: pos.top } : { visibility: "hidden" }}
			onPointerEnter={onEnter}
		>
			{parent ? (
				<KindRows
					item={parent}
					onBack={() => setParent(null)}
					onPick={onPick}
				/>
			) : null}
			{(parent ? [] : items).map((item, i) => {
				const Icon = item.icon;
				return (
					<Fragment key={item.id}>
						{item.group !== items[i - 1]?.group ? (
							<div className="fo-menu-group">
								{t(`slash.groups.${item.group}`)}
							</div>
						) : null}
						<MenuButton
							icon={<Icon size={16} />}
							label={t(item.label)}
							kbd={item.hint}
							onClick={(e) => {
								if (!item.kinds) return onPick(item);
								// Pressed with a key it has no place.
								setAt(e.detail ? e.clientY : undefined);
								setParent(item);
							}}
						/>
					</Fragment>
				);
			})}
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
	/** It opens a menu beside it: whether that is open. */
	opens?: boolean;
	onClick(event: MouseEvent): void;
}) {
	return (
		<button
			type="button"
			role="menuitem"
			className={`fo-menu-item${props.danger ? " danger" : ""}${props.on ? " on" : ""}`}
			disabled={props.disabled}
			aria-haspopup={props.opens === undefined ? undefined : "menu"}
			aria-expanded={props.opens}
			onClick={(e) => props.onClick(e.nativeEvent)}
		>
			<span className="fo-menu-icon">{props.icon}</span>
			<span className="fo-menu-label">{props.label}</span>
			{props.kbd ? <kbd className="fo-menu-hint">{props.kbd}</kbd> : null}
		</button>
	);
}
