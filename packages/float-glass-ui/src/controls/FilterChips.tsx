import { Fragment } from "react";
import type { NativeGroupProps } from "./nativeProps";

export interface FilterChipOption {
	value: string;
	label: string;
	disabled?: boolean;
}

export interface FilterChipsProps extends NativeGroupProps {
	label: string;
	options: readonly FilterChipOption[];
	value: readonly string[];
	onChange(value: string[]): void;
}

export function FilterChips({
	label,
	options,
	value,
	onChange,
	name,
	className,
	...props
}: FilterChipsProps) {
	const selected = new Set(value);
	return (
		<fieldset
			aria-label={label}
			{...props}
			className={["ui-chips fgui-chips", className].filter(Boolean).join(" ")}
		>
			{options.map((option) => {
				const pressed = selected.has(option.value);
				return (
					<Fragment key={option.value}>
						<button
							type="button"
							aria-pressed={pressed}
							disabled={option.disabled}
							onClick={() =>
								onChange(
									pressed
										? value.filter((item) => item !== option.value)
										: [...value, option.value],
								)
							}
						>
							{option.label}
						</button>
						{name && pressed && !option.disabled && (
							<input
								type="hidden"
								form={props.form}
								name={name}
								value={option.value}
							/>
						)}
					</Fragment>
				);
			})}
		</fieldset>
	);
}
