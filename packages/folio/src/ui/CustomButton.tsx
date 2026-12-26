import { isValidElement, type ReactNode, useSyncExternalStore } from "react";
import type { CustomItem, IconSource } from "../options";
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
	const title = t(item.title);
	// With the shortcut that does the same, as the editor's own buttons.
	const same = extras.shortcuts.find(({ label }) => label === item.title);
	const mac = isMac();
	const keys = same && keyLabel(same.keys, mac);
	const active = item.active?.(api) ?? false;
	const { panel } = item;
	return (
		<button
			type="button"
			data-item={item.key}
			className={`fo-icon-btn fo-custom-btn${item.label ? " with-label" : ""}${active ? " on" : ""}`}
			title={keys ? `${title}  ${mac ? keys.replace(/ /g, "") : keys}` : title}
			aria-label={title}
			aria-pressed={item.active ? active : undefined}
			aria-haspopup={panel ? "dialog" : undefined}
			aria-expanded={panel ? (expanded ?? floating === panel) : undefined}
			disabled={item.disabled?.(api) ?? false}
			onMouseDown={keepFocus ? (e) => e.preventDefault() : undefined}
			onClick={(e) => {
				item.onClick?.(api, e.nativeEvent);
				if (!panel) return;
				if (onPanel) onPanel(panel);
				// `detail` is 0 for a press with the keyboard.
				else panels.open(panel, { anchor: e.currentTarget, focus: !e.detail });
			}}
		>
			<IconSlot icon={item.icon} />
			{item.label ? (
				<span className="fo-custom-label">{t(item.label)}</span>
			) : null}
		</button>
	);
}
