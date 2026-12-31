import {
	type ReactNode,
	type RefObject,
	useCallback,
	useRef,
	useState,
} from "react";
import { useRuntime } from "./context";
import {
	type Anchor,
	buttonAnchor,
	floatingPortal,
	useDismiss,
	useFloating,
} from "./floating";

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
	above,
}: {
	trigger(props: TriggerProps): ReactNode;
	/** `replaced`: what is in it is about to change its size. */
	children(close: () => void, replaced: () => void): ReactNode;
	className?: string;
	role?: string;
	/** Where there is room for it: what is below should stay in sight. */
	above?: boolean;
}) {
	const { layer } = useRuntime();
	const [anchor, setAnchor] = useState<Anchor | null>(null);
	const btn = useRef<HTMLButtonElement>(null);
	const panel = useRef<HTMLDivElement>(null);
	const close = useCallback(() => setAnchor(null), []);
	useDismiss(panel, close, Boolean(anchor), btn);
	const replaced = useCallback(
		() => setAnchor((now) => (now ? { ...now } : null)),
		[],
	);
	const pos = useFloating(panel, anchor, {
		offset: 6,
		placement: above ? "above" : undefined,
	});
	const toggle = () => {
		if (anchor) return close();
		// Anchor to the whole split button when the trigger is its chevron.
		const host =
			btn.current?.closest<HTMLElement>(".fo-split-btn") ?? btn.current;
		if (host) setAnchor(buttonAnchor(host));
	};
	return (
		<>
			{trigger({ ref: btn, open: Boolean(anchor), toggle })}
			{anchor
				? floatingPortal(
						panel,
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
							{children(close, replaced)}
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
	checked,
	danger,
	disabled,
	onClick,
}: {
	icon?: ReactNode;
	label: ReactNode;
	hint?: ReactNode;
	on?: boolean;
	/** One of a few to choose from, or something to turn on. */
	checked?: boolean;
	danger?: boolean;
	disabled?: boolean;
	onClick(): void;
}) {
	return (
		// biome-ignore lint/a11y/useAriaPropsSupportedByRole: only with the role that can be checked
		<button
			type="button"
			role={checked === undefined ? "menuitem" : "menuitemradio"}
			aria-checked={checked}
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
