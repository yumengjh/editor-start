import { make, makeIcon, pressable, setText } from "../editor";
import { icons } from "../icons";

export interface Choice {
	/** What it is, for an unchanged one to stay as it is. */
	id: string;
	label: string;
	hint?: string;
	/** In front of it, such as the number of a mark. */
	badge?: string;
	/** It is the one that was chosen. */
	on?: boolean;
}

let last = 0;

/** A list to choose from while the caret stays in the field it belongs to. */
export function drawChoices(
	field: HTMLInputElement | HTMLTextAreaElement | HTMLButtonElement,
	options: { label: string; choose(index: number): void },
) {
	const id = `ya-list-${++last}`;
	const element = make("div", "ya-choices");
	element.id = id;
	element.setAttribute("role", "listbox");
	element.setAttribute("aria-label", options.label);
	element.hidden = true;
	// The caret and the keyboard stay.
	element.addEventListener("mousedown", (event) => event.preventDefault());
	let rows: HTMLElement[] = [];
	let active = 0;
	let drawn = "";

	const point = (index: number, scroll: boolean) => {
		active = index;
		rows.forEach((row, i) => {
			row.setAttribute("aria-selected", String(i === index));
		});
		const row = rows[index];
		if (!row) return;
		field.setAttribute("aria-activedescendant", row.id);
		if (!scroll) return;
		// Not `scrollIntoView`, which would also move what is around it.
		const over = row.offsetTop - element.scrollTop;
		if (over < 4) element.scrollTop = row.offsetTop - 4;
		else if (over + row.offsetHeight > element.clientHeight - 4)
			element.scrollTop =
				row.offsetTop + row.offsetHeight - element.clientHeight + 4;
	};
	const close = () => {
		if (element.hidden) return;
		element.hidden = true;
		drawn = "";
		if (field.tagName === "TEXTAREA") field.removeAttribute("role");
		field.removeAttribute("aria-activedescendant");
		field.removeAttribute("aria-controls");
		field.removeAttribute("aria-haspopup");
		if (field.tagName === "TEXTAREA") field.removeAttribute("aria-expanded");
		else field.setAttribute("aria-expanded", "false");
	};
	return {
		element,
		get isOpen() {
			return !element.hidden;
		},
		close,
		/** Nothing to choose from closes it. */
		show(choices: readonly Choice[], begin = 0) {
			if (!choices.length) return close();
			const key = JSON.stringify(choices);
			if (key === drawn) return;
			drawn = key;
			rows = choices.map((choice, i) => {
				const row = make("div", "ya-choice");
				row.id = `${id}-${i}`;
				row.setAttribute("role", "option");
				if (choice.badge) row.append(make("span", "ya-no", choice.badge));
				row.append(make("span", "ya-choice-name", choice.label));
				if (choice.hint)
					row.append(make("span", "ya-choice-hint", choice.hint));
				if (choice.on) {
					const check = makeIcon(icons.check);
					check.classList.add("ya-choice-on");
					row.append(check);
				}
				row.addEventListener("mousemove", () => {
					if (active !== i) point(i, false);
				});
				row.addEventListener("click", () => options.choose(i));
				return row;
			});
			element.replaceChildren(...rows);
			element.hidden = false;
			field.setAttribute("role", "combobox");
			field.setAttribute("aria-haspopup", "listbox");
			field.setAttribute("aria-expanded", "true");
			field.setAttribute("aria-controls", id);
			element.scrollTop = 0;
			point(Math.max(0, Math.min(begin, rows.length - 1)), true);
		},
		/** To one of them, by its place in the list. */
		point: (index: number) => point(index, true),
		/** Chooses the one that is pointed at. */
		take: () => options.choose(active),
		/** Whether the key was for the list. */
		onKey(event: KeyboardEvent): boolean {
			if (element.hidden || event.metaKey || event.ctrlKey || event.altKey)
				return false;
			const { length } = rows;
			if (event.key === "ArrowDown") point((active + 1) % length, true);
			else if (event.key === "ArrowUp")
				point((active - 1 + length) % length, true);
			else if (
				(event.key === "Enter" || event.key === "Tab") &&
				!event.shiftKey
			)
				options.choose(active);
			else return false;
			event.preventDefault();
			event.stopPropagation();
			return true;
		},
		destroy() {
			close();
			element.remove();
		},
	};
}

