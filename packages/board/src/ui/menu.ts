import type { Point } from "../core/geometry";
import { button, h } from "./dom";
import type { Popovers } from "./popover";

export interface MenuItem {
	label: string;
	icon: string;
	run(): void;
	danger?: boolean;
	disabled?: boolean;
}

/** One of a few, side by side. */
export function segments<T extends string>(
	label: string,
	value: T | undefined,
	options: readonly { value: T; label: string; icon?: string }[],
	onPick: (value: T) => void,
) {
	const group = h("div", {
		class: "yb-segments",
		attrs: { role: "group", "aria-label": label },
	});
	for (const option of options) {
		const item = button(
			option.label,
			option.icon ?? "",
			() => {
				for (const other of group.children)
					other.setAttribute("aria-pressed", String(other === item));
				onPick(option.value);
			},
			"yb-segment",
		);
		if (!option.icon) item.textContent = option.label;
		item.setAttribute("aria-pressed", String(option.value === value));
		group.append(item);
	}
	return group;
}

/** A list of things to do, by a button or at a point. */
export function openMenu(
	popovers: Popovers,
	anchor: HTMLElement | Point,
	label: string,
	groups: readonly (readonly MenuItem[])[],
	extra?: HTMLElement,
) {
	const menu = h("div", { class: "yb-menu", attrs: { role: "menu" } });
	if (extra) menu.append(extra);
	for (const group of groups) {
		if (!group.length) continue;
		if (menu.childElementCount) menu.append(h("hr"));
		for (const item of group)
			menu.append(
				h(
					"button",
					{
						class: `yb-item${item.danger ? " yb-danger" : ""}`,
						attrs: {
							type: "button",
							role: "menuitem",
							disabled: item.disabled,
						},
						on: {
							click: () => {
								popovers.close();
								item.run();
							},
						},
					},
					h("span", {}, item.label),
					h("span", { class: "yb-item-icon", html: item.icon }),
				),
			);
	}
	menu.addEventListener("keydown", (event) => {
		const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
		if (!step) return;
		event.preventDefault();
		event.stopPropagation();
		const items = [
			...menu.querySelectorAll<HTMLElement>("[role=menuitem]:not(:disabled)"),
		];
		const now = items.indexOf(document.activeElement as HTMLElement);
		items[(now + step + items.length) % items.length]?.focus();
	});
	popovers.open(anchor, menu, label);
}
