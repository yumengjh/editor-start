type Child = Node | string | null | undefined | false;

export interface Props {
	class?: string;
	/** Tooltip and accessible name. */
	label?: string;
	/** Trusted SVG markup from this package. */
	html?: string;
	style?: Record<string, string>;
	attrs?: Record<string, string | boolean | undefined>;
	on?: Record<string, (e: Event) => void>;
}

export function h<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	props: Props = {},
	...children: Child[]
): HTMLElementTagNameMap[K] {
	const el = document.createElement(tag);
	if (props.class) el.className = props.class;
	if (props.html !== undefined) el.innerHTML = props.html;
	if (props.label) {
		el.title = props.label;
		el.setAttribute("aria-label", props.label);
	}
	for (const [name, value] of Object.entries(props.style ?? {}))
		el.style.setProperty(name, value);
	for (const [name, value] of Object.entries(props.attrs ?? {}))
		if (value === true) el.setAttribute(name, "");
		else if (value !== false && value !== undefined)
			el.setAttribute(name, value);
	for (const [name, listener] of Object.entries(props.on ?? {}))
		el.addEventListener(name, listener);
	el.append(
		...children.filter((c): c is Node | string => Boolean(c) || c === ""),
	);
	return el;
}

export function button(
	label: string,
	html: string,
	onClick: (e: MouseEvent) => void,
	className = "yb-btn",
): HTMLButtonElement {
	return h("button", {
		class: className,
		label,
		html,
		attrs: { type: "button" },
		on: { click: (e) => onClick(e as MouseEvent) },
	});
}
