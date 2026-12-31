import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Stepper } from "../numeric/Numeric";
import { Segments } from "./Segments";
import { TabBar } from "./TabBar";

let mount: HTMLDivElement;
let root: Root;
beforeEach(() => {
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	mount = document.createElement("div");
	document.body.append(mount);
	root = createRoot(mount);
});
afterEach(() => {
	act(() => root.unmount());
	mount.remove();
	vi.unstubAllGlobals();
});

it("wraps keyboard navigation past disabled tabs and keeps one tab stop", () => {
	function Pages() {
		const [active, setActive] = useState<"first" | "middle" | "last">("first");
		return (
			<TabBar
				label="Pages"
				value={active}
				onChange={setActive}
				items={[
					{ value: "first", label: "First" },
					{ value: "middle", label: "Middle", disabled: true },
					{ value: "last", label: "Last" },
				]}
			/>
		);
	}
	act(() => root.render(<Pages />));
	const [first, , last] = mount.querySelectorAll("button");
	first.focus();
	function press(key: string) {
		act(() => {
			document.activeElement?.dispatchEvent(
				new KeyboardEvent("keydown", { key, bubbles: true }),
			);
		});
	}
	press("ArrowRight");
	expect(document.activeElement).toBe(last);
	expect(last.getAttribute("aria-selected")).toBe("true");
	expect(first.tabIndex).toBe(-1);
	press("ArrowRight");
	expect(document.activeElement).toBe(first);
	press("End");
	expect(document.activeElement).toBe(last);
	press("Home");
	expect(document.activeElement).toBe(first);
});

it("steps by fractional values and clamps the last step at the upper bound", () => {
	function Scale() {
		const [value, setValue] = useState(0.2);
		return (
			<Stepper
				label="Scale"
				decreaseLabel="Less"
				increaseLabel="More"
				value={value}
				min={0.2}
				max={0.35}
				step={0.1}
				onChange={setValue}
			/>
		);
	}
	act(() => root.render(<Scale />));
	const [minus, plus] = mount.querySelectorAll("button");
	expect(minus.disabled).toBe(true);
	act(() => plus.click());
	expect(mount.querySelector("output")?.value).toBe("0.3");
	act(() => plus.click());
	expect(mount.querySelector("output")?.value).toBe("0.35");
	expect(plus.disabled).toBe(true);
});

it("connects tab and panel labels and follows RTL visual order while respecting modifiers", () => {
	const onChange = vi.fn();
	act(() =>
		root.render(
			<>
				<TabBar
					label="Pages"
					value="a"
					onChange={onChange}
					items={[
						{ value: "a", id: "alpha", label: "Alpha", panelId: "panel-a" },
						{ value: "b", label: "Beta" },
						{ value: "c", label: "Gamma" },
					]}
				/>
				<div role="tabpanel" id="panel-a" aria-labelledby="alpha" />
			</>,
		),
	);
	const [alpha, , gamma] = mount.querySelectorAll("button");
	const panelId = alpha.getAttribute("aria-controls");
	expect(
		panelId &&
			document.getElementById(panelId)?.getAttribute("aria-labelledby"),
	).toBe(alpha.id);
	alpha.style.direction = "rtl";
	alpha.focus();
	alpha.dispatchEvent(
		new KeyboardEvent("keydown", {
			key: "ArrowRight",
			bubbles: true,
			ctrlKey: true,
		}),
	);
	expect(onChange).not.toHaveBeenCalled();
	alpha.dispatchEvent(
		new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
	);
	expect(document.activeElement).toBe(gamma);
	expect(onChange).toHaveBeenCalledWith("c");
});

it("moves the segmented selection by keyboard and submits only enabled choices", () => {
	function Ratio({ disabled }: { disabled?: boolean }) {
		const [ratio, setRatio] = useState<"fit" | "square">("fit");
		return (
			<form>
				<Segments
					name="ratio"
					label="Ratio"
					value={ratio}
					disabled={disabled}
					onChange={setRatio}
					options={[
						["fit", "Fit"],
						["square", "Square"],
					]}
				/>
			</form>
		);
	}
	act(() => root.render(<Ratio />));
	const [fit, square] = mount.querySelectorAll("button");
	const form = mount.querySelector("form");
	if (!form) throw new Error("Missing form");
	expect(new FormData(form).get("ratio")).toBe("fit");
	fit.focus();
	act(() => {
		fit.dispatchEvent(
			new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
		);
	});
	expect(document.activeElement).toBe(square);
	expect(square.getAttribute("aria-pressed")).toBe("true");
	expect(new FormData(form).get("ratio")).toBe("square");
	act(() => root.render(<Ratio disabled />));
	expect(square.disabled).toBe(true);
	expect(new FormData(form).has("ratio")).toBe(false);
});
