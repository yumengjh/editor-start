import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { TabBar } from "./TabBar";

it("places the first indicator, tracks a new tab's width and remeasures after layout or direction changes", async () => {
	const mount = document.createElement("div");
	document.body.append(mount);
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	const root = createRoot(mount);
	let wide = 110;
	let onResize: (() => void) | undefined;
	vi.stubGlobal(
		"ResizeObserver",
		class {
			constructor(callback: () => void) {
				onResize = callback;
			}
			observe() {}
			disconnect() {}
		},
	);
	const items = [
		{ value: "one", label: "One" },
		{ value: "two", label: "Second tab" },
	];
	vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(
		function (this: HTMLElement) {
			return this.textContent === "One" ? 54 : wide;
		},
	);
	vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(44);
	vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(
		function (this: HTMLElement) {
			if (mount.dir === "rtl") return this.textContent === "One" ? wide : -16;
			return this.textContent === "One" ? 4 : 62;
		},
	);
	function render(value: string, disabled = false) {
		return act(async () => {
			root.render(
				<TabBar
					label="Navigation"
					value={value}
					onChange={() => {}}
					items={items.map((item) => ({ ...item, disabled }))}
				/>,
			);
		});
	}
	try {
		await render("one");
		const list = mount.querySelector<HTMLElement>('[role="tablist"]');
		if (!list) throw new Error("Missing tab list");
		const x = () => list.style.getPropertyValue("--fgui-indicator-x");
		const width = () => list.style.getPropertyValue("--fgui-indicator-width");
		expect(list.hasAttribute("data-fgui-indicator")).toBe(true);
		expect([x(), width()]).toEqual(["4px", "54px"]);
		await render("two");
		expect([x(), width()]).toEqual(["62px", "110px"]);
		wide = 125;
		onResize?.();
		expect(width()).toBe("125px");
		await act(async () => {
			mount.dir = "rtl";
		});
		expect(x()).toBe("-16px");
		list.scrollLeft = -60;
		list.dispatchEvent(new Event("scroll"));
		expect(x()).toBe("-16px");
		await render("one");
		await render("two");
		expect([x(), width()]).toEqual(["-16px", "125px"]);
		await render("two", true);
		expect(list.hasAttribute("data-fgui-indicator")).toBe(false);
	} finally {
		act(() => root.unmount());
		mount.remove();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	}
});
