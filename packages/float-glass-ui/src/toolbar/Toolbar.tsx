import {
	drawIcon,
	from,
	type IconSource,
	Menu,
	type MenuItem,
	useOverlays,
} from "@yumg/float-glass/react";
import {
	type KeyboardEvent,
	type ReactNode,
	useEffect,
	useId,
	useRef,
} from "react";

import { focusMenuEdge, menuKeys } from "../menu/menuKeys";
import { horizontalIndex, navigationKey } from "../navigation/keys";

export interface ToolbarProps {
	className?: string;
	label: string;
	children: ReactNode;
}

function navigate(event: KeyboardEvent<HTMLDivElement>) {
	if (event.defaultPrevented) return;
	const keys = ["ArrowRight", "ArrowLeft", "Home", "End"];
	if (!keys.includes(event.key)) return;
	const target = event.target;
	if (!(target instanceof HTMLButtonElement)) return;
	const buttons = Array.from(
		event.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled"),
	).filter(
		(button) =>
			button.closest('[role="toolbar"]') === event.currentTarget &&
			!button.closest("[hidden], [inert]"),
	);
	const next = horizontalIndex(event, buttons.indexOf(target), buttons.length);
	if (next !== undefined) buttons[next]?.focus();
}

export function Toolbar({ label, children, className }: ToolbarProps) {
	return (
		<div
			role="toolbar"
			aria-label={label}
			className={`fgui-toolbar ${className ?? ""}`.trim()}
			onKeyDown={navigate}
		>
			{children}
		</div>
	);
}

export interface ToolbarGroupProps {
	className?: string;
	label?: string;
	children: ReactNode;
}

export function ToolbarGroup({
	label,
	children,
	className,
}: ToolbarGroupProps) {
	return (
		// biome-ignore lint/a11y/useSemanticElements: a group of toolbar actions
		<div
			role="group"
			aria-label={label}
			className={`ui-glass fgui-toolbar-group ${className ?? ""}`.trim()}
		>
			{children}
		</div>
	);
}

export interface MenuButtonProps {
	className?: string;
	icon: IconSource;
	label: string;
	groups: MenuItem[][];
	disabled?: boolean;
}

function AnchoredMenu({
	button,
	initialFocus,
	label,
	groups,
}: Pick<MenuButtonProps, "label" | "groups"> & {
	button: HTMLButtonElement;
	initialFocus?: "first" | "last";
}) {
	const root = useRef<HTMLDivElement>(null);
	const { overlay, close } = useOverlays();
	const id = useId();
	useEffect(() => {
		const menu = root.current?.querySelector<HTMLElement>('[role="menu"]');
		if (!overlay || !menu) return;
		// The base Popover owns aria-expanded and focus restoration.
		menu.id = id;
		menu.setAttribute("aria-label", label);
		button.setAttribute("aria-controls", id);
		if (initialFocus) focusMenuEdge(menu, initialFocus);
		return () => button.removeAttribute("aria-controls");
	}, [button, id, initialFocus, label, overlay]);
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: delegate keyboard events from Menu's buttons
		<div ref={root} onKeyDown={(event) => menuKeys(event, button, close)}>
			<Menu anchor={from(button)} label={label} groups={groups} />
		</div>
	);
}

export function MenuButton({
	icon,
	label,
	groups,
	disabled,
	className,
}: MenuButtonProps) {
	const { show } = useOverlays();
	function open(button: HTMLButtonElement, initialFocus?: "first" | "last") {
		show(
			<AnchoredMenu
				button={button}
				initialFocus={initialFocus}
				label={label}
				groups={groups}
			/>,
		);
	}
	return (
		<button
			type="button"
			className={`ui-btn ${className ?? ""}`.trim()}
			aria-label={label}
			title={label}
			aria-haspopup="menu"
			disabled={disabled}
			onMouseDown={(event) => event.preventDefault()}
			onClick={(event) =>
				open(event.currentTarget, event.detail === 0 ? "first" : undefined)
			}
			onKeyDown={(event) => {
				const key = navigationKey(event);
				if (key !== "ArrowDown" && key !== "ArrowUp") return;
				event.preventDefault();
				open(event.currentTarget, key === "ArrowDown" ? "first" : "last");
			}}
		>
			{drawIcon(icon)}
		</button>
	);
}
