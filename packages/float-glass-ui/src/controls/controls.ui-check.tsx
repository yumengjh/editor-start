import { act, createRef, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Slider, Stepper } from "../numeric/Numeric";
import { FilterChips, SearchField, Switch } from "./index";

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

function render(node: ReactNode) {
	act(() => root.render(node));
}

it("reports search edits and clears the query while returning focus to the input", () => {
	const onChange = vi.fn();
	const field = (value: string, disabled = false) => (
		<SearchField
			label="Find documents"
			clearLabel="Clear search"
			placeholder="Type a title"
			value={value}
			onChange={onChange}
			disabled={disabled}
		/>
	);
	render(field(""));
	const input = mount.querySelector("input");
	if (!input) throw new Error("Missing search input");
	expect(input.getAttribute("aria-label")).toBe("Find documents");
	expect(input.placeholder).toBe("Type a title");
	expect(mount.querySelector("button")).toBeNull();
	// Set the value as the browser would when typing, bypassing React's tracker.
	const setValue = Object.getOwnPropertyDescriptor(
		HTMLInputElement.prototype,
		"value",
	)?.set;
	act(() => {
		setValue?.call(input, "Draft");
		input.dispatchEvent(new Event("input", { bubbles: true }));
	});
	expect(onChange).toHaveBeenCalledWith("Draft");
	expect(input.value).toBe("");
	render(field("Draft"));
	const clear = mount.querySelector("button");
	if (!clear) throw new Error("Missing clear button");
	expect(clear.getAttribute("aria-label")).toBe("Clear search");
	clear.focus();
	act(() => clear.click());
	expect(onChange).toHaveBeenLastCalledWith("");
	expect(document.activeElement).toBe(input);
	render(field("locked", true));
	expect(input.disabled).toBe(true);
	act(() => clear.click());
	expect(onChange).toHaveBeenCalledTimes(2);
});

it("adds and removes filters from the controlled selection and preserves other values", () => {
	const onChange = vi.fn();
	const options = [
		{ label: "Recent", value: "recent" },
		{ label: "Starred", value: "starred" },
		{ label: "Archived", value: "archived", disabled: true },
	];
	const chips = (value: string[]) => (
		<FilterChips
			label="Filter documents"
			options={options}
			value={value}
			onChange={onChange}
		/>
	);
	const initial = ["recent", "unlisted"];
	render(chips(initial));
	const [recent, starred, archived] = mount.querySelectorAll("button");
	expect(recent.getAttribute("aria-pressed")).toBe("true");
	act(() => starred.click());
	expect(onChange).toHaveBeenLastCalledWith(["recent", "unlisted", "starred"]);
	expect(initial).toEqual(["recent", "unlisted"]);
	expect(starred.getAttribute("aria-pressed")).toBe("false");
	render(chips(["recent", "starred"]));
	act(() => recent.click());
	expect(onChange).toHaveBeenLastCalledWith(["starred"]);
	act(() => archived.click());
	expect(onChange).toHaveBeenCalledTimes(2);
});

it("exposes a labelled native switch and reports the next controlled value", () => {
	const onChange = vi.fn();
	const toggle = (checked: boolean, disabled = false) => (
		<Switch
			label="Notifications"
			checked={checked}
			onChange={onChange}
			disabled={disabled}
		/>
	);
	render(toggle(false));
	const input = mount.querySelector<HTMLInputElement>('[role="switch"]');
	const label = input?.labels?.[0];
	if (!input || !label) throw new Error("Missing labelled switch");
	expect(label.textContent).toBe("Notifications");
	act(() => label.click());
	expect(onChange).toHaveBeenLastCalledWith(true);
	expect(input.checked).toBe(false);
	render(toggle(true));
	act(() => input.click());
	expect(onChange).toHaveBeenLastCalledWith(false);
	render(toggle(true, true));
	act(() => label.click());
	expect(onChange).toHaveBeenCalledTimes(2);
});

