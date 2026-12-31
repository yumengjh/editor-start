import {
	type Anchor,
	drawIcon,
	Icon,
	type IconSource,
	Popover,
	useOverlays,
} from "@yumg/float-glass/react";
import { useLayoutEffect, useRef, useState } from "react";
import { focusMenuEdge, menuKeys } from "./menuKeys";

export type SettingItem = {
	id: string;
	label: string;
	icon?: IconSource;
	value?: string;
	disabled?: boolean;
} & ({ children: SettingItem[] } | { checked?: boolean; onSelect(): void });

export interface SettingsMenuProps {
	className?: string;
	anchor: Anchor;
	label: string;
	backLabel: string;
	items: SettingItem[];
}

/** Use inside OverlayHost via show(). IDs must be unique among siblings. */
export function SettingsMenu({
	anchor,
	className,
	label,
	backLabel,
	items,
}: SettingsMenuProps) {
	const { close } = useOverlays();
	const [path, setPath] = useState<string[]>([]);
	const [direction, setDirection] = useState<"forward" | "back">();
	const root = useRef<HTMLDivElement>(null);
	const focusAfterNavigation = useRef<string | null>(null);
	let rows = items;
	let pageLabel = label;
	for (const id of path) {
		const page = rows.find((row) => row.id === id);
		if (!page || !("children" in page)) break;
		rows = page.children;
		pageLabel = page.label;
	}

	useLayoutEffect(() => {
		// Preserve the editor caret for pointer-opened menus.
		if (root.current && anchor.button?.matches(":focus-visible"))
			focusMenuEdge(root.current, "first");
	}, [anchor.button]);

	useLayoutEffect(() => {
		const id = focusAfterNavigation.current;
		if (id === null) return;
		focusAfterNavigation.current = null;
		const buttons = Array.from(
			root.current?.querySelectorAll<HTMLButtonElement>("button:enabled") ?? [],
		);
		const next =
			buttons.find((button) => button.dataset.settingId === id) ?? buttons[0];
		next?.focus();
	});

	function back() {
		focusAfterNavigation.current = path[path.length - 1] ?? "";
		setDirection("back");
		setPath(path.slice(0, -1));
	}

	return (
		<Popover anchor={anchor} label={pageLabel}>
			<div
				key={JSON.stringify(path)}
				className={`ui-menu fgui-settings ${className ?? ""}`.trim()}
				data-page-motion={direction}
				role="menu"
				aria-label={pageLabel}
				ref={root}
				onKeyDown={(event) => {
					const key = menuKeys(event, anchor.button, close);
					if (key !== "ArrowLeft" && key !== "ArrowRight") return;
					const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
					const forward = (key === "ArrowRight") !== rtl;
					if (!forward && path.length) {
						event.preventDefault();
						back();
					} else if (
						forward &&
						event.target instanceof HTMLButtonElement &&
						event.target.hasAttribute("aria-haspopup")
					) {
						event.preventDefault();
						event.target.click();
					}
				}}
			>
				{path.length > 0 && (
					<>
						<button
							type="button"
							role="menuitem"
							className="ui-item"
							onClick={back}
						>
							<Icon name="back" size={18} />
							<span>{backLabel}</span>
						</button>
						<hr />
					</>
				)}
				{rows.map((item) => {
					const page = "children" in item;
					const checked = !page ? item.checked : undefined;
					function select() {
						if ("children" in item) {
							focusAfterNavigation.current =
								item.children.find((child) => !child.disabled)?.id ?? "";
							setDirection("forward");
							setPath([...path, item.id]);
						} else {
							close(item.onSelect);
						}
					}
					return (
						<button
							type="button"
							key={item.id}
							data-setting-id={item.id}
							aria-haspopup={page ? "menu" : undefined}
							{...(checked === undefined
								? { role: "menuitem" }
								: { role: "menuitemcheckbox", "aria-checked": checked })}
							className="ui-item"
							disabled={item.disabled}
							onClick={select}
						>
							{item.icon && drawIcon(item.icon, 20)}
							<span>{item.label}</span>
							{item.value !== undefined && (
								<small className="fgui-setting-value">{item.value}</small>
							)}
							{page && <Icon name="next" size={18} />}
							{checked && <Icon name="check" size={18} />}
						</button>
					);
				})}
			</div>
		</Popover>
	);
}
