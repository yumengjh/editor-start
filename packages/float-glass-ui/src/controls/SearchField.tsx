import { Icon } from "@yumg/float-glass/react";
import { forwardRef, useImperativeHandle, useRef } from "react";
import type { NativeInputProps } from "./nativeProps";

export interface SearchFieldProps extends NativeInputProps {
	label: string;
	value: string;
	onChange(value: string): void;
	clearLabel: string;
}

export const SearchField = forwardRef<HTMLInputElement, SearchFieldProps>(
	function SearchField({ label, value, onChange, clearLabel, ...props }, ref) {
		const input = useRef<HTMLInputElement>(null);
		useImperativeHandle(ref, () => input.current as HTMLInputElement, []);
		return (
			<div className="ui-glass ui-search fgui-search">
				<Icon name="search" size={20} />
				<input
					aria-label={label}
					{...props}
					ref={input}
					type="search"
					value={value}
					onChange={(event) => onChange(event.currentTarget.value)}
				/>
				{value && !props.readOnly && (
					<button
						type="button"
						className="ui-btn fgui-search-clear"
						aria-label={clearLabel}
						disabled={props.disabled}
						onMouseDown={(event) => event.preventDefault()}
						onClick={() => {
							onChange("");
							input.current?.focus();
						}}
					>
						<Icon name="close" size={16} />
					</button>
				)}
			</div>
		);
	},
);
