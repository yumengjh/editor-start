import { drawIcon, type IconSource } from "@yumg/float-glass/react";
import type { KeyboardEvent } from "react";
import { horizontalIndex } from "./keys";
import { useSlidingIndicator } from "./useSlidingIndicator";

export interface TabItem<T extends string = string> {
	value: T;
	label: string;
	icon?: IconSource;
	disabled?: boolean;
	/** Reference this ID from the panel’s aria-labelledby. */
	id?: string;
	/** ID of the associated tabpanel. */
	panelId?: string;
}

export interface TabBarProps<T extends string = string> {
	label: string;
	items: readonly TabItem<T>[];
	className?: string;
	value: NoInfer<T>;
	onChange(value: NoInfer<T>): void;
}

/** A glass island for switching between views in the same page. */
export function TabBar<T extends string>({
	label,
	className,
	items,
	value,
	onChange,
}: TabBarProps<T>) {
	const slidingRef = useSlidingIndicator('[aria-selected="true"]');
	const enabled = items.filter((item) => !item.disabled);
	const active = enabled.find((item) => item.value === value) ?? enabled[0];

	function navigate(event: KeyboardEvent<HTMLButtonElement>, item: TabItem<T>) {
		const index = horizontalIndex(event, enabled.indexOf(item), enabled.length);
		if (index === undefined) return;
		const next = enabled[index];
		event.currentTarget.parentElement
			?.querySelectorAll<HTMLButtonElement>("[role=tab]")
			[items.indexOf(next)]?.focus();
		if (next !== active) onChange(next.value);
	}

	return (
		<div
			ref={slidingRef}
			className={`ui-glass fgui-tabs fgui-sliding ${className ?? ""}`.trim()}
			role="tablist"
			aria-label={label}
		>
			{items.map((item) => (
				<button
					type="button"
					key={item.value}
					role="tab"
					id={item.id}
					aria-selected={item === active}
					aria-controls={item.panelId}
					tabIndex={item === active ? 0 : -1}
					disabled={item.disabled}
					onClick={() => onChange(item.value)}
					onKeyDown={(event) => navigate(event, item)}
				>
					{item.icon && drawIcon(item.icon, 21)}
					<span>{item.label}</span>
				</button>
			))}
		</div>
	);
}
