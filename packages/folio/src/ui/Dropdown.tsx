import {
	type ReactNode,
	type RefObject,
	useCallback,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { useRuntime } from "./context";
import { type Anchor, useDismiss, useFloating } from "./floating";

/** Keep the editor's focus and text selection when a control is pressed. */
export const keepFocus = (e: React.MouseEvent) => e.preventDefault();

interface TriggerProps {
	ref: RefObject<HTMLButtonElement | null>;
	open: boolean;
	toggle(): void;
}

/**
 * A button that opens a floating panel below it. The panel renders into the
 * instance layer and never takes focus away from the editor.
 */
export function Dropdown({
	trigger,
	children,
	className = "",
	role = "menu",
}: {
	trigger(props: TriggerProps): ReactNode;
	children(close: () => void): ReactNode;
	className?: string;
	role?: string;
}) {
	const { layer } = useRuntime();
	const [anchor, setAnchor] = useState<Anchor | null>(null);
	const btn = useRef<HTMLButtonElement>(null);
	const panel = useRef<HTMLDivElement>(null);
	const close = useCallback(() => setAnchor(null), []);
	useDismiss(panel, close, Boolean(anchor), btn);
	const pos = useFloating(panel, anchor, { offset: 6 });
	const toggle = () => {
		if (anchor) return close();
		// Anchor to the whole split button when the trigger is its chevron.
		const host =
			btn.current?.closest<HTMLElement>(".fo-split-btn") ?? btn.current;
		const r = host?.getBoundingClientRect();
		if (r) setAnchor({ left: r.left, top: r.top, bottom: r.bottom });
	};
	return (
		<>
			{trigger({ ref: btn, open: Boolean(anchor), toggle })}
			{anchor
				? createPortal(
						// biome-ignore lint/a11y/noStaticElementInteractions: keeps the editor selection while clicking
						<div
							ref={panel}
							className={`fo-floating fo-menu ${className}`}
							role={role}
							style={
								pos
									? { left: pos.left, top: pos.top }
									: { visibility: "hidden" }
							}
							onMouseDown={(e) => {
								if (!(e.target as HTMLElement).closest("input"))
									e.preventDefault();
							}}
						>
							{children(close)}
						</div>,
						layer,
					)
				: null}
		</>
	);
}

/** One row of a dropdown menu. */
export function MenuItem({
	icon,
	label,
	hint,
	on,
	danger,
	disabled,
	onClick,
}: {
	icon?: ReactNode;
	label: string;
	hint?: ReactNode;
	on?: boolean;
	danger?: boolean;
	disabled?: boolean;
	onClick(): void;
}) {
	return (
		<button
			type="button"
			role="menuitem"
			className={`fo-menu-item${on ? " on" : ""}${danger ? " danger" : ""}`}
			disabled={disabled}
			onMouseDown={keepFocus}
			onClick={onClick}
		>
			{icon ? <span className="fo-menu-icon">{icon}</span> : null}
			<span className="fo-menu-label">{label}</span>
			{hint ? <span className="fo-menu-hint">{hint}</span> : null}
		</button>
	);
}
