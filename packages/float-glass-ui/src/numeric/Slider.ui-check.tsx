import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { Slider } from "./Numeric";

it.each([
	{ min: 35, max: 120, value: 35, progress: "0" },
	{ min: -1, max: 1, value: 0.5, progress: "0.75" },
	{ min: 35, max: 120, value: 120, progress: "1" },
	{ min: 10, max: 10, value: 10, progress: "0" },
])("positions the fill for $value in [$min, $max]", ({
	min,
	max,
	value,
	progress,
}) => {
	const container = document.createElement("div");
	container.innerHTML = renderToStaticMarkup(
		<Slider
			label="Brightness"
			min={min}
			max={max}
			value={value}
			step={0.5}
			formatValue={(n) => `${n}%`}
			onChange={vi.fn()}
		/>,
	);
	const range = container.querySelector<HTMLInputElement>(
		'input[type="range"]',
	);
	expect(range?.style.getPropertyValue("--fgui-fraction")).toBe(progress);
	expect(range?.getAttribute("aria-valuetext")).toBe(`${value}%`);
});

it.each([
	{ min: 1, max: 10, step: 2, value: 10, expected: 9 },
	{ min: 1, max: 10, step: 2, value: -1, expected: 1 },
	{ min: -2, max: 2, step: 0.1, value: 0.15, expected: 0.2 },
	{ min: 0, max: 0.3, step: 0.1, value: 0.3, expected: 0.3 },
	{ min: -0.3, max: 1, step: 0.1, value: 0, expected: 0 },
	{ min: 5, max: 5, step: 1, value: 6, expected: 5 },
])("aligns label, thumb and form value for $value with step $step", ({
	min,
	max,
	step,
	value,
	expected,
}) => {
	const form = document.createElement("form");
	form.innerHTML = renderToStaticMarkup(
		<Slider
			label="Amount"
			name="amount"
			min={min}
			max={max}
			value={value}
			step={step}
			formatValue={(n) => `${n}%`}
			onChange={vi.fn()}
		/>,
	);
	const range = form.querySelector<HTMLInputElement>("input");
	expect(range?.valueAsNumber).toBe(expected);
	expect(range?.getAttribute("aria-valuetext")).toBe(`${expected}%`);
	expect(form.querySelector('[aria-hidden="true"]')?.textContent).toBe(
		`${expected}%`,
	);
	expect(new FormData(form).get("amount")).toBe(String(expected));
});
