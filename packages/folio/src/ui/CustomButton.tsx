import { isValidElement, type ReactNode } from "react";
import type { CustomItem, IconSource } from "../options";
import { useEditor, useRuntime } from "./context";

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
}: {
	item: CustomItem;
	keepFocus?: boolean;
}) {
	const { api, t } = useRuntime();
	// Re-evaluate active / disabled whenever the editor state changes.
	useEditor((s) => s);
	const title = t(item.title);
	const active = item.active?.(api) ?? false;
	return (
		<button
			type="button"
			className={`fo-icon-btn fo-custom-btn${item.label ? " with-label" : ""}${active ? " on" : ""}`}
			title={title}
			aria-label={title}
			aria-pressed={item.active ? active : undefined}
			disabled={item.disabled?.(api) ?? false}
			onMouseDown={keepFocus ? (e) => e.preventDefault() : undefined}
			onClick={(e) => item.onClick(api, e.nativeEvent)}
		>
			<IconSlot icon={item.icon} />
			{item.label ? (
				<span className="fo-custom-label">{t(item.label)}</span>
			) : null}
		</button>
	);
}
