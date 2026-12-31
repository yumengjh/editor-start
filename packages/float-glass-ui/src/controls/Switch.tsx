import { forwardRef } from "react";
import type { NativeInputProps } from "./nativeProps";

export interface SwitchProps
	extends Omit<NativeInputProps, "aria-checked" | "readOnly"> {
	label: string;
	/** For rows that already display the label. */
	hideLabel?: boolean;
	checked: boolean;
	/** Submitted when checked. Defaults to the native checkbox value "on". */
	value?: string | number;
	onChange(checked: boolean): void;
}

export const Switch = forwardRef<HTMLInputElement, SwitchProps>(function Switch(
	{ label, hideLabel, checked, onChange, ...props },
	ref,
) {
	return (
		<label className="fgui-switch">
			<input
				aria-label={hideLabel ? label : undefined}
				{...props}
				ref={ref}
				type="checkbox"
				role="switch"
				aria-checked={checked}
				checked={checked}
				onChange={(event) => onChange(event.currentTarget.checked)}
			/>
			<span aria-hidden="true" className="fgui-switch-track" />
			{!hideLabel && <span>{label}</span>}
		</label>
	);
});
