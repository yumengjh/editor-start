import {
	from,
	IconButton,
	OverlayHost,
	UiProvider,
	useOverlays,
} from "@yumg/float-glass/react";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsMenu } from "../menu";
import { MenuButton, Toolbar, ToolbarGroup } from "./index";

let mount: HTMLDivElement;
let root: Root;

beforeEach(() => {
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			disconnect() {}
		},
	);
	mount = document.createElement("div");
	document.body.append(mount);
	root = createRoot(mount);
});

afterEach(() => {
	act(() => root.unmount());
	mount.remove();
	vi.unstubAllGlobals();
});

function render(children: ReactNode) {
	act(() => {
		root.render(
			<UiProvider>
				{children}
				<OverlayHost />
			</UiProvider>,
		);
	});
}

function button(selector: string) {
	const found = mount.querySelector<HTMLButtonElement>(selector);
	if (!found) throw new Error(`Missing button: ${selector}`);
	return found;
}

function key(el: Element, value: string) {
	act(() => {
		el.dispatchEvent(
			new KeyboardEvent("keydown", {
				key: value,
				bubbles: true,
				cancelable: true,
			}),
		);
	});
}

describe("toolbar actions", () => {
	it("moves between groups and skips disabled buttons, then opens the action menu from the keyboard", () => {
		const run = vi.fn();
		render(
			<Toolbar label="Document actions">
				<ToolbarGroup label="History">
					<IconButton label="First" icon="back" onClick={() => {}} />
					<IconButton
						label="Unavailable"
						icon="next"
						disabled
						onClick={() => {}}
					/>
				</ToolbarGroup>
				<ToolbarGroup>
					<MenuButton
						label="More"
						icon="more"
						groups={[[{ label: "Share", run }]]}
					/>
				</ToolbarGroup>
			</Toolbar>,
		);
		const first = button('[aria-label="First"]');
		const more = button('[aria-label="More"]');
		first.focus();
		key(first, "ArrowRight");
		expect(document.activeElement).toBe(more);
		key(more, "ArrowDown");
		const action = button('[role="menuitem"]');
		expect(document.activeElement).toBe(action);
		expect(more.getAttribute("aria-expanded")).toBe("true");
		key(action, "Escape");
		expect(more.hasAttribute("aria-expanded")).toBe(false);
		expect(document.activeElement).toBe(more);
		expect(run).not.toHaveBeenCalled();
		key(more, "ArrowDown");
		act(() => button('[role="menuitem"]').click());
		expect(run).toHaveBeenCalledOnce();
	});
});

describe("settings navigation", () => {
	it("displays current values, focuses a child, restores its parent on back, and runs a selection once", () => {
		const select = vi.fn();
		function Trigger() {
			const { show } = useOverlays();
			return (
				<IconButton
					label="Settings"
					icon="more"
					onClick={(el) =>
						show(
							<SettingsMenu
								anchor={from(el)}
								label="Settings"
								backLabel="Back"
								items={[
									{
										id: "theme",
										label: "Theme",
										value: "Light",
										children: [
											{
												id: "off",
												label: "Unavailable",
												disabled: true,
												onSelect: select,
											},
											{
												id: "light",
												label: "Light",
												checked: true,
												onSelect: select,
											},
										],
									},
								]}
							/>,
						)
					}
				/>
			);
		}
		render(<Trigger />);
		act(() => button('[aria-label="Settings"]').click());
		const row = () => button('[data-setting-id="theme"]');
		expect(row().textContent).toContain("Light");
		act(() => row().click());
		const light = () => button('[data-setting-id="light"]');
		expect(document.activeElement).toBe(light());
		expect(light().getAttribute("aria-checked")).toBe("true");
		act(() => button('[role="menuitem"]').click());
		expect(document.activeElement).toBe(row());
		act(() => row().click());
		act(() => button('[data-setting-id="off"]').click());
		expect(select).not.toHaveBeenCalled();
		act(() => light().click());
		expect(select).toHaveBeenCalledOnce();
		expect(
			mount.querySelector(".ui-overlay")?.hasAttribute("data-closing"),
		).toBe(true);
	});
});

it("links the menu to its opener and wraps between enabled actions from either end", () => {
	const run = vi.fn();
	render(
		<MenuButton
			className="more"
			label="Actions"
			icon="more"
			groups={[
				[
					{ label: "Disabled", disabled: true, run },
					{ label: "Start", run },
				],
				[
					{ label: "Finish", checked: true, run },
					{ label: "Locked", disabled: true, run },
				],
			]}
		/>,
	);
	const trigger = button(".more");
	trigger.focus();
	key(trigger, "ArrowUp");
	const menu = mount.querySelector('[role="menu"]');
	expect(menu?.id).toBeTruthy();
	expect(trigger.getAttribute("aria-controls")).toBe(menu?.id);
	expect(menu?.getAttribute("aria-label")).toBe("Actions");
	const last = button('[role="menuitemcheckbox"]');
	const first = button('[role="menuitem"]:enabled');
	expect(document.activeElement).toBe(last);
	key(last, "Home");
	expect(document.activeElement).toBe(first);
	key(first, "End");
	expect(document.activeElement).toBe(last);
	key(last, "ArrowDown");
	expect(document.activeElement).toBe(first);
	key(first, "Tab");
	expect(trigger.hasAttribute("aria-controls")).toBe(false);
	expect(trigger.hasAttribute("aria-expanded")).toBe(false);
	expect(document.activeElement).toBe(trigger);
	expect(run).not.toHaveBeenCalled();
});

it.each([
	["ltr", "ArrowRight", "ArrowLeft"],
	["rtl", "ArrowLeft", "ArrowRight"],
])("navigates %s submenus from the keyboard and restores the parent", (dir, forward, back) => {
	const onSelect = vi.fn();
	function Trigger() {
		const { show } = useOverlays();
		return (
			<IconButton
				label="Preferences"
				icon="more"
				onClick={(el) =>
					show(
						<SettingsMenu
							label="Preferences"
							anchor={from(el)}
							backLabel="Back"
							items={[
								{
									id: "settings",
									label: "Settings",
									children: [
										{
											id: "locked",
											label: "Unavailable",
											disabled: true,
											onSelect,
										},
										{ id: "enabled", label: "Enabled", onSelect },
									],
								},
							]}
						/>,
					)
				}
			/>
		);
	}
	render(<Trigger />);
	const trigger = button('[aria-label="Preferences"]');
	trigger.focus();
	act(() => trigger.click());
	const settings = () => button('[data-setting-id="settings"]');
	expect(document.activeElement).toBe(settings());
	function press(keyName: string) {
		const page = mount.querySelector<HTMLElement>('[role="menu"]');
		if (!page) throw new Error("Missing menu");
		page.style.direction = dir;
		key(button(":focus"), keyName);
	}
	press(forward);
	expect(document.activeElement).toBe(button('[data-setting-id="enabled"]'));
	press(back);
	expect(document.activeElement).toBe(settings());
	press("Escape");
	expect(document.activeElement).toBe(trigger);
	expect(onSelect).not.toHaveBeenCalled();
});
