import { Icon } from "@yumg/float-glass/react";
import { type CSSProperties, forwardRef } from "react";
import type {
	NativeGroupProps,
	NativeInputProps,
} from "../controls/nativeProps";

interface NumericProps {
	label: string;
	value: number;
	min: number;
	max: number;
	step?: number;
	formatValue?(value: number): string;
	onChange(value: number): void;
}

export interface SliderProps
	extends NumericProps,
		Omit<NativeInputProps, "min" | "max" | "step" | "readOnly"> {}

// Remove floating-point noise when stepping by e.g. 0.1.
function rounded(n: number) {
	return Number(n.toPrecision(15));
}

function addStep(value: number, delta: number) {
	// Rounding significant digits alone cannot cancel -0.3 + 3 * 0.1.
	const sum = value + delta;
	if (Math.abs(sum) <= Number.EPSILON * Math.abs(delta)) return 0;
	return rounded(sum);
}

// A native range snaps to a valid step, even when max falls between steps.
// Apply the same rule to the label, progress and server-rendered value.
function rangeValue(value: number, min: number, max: number, step: number) {
	if (max <= min) return min;
	const last = Math.floor(rounded((max - min) / step));
	const nearest = Math.round(rounded((value - min) / step));
	return addStep(min, Math.max(0, Math.min(last, nearest)) * step);
}

/** Native range interactions and accessibility, with the current value alongside. */
export const Slider = forwardRef<HTMLInputElement, SliderProps>(function Slider(
	{ label, value, min, max, step = 1, formatValue, onChange, style, ...props },
	ref,
) {
	const increment = step > 0 && Number.isFinite(step) ? step : 1;
	const current = rangeValue(value, min, max, increment);
	const formatted = formatValue?.(current);
	const fraction = max > min ? (current - min) / (max - min) : 0;
	return (
		<label className="fgui-slider">
			<span>{label}</span>
			<span aria-hidden="true">{formatted ?? current}</span>
			<input
				aria-valuetext={formatted}
				{...props}
				ref={ref}
				type="range"
				style={{ ...style, "--fgui-fraction": fraction } as CSSProperties}
				min={min}
				max={max}
				step={increment}
				value={current}
				onChange={(event) => onChange(event.currentTarget.valueAsNumber)}
			/>
		</label>
	);
});

export interface StepperProps extends NumericProps, NativeGroupProps {
	decreaseLabel: string;
	increaseLabel: string;
}

/** Buttons clamp to either end, including when the last step is shorter. */
export function Stepper({
	label,
	decreaseLabel,
	increaseLabel,
	value,
	min,
	max,
	step = 1,
	formatValue,
	onChange,
	name,
	className,
	...props
}: StepperProps) {
	const current = Math.max(min, Math.min(max, value));
	const invalidStep = !Number.isFinite(step) || step <= 0;
	function adjust(delta: number) {
		onChange(Math.max(min, Math.min(max, addStep(current, delta))));
	}
	return (
		<fieldset
			aria-label={label}
			{...props}
			className={["fgui-stepper", className].filter(Boolean).join(" ")}
		>
			<button
				type="button"
				aria-label={decreaseLabel}
				className="ui-btn"
				disabled={current <= min || invalidStep}
				onClick={() => adjust(-step)}
			>
				<Icon name="minus" size={20} />
			</button>
			<output aria-label={label}>{formatValue?.(current) ?? current}</output>
			<button
				type="button"
				aria-label={increaseLabel}
				className="ui-btn"
				disabled={current >= max || invalidStep}
				onClick={() => adjust(step)}
			>
				<Icon name="plus" size={20} />
			</button>
			{name && (
				<input type="hidden" form={props.form} name={name} value={current} />
			)}
		</fieldset>
	);
}
