import { horizontalIndex } from "./keys";
import { useSlidingIndicator } from "./useSlidingIndicator";

export interface SegmentsProps<T extends string = string> {
	label: string;
	value: T;
	options: readonly (readonly [T, string])[];
	onChange(value: NoInfer<T>): void;
	/** Include this selection in the enclosing form. */
	name?: string;
	disabled?: boolean;
	className?: string;
}

/** The same controlled API and styling as Float Glass, with a moving selection. */
export function Segments<T extends string>(props: SegmentsProps<T>) {
	const ref = useSlidingIndicator('[aria-pressed="true"]');
	return (
		// biome-ignore lint/a11y/useSemanticElements: a group of buttons
		<div
			className={`ui-segments fgui-sliding ${props.className ?? ""}`.trim()}
			role="group"
			aria-label={props.label}
			ref={ref}
		>
			{props.options.map(([value, label], index) => (
				<button
					key={value}
					type="button"
					className="ui-segment"
					aria-pressed={value === props.value}
					disabled={props.disabled}
					onClick={() => props.onChange(value)}
					onKeyDown={(event) => {
						const next = horizontalIndex(event, index, props.options.length);
						if (next === undefined) return;
						event.currentTarget.parentElement
							?.querySelectorAll("button")
							[next]?.focus();
						const choice = props.options[next][0];
						if (choice !== props.value) props.onChange(choice);
					}}
				>
					{label}
				</button>
			))}
			{props.name && props.options.some(([value]) => value === props.value) && (
				<input
					type="hidden"
					name={props.name}
					value={props.value}
					disabled={props.disabled}
				/>
			)}
		</div>
	);
}
