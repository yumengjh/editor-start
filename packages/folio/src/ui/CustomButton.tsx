import { isValidElement, type ReactNode, useSyncExternalStore } from "react";
import type { ButtonState, CustomItem, FolioAPI, IconSource } from "../options";
import { useEditor, useRuntime } from "./context";
import { keyLabel } from "./plugins/keys";
import { isMac } from "./shortcuts";

/** Render an icon given as SVG markup or a React element. */
export function IconSlot({
	icon,
	className = "fo-custom-icon",
}: {
	icon?: IconSource;
	className?: string;
}) {
	if (icon === undefined || icon === null || icon === false) return null;
	if (typeof icon === "string") {
		return (
			<span
				className={className}
				aria-hidden="true"
				// biome-ignore lint/security/noDangerouslySetInnerHtml: icon markup supplied by the host app
				dangerouslySetInnerHTML={{ __html: icon }}
			/>
		);
	}
	return isValidElement(icon) ? (
		icon
	) : (
		<span className={className}>{icon as ReactNode}</span>
	);
}

/** In place of an icon while something goes on: how much of it, or that it does. */
function ProgressRing({ progress }: { progress: number | true }) {
	const turns = progress === true;
	const part = turns ? 0.25 : Math.min(1, Math.max(0, progress));
	return (
		<span className="fo-custom-icon" aria-hidden="true">
			<svg
				className="fo-busy-ring"
				aria-hidden="true"
				data-turns={turns || undefined}
				viewBox="0 0 24 24"
				width="20"
				height="20"
				fill="none"
				stroke="currentColor"
				strokeWidth="2.5"
			>
				<circle cx="12" cy="12" r="9" />
				{part ? (
					<circle
						cx="12"
						cy="12"
						r="9"
						pathLength="100"
						strokeDasharray={`${part * 100} 100`}
						transform="rotate(-90 12 12)"
					/>
				) : null}
			</svg>
		</span>
	);
}

/** A button as it is now, wherever it is drawn. */
export function buttonLook(item: CustomItem, api: FolioAPI) {
	const state: ButtonState = item.state?.(api) ?? {};
	const { progress } = state;
	return {
		title: state.title ?? item.title,
		label: state.label ?? item.label,
		busy: progress !== undefined,
		icon:
			progress === undefined ? (
				<IconSlot icon={state.icon ?? item.icon} />
			) : (
				<ProgressRing progress={progress} />
			),
		active: item.active?.(api),
		disabled: item.disabled?.(api) ?? false,
	};
}

/** A host-defined header / toolbar button. */
export function CustomButton({
	item,
	keepFocus = false,
	expanded,
	onPanel,
}: {
	item: CustomItem;
	keepFocus?: boolean;
	/** For a button with a panel that is shown by who draws the button. */
	expanded?: boolean;
	onPanel?(name: string): void;
}) {
	const { api, panels, extras, t } = useRuntime();
	// Re-evaluate active / disabled whenever the editor state changes.
	useEditor((s) => s);
	const floating = useSyncExternalStore(
		panels.subscribe,
		() => panels.floating?.name,
		() => undefined,
	);
	if (item.visible?.(api) === false) return null;
	const look = buttonLook(item, api);
	const { busy, label, active = false } = look;
	const title = t(look.title);
	// With the shortcut that does the same, as the editor's own buttons.
	const same = extras.shortcuts.find(({ label }) => label === item.title);
	const mac = isMac();
	const keys = same && keyLabel(same.keys, mac);
	const { panel } = item;
	return (
		<button
			type="button"
			data-item={item.key}
			className={`fo-icon-btn fo-custom-btn${label ? " with-label" : ""}${active ? " on" : ""}`}
			title={keys ? `${title}  ${mac ? keys.replace(/ /g, "") : keys}` : title}
			aria-label={title}
			aria-pressed={item.active ? active : undefined}
			aria-haspopup={panel ? "dialog" : undefined}
			aria-expanded={panel ? (expanded ?? floating === panel) : undefined}
			aria-busy={busy || undefined}
			// While it goes on it still says how far it is when one points at it.
			aria-disabled={(busy && look.disabled) || undefined}
			disabled={!busy && look.disabled}
			onMouseDown={keepFocus ? (e) => e.preventDefault() : undefined}
			onClick={(e) => {
				if (look.disabled) return;
				item.onClick?.(api, e.nativeEvent);
				if (!panel) return;
				if (onPanel) onPanel(panel);
				// `detail` is 0 for a press with the keyboard.
				else panels.open(panel, { anchor: e.currentTarget, focus: !e.detail });
			}}
		>
			{look.icon}
			{label ? <span className="fo-custom-label">{t(label)}</span> : null}
		</button>
	);
}
