import { drawIcon, type IconSource } from "@yumg/float-glass/react";
import {
	type ComponentPropsWithoutRef,
	forwardRef,
	type ReactNode,
} from "react";

export interface ButtonProps extends ComponentPropsWithoutRef<"button"> {
	children: ReactNode;
	variant?: "primary" | "secondary" | "danger";
	icon?: IconSource;
	loading?: boolean;
	loadingLabel?: string;
}

/** A labelled action. Defaults to type="button" even inside a form. */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
	function Button(
		{
			children,
			variant = "secondary",
			icon,
			loading = false,
			loadingLabel,
			type = "button",
			className,
			disabled,
			...props
		},
		ref,
	) {
		return (
			<button
				{...props}
				ref={ref}
				type={type}
				className={["fgui-button", className].filter(Boolean).join(" ")}
				data-variant={variant}
				disabled={disabled || loading}
				aria-busy={loading || props["aria-busy"]}
			>
				{icon && (
					<span className="fgui-button-icon" aria-hidden="true">
						{drawIcon(icon, 18)}
					</span>
				)}
				{loading && !icon && (
					<span className="fgui-spinner" aria-hidden="true" />
				)}
				{loading ? (loadingLabel ?? children) : children}
			</button>
		);
	},
);
