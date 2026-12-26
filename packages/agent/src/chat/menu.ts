import { make, setText } from "../editor";

export interface Choice {
	/** What it is, for an unchanged one to stay as it is. */
	id: string;
	label: string;
	hint?: string;
	/** In front of it, such as the number of a mark. */
	badge?: string;
}

let last = 0;

/** A list to choose from while the caret stays in the field it belongs to. */
export function drawChoices(
	field: HTMLInputElement | HTMLTextAreaElement,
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

/** Words that change in place, said again only when they are others. */
export const showText = (el: HTMLElement, text: string) => {
	setText(el, text);
	el.hidden = !text;
};
