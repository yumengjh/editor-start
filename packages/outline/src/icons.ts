const icon = (path: string) =>
	`<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;

export const ICONS = {
	outline: icon('<path d="M4.5 6.5h15M8.5 12h11M12.5 17.5h7"/>'),
	sidebar: icon(
		'<rect x="3.5" y="5" width="17" height="14" rx="3.2"/><path d="M9.5 5v14"/>',
	),
	next: icon('<path d="m9.5 6 6 6-6 6"/>'),
	/** To the edge, where only the dashes are left. */
	away: icon('<path d="M19.5 5v14M4.5 12h10M10.5 8l4 4-4 4"/>'),
	fold: icon('<path d="m8 5 4 4 4-4M8 19l4-4 4 4"/>'),
	unfold: icon('<path d="m8 9 4-4 4 4M8 15l4 4 4-4"/>'),
};

/** Markup that a host gave, or one of these. */
export function button(
	className: string,
	markup: string,
	label: string,
	run: () => void,
): HTMLButtonElement {
	const made = document.createElement("button");
	made.type = "button";
	made.className = className;
	relabel(made, markup, label);
	// The caret stays in the text, and the keyboard with it.
	made.addEventListener("mousedown", (event) => event.preventDefault());
	made.addEventListener("click", run);
	return made;
}

export function relabel(made: HTMLElement, markup: string, label: string) {
	made.innerHTML = markup;
	made.title = label;
	made.setAttribute("aria-label", label);
}

export const el = (tag: string, className: string, ...inside: Node[]) => {
	const made = document.createElement(tag);
	made.className = className;
	made.append(...inside);
	return made;
};

export const isCalm = () =>
	matchMedia("(prefers-reduced-motion: reduce)").matches;
export const PUSH = "cubic-bezier(.32,.72,0,1)";