it("forwards input refs, native events and the read-only search state", () => {
	const search = createRef<HTMLInputElement>();
	const toggle = createRef<HTMLInputElement>();
	const slider = createRef<HTMLInputElement>();
	const onFocus = vi.fn();
	const onBlur = vi.fn();
	const onKeyDown = vi.fn();
	render(
		<>
			<SearchField
				ref={search}
				id="query"
				aria-describedby="hint"
				onFocus={onFocus}
				onBlur={onBlur}
				label="Search"
				clearLabel="Clear"
				value="Locked"
				readOnly
				onChange={vi.fn()}
			/>
			<Switch
				ref={toggle}
				label="Enabled"
				checked
				hideLabel
				onChange={vi.fn()}
			/>
			<Slider
				ref={slider}
				label="Scale"
				min={1}
				max={3}
				value={2}
				onKeyDown={onKeyDown}
				onChange={vi.fn()}
			/>
		</>,
	);
	expect(search.current).toBe(mount.querySelector("#query"));
	expect(search.current?.getAttribute("aria-describedby")).toBe("hint");
	expect(search.current?.readOnly).toBe(true);
	expect(mount.querySelector("button")).toBeNull();
	search.current?.focus();
	expect(onFocus).toHaveBeenCalledTimes(1);
	toggle.current?.focus();
	expect(onBlur).toHaveBeenCalledTimes(1);
	expect(document.activeElement).toBe(mount.querySelector('[role="switch"]'));
	expect(slider.current?.type).toBe("range");
	const key = new KeyboardEvent("keydown", {
		key: "ArrowLeft",
		bubbles: true,
		cancelable: true,
	});
	slider.current?.dispatchEvent(key);
	expect(onKeyDown).toHaveBeenCalledTimes(1);
	expect(key.defaultPrevented).toBe(false);
	render(null);
	expect(search.current).toBeNull();
	expect(toggle.current).toBeNull();
	expect(slider.current).toBeNull();
});

it("submits raw control values, excluding unchecked, unavailable and disabled selections", () => {
	const fields = (checked: boolean, disabled = false) => (
		<form>
			<SearchField
				label="Search"
				clearLabel="Clear"
				name="query"
				value="Lake"
				disabled={disabled}
				onChange={vi.fn()}
			/>
			<Switch
				label="Show location"
				name="location"
				value="yes"
				checked={checked}
				disabled={disabled}
				onChange={vi.fn()}
			/>
			<FilterChips
				label="Tags"
				name="tag"
				options={[
					{ value: "lake", label: "Lake" },
					{ value: "archive", label: "Archive", disabled: true },
					{ value: "hill", label: "Hill" },
					{ value: "town", label: "Town" },
				]}
				value={["town", "archive", "lake", "unlisted"]}
				disabled={disabled}
				onChange={vi.fn()}
			/>
			<Slider
				label="Brightness"
				name="brightness"
				value={80}
				min={0}
				max={100}
				formatValue={(n) => `${n}%`}
				disabled={disabled}
				onChange={vi.fn()}
			/>
			<Stepper
				label="Scale"
				decreaseLabel="Less"
				increaseLabel="More"
				name="scale"
				min={0.1}
				max={1}
				step={0.1}
				value={0.5}
				formatValue={(n) => `${n}x`}
				disabled={disabled}
				onChange={vi.fn()}
			/>
		</form>
	);
	render(fields(true));
	const form = mount.querySelector("form");
	expect.assert(form);
	expect([...new FormData(form)]).toEqual([
		["query", "Lake"],
		["location", "yes"],
		["tag", "lake"],
		["tag", "town"],
		["brightness", "80"],
		["scale", "0.5"],
	]);
	render(fields(false));
	expect(new FormData(form).has("location")).toBe(false);
	render(fields(true, true));
	expect([...new FormData(form)]).toEqual([]);
});

it("keeps the stepper's submitted value within bounds and follows its form owner", () => {
	const onChange = vi.fn();
	const stepper = (value: number, step = 0.1) => (
		<>
			<form id="prefs" />
			<Stepper
				label="Scale"
				decreaseLabel="Less"
				increaseLabel="More"
				form="prefs"
				name="scale"
				min={0.25}
				max={0.5}
				step={step}
				value={value}
				onChange={onChange}
			/>
		</>
	);
	render(stepper(0.8));
	const form = mount.querySelector("form");
	expect.assert(form);
	const [minus, plus] = mount.querySelectorAll("button");
	expect(plus.disabled).toBe(true);
	expect(new FormData(form).get("scale")).toBe("0.5");
	render(stepper(0.3));
	act(() => minus.click());
	expect(onChange).toHaveBeenLastCalledWith(0.25);
	render(stepper(0.3, 0));
	expect(minus.disabled).toBe(true);
	expect(plus.disabled).toBe(true);
});