/** Between a field and its list, and what stays free at the end. */
const GAP = 6;
const EDGE = 10;
/** Some seven of them, and a half: one sees that there is more. */
const TALLEST = 286;

/**
 * A list below its field, or above it where there is more room, and never
 * longer than that: what holds them both is scrolled, and would cut it off.
 */
export function placeList(list: HTMLElement, field: HTMLElement) {
	const room = field.closest(".ya-chat")?.getBoundingClientRect();
	if (!room) return;
	const box = field.getBoundingClientRect();
	list.style.maxHeight = "";
	const need = Math.min(list.scrollHeight, TALLEST);
	const below = Math.min(room.bottom, window.innerHeight) - box.bottom;
	const above = box.top - room.top;
	const up = below < need + GAP + EDGE && above > below;
	list.toggleAttribute("data-up", up);
	const free = (up ? above : below) - GAP - EDGE;
	list.style.maxHeight = `${Math.max(132, Math.min(TALLEST, free))}px`;
}

export interface SelectOption {
	value: string;
	label: string;
}

/**
 * One of a few, in the look of the other menus: a `select` opens the list of
 * the system, which is another one everywhere.
 */
export function drawSelect(options: {
	label: string;
	/** What it says before anything was chosen. */
	place?: string;
	options: readonly SelectOption[];
	value: string;
	onChange(): void;
}) {
	const { options: all } = options;
	let { value } = options;
	const name = make("span", "ya-select-name");
	const field = pressable(make("button", "ya-input ya-select", name), () => {
		// Safari gives no focus to a button that is clicked.
		field.focus({ preventScroll: true });
		if (list.isOpen) list.close();
		else open();
	});
	const draw = () => {
		const now = all.find((each) => each.value === value);
		setText(name, now?.label ?? options.place ?? "");
		field.toggleAttribute("data-empty", !now);
	};
	const choose = (index: number) => {
		const next = all[index];
		list.close();
		if (!next || next.value === value) return;
		value = next.value;
		draw();
		options.onChange();
	};
	const list = drawChoices(field, { label: options.label, choose });
	const open = () => {
		list.show(
			all.map((each) => ({
				id: each.value,
				label: each.label,
				on: each.value === value,
			})),
			all.findIndex((each) => each.value === value),
		);
		placeList(list.element, field);
	};
	field.setAttribute("role", "combobox");
	field.setAttribute("aria-haspopup", "listbox");
	field.setAttribute("aria-expanded", "false");
	field.addEventListener("blur", () => list.close());
	let typed = "";
	let forgetting = 0;
	field.addEventListener("keydown", (event) => {
		if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey)
			return;
		const { key } = event;
		if (list.onKey(event)) return;
		if (key === "Escape" && list.isOpen) list.close();
		else if (/^(Enter| |ArrowDown|ArrowUp)$/.test(key)) {
			if (list.isOpen) list.take();
			else open();
		} else if (key.length === 1) {
			// To the one that begins with what is typed.
			window.clearTimeout(forgetting);
			forgetting = window.setTimeout(() => {
				typed = "";
			}, 700);
			typed += key.toLowerCase();
			const at = all.findIndex(({ label }) =>
				label.toLowerCase().startsWith(typed),
			);
			if (!list.isOpen) open();
			if (at >= 0) list.point(at);
		} else return;
		event.preventDefault();
		event.stopPropagation();
	});
	draw();
	return {
		element: make(
			"div",
			"ya-with ya-with-list",
			field,
			makeIcon(icons.unfold),
			list.element,
		),
		field,
		get value() {
			return value;
		},
		set value(next: string) {
			value = next;
			draw();
		},
		destroy() {
			window.clearTimeout(forgetting);
			list.destroy();
		},
	};
}

/** Words that change in place, said again only when they are others. */
export const showText = (el: HTMLElement, text: string) => {
	setText(el, text);
	el.hidden = !text;
};
