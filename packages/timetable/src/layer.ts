/**
 * A card over the page: out of what was pressed where there is room, from below
 * on a phone. A modal dialog, so that it lies above everything and keeps the
 * focus; it takes the colors of the place it was opened from.
 */
export interface LayerOptions {
	/** What it belongs to, for its colors. */
	home: Element;
	from?: Element | null;
	label: string;
	onOpen?(close: () => void): void;
	onClose?(): void;
}

export interface Layer {
	el: HTMLElement;
	/** Again where it belongs, after it became higher or lower. */
	place(): void;
	close(): void;
}

const WIDTH = 360;
const roomy = () => matchMedia("(min-width:700px) and (min-height:480px)");
export const calm = () =>
	matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Light or dark, as the page or the editor around it has it. */
export function isDark(home: Element): boolean {
	const theme = home.closest("[data-theme]")?.getAttribute("data-theme");
	if (theme === "dark" || theme === "light") return theme === "dark";
	return matchMedia("(prefers-color-scheme: dark)").matches;
}

/** A dialog in the colors of where it was opened. */
function cover({ home, label }: LayerOptions, kind = "") {
	const dialog = document.createElement("dialog");
	dialog.className = `tt-layer folio-layer${kind}`;
	for (const name of ["data-theme", "data-skin", "data-glass"]) {
		const value = home.closest(`[${name}]`)?.getAttribute(name);
		if (value) dialog.setAttribute(name, value);
	}
	dialog.toggleAttribute("data-dark", isDark(home));
	dialog.setAttribute("aria-label", label);
	return dialog;
}

/**
 * Shows it. What takes the focus may still lie outside, where its way in
 * begins: the browser scrolls there, and it would be seen in its place for one
 * picture before it comes.
 */
function show(dialog: HTMLDialogElement) {
	dialog.showModal();
	dialog.scrollTop = 0;
}

/** Closes it by all that closes one; gives back what does. */
function closing(
	dialog: HTMLDialogElement,
	ms: number,
	{ onOpen, onClose }: LayerOptions,
	before?: () => void,
) {
	let closed = false;
	const close = () => {
		if (closed) return;
		closed = true;
		dialog.inert = true;
		delete dialog.dataset.open;
		before?.();
		setTimeout(
			() => {
				dialog.close();
				dialog.remove();
			},
			calm() ? 0 : ms,
		);
		onClose?.();
	};
	dialog.addEventListener("cancel", (e) => {
		e.preventDefault();
		close();
	});
	dialog.addEventListener("click", (e) => {
		if (e.target === dialog) close();
	});
	// The page's own shortcuts are not for what is typed here.
	dialog.addEventListener("keydown", (e) => {
		e.stopPropagation();
		if (e.key !== "Escape" || e.isComposing) return;
		e.preventDefault();
		close();
	});
	onOpen?.(close);
	return close;
}

export interface MenuOptions extends LayerOptions {
	items: readonly { icon: string; label: string; run(): void }[];
}

/** A few words to choose from, small and at the button, also on a phone. */
export function openMenu(options: MenuOptions): Layer {
	const { from, items } = options;
	const dialog = cover(options, " tt-menus");
	const menu = document.createElement("div");
	menu.className = "tt-menu";
	menu.setAttribute("role", "menu");
	for (const { icon, label, run } of items) {
		const button = document.createElement("button");
		button.type = "button";
		button.setAttribute("role", "menuitem");
		button.innerHTML = icon;
		button.append(label);
		button.addEventListener("click", () => {
			close();
			// Its card is another one, after this gave back the page.
			requestAnimationFrame(run);
		});
		menu.append(button);
	}
	menu.addEventListener("keydown", (e) => {
		const by = { ArrowDown: 1, ArrowUp: -1 }[e.key];
		if (!by) return;
		e.preventDefault();
		const all = [...menu.querySelectorAll("button")];
		const at = all.indexOf(document.activeElement as HTMLButtonElement);
		all[(at + by + all.length) % all.length].focus();
	});
	dialog.append(menu);
	document.body.append(dialog);
	const gone = () => close();
	const close = closing(dialog, 200, options, () =>
		removeEventListener("resize", gone),
	);
	// It would stand beside nothing.
	addEventListener("resize", gone);
	const place = () => {
		const box = from?.getBoundingClientRect() ?? new DOMRect(innerWidth / 2);
		const { offsetWidth: width, offsetHeight: height } = menu;
		const x = Math.max(
			8,
			Math.min(box.right - width + 4, innerWidth - width - 8),
		);
		const isBelow = box.bottom + 8 + height <= innerHeight - 8;
		const y = Math.max(8, isBelow ? box.bottom + 8 : box.top - 8 - height);
		menu.style.left = `${x}px`;
		menu.style.top = `${y}px`;
		menu.style.transformOrigin = `${box.left + box.width / 2 - x}px ${isBelow ? -8 - box.height / 2 : height + 8 + box.height / 2}px`;
	};
	show(dialog);
	place();
	menu.getBoundingClientRect();
	dialog.dataset.open = "";
	return { el: menu, place, close };
}

export function openLayer(options: LayerOptions): Layer {
	const { from } = options;
	const dialog = cover(options);
	const card = document.createElement("section");
	card.className = "tt-card";
	card.tabIndex = -1;
	// Not the first field: that would call the keyboard of a phone.
	card.setAttribute("autofocus", "");
	dialog.append(card);
	document.body.append(dialog);

	const origin = from?.getBoundingClientRect() ?? {
		left: innerWidth / 2,
		right: innerWidth / 2,
		top: 60,
		bottom: 60,
		width: 0,
		height: 0,
	};
	const place = () => {
		const { style } = card;
		const view = window.visualViewport;
		// The keyboard of a phone lies over the page: the card goes above it.
		const keys = view
			? Math.max(0, innerHeight - view.height - view.offsetTop)
			: 0;
		style.setProperty("--tt-keys", `${keys}px`);
		style.setProperty("--tt-high", `${view?.height ?? innerHeight}px`);
		if (!roomy().matches) return;
		const height = Math.min(card.scrollHeight, innerHeight - 24);
		// Under a button near the top, beside a lesson.
		const under = origin.height < 60 && origin.top < innerHeight / 3;
		const right = origin.right + 10 + WIDTH <= innerWidth - 12;
		const within = (x: number, most: number) =>
			Math.max(12, Math.min(x, most - 12));
		const x = under
			? within(origin.right - WIDTH + 44, innerWidth - WIDTH)
			: right
				? origin.right + 10
				: within(origin.left - 10 - WIDTH, innerWidth - WIDTH);
		const y = within(
			under ? origin.bottom + 10 : origin.top - 20,
			innerHeight - height,
		);
		style.setProperty("--tt-x", `${x}px`);
		style.setProperty("--tt-y", `${y}px`);
		style.transformOrigin = `${origin.left + origin.width / 2 - x}px ${origin.top + origin.height / 2 - y}px`;
		style.setProperty(
			"--tt-from",
			`${Math.min(0.8, Math.max(0.5, origin.width / WIDTH))}`,
		);
	};

	const close = closing(dialog, 340, options, () => {
		window.visualViewport?.removeEventListener("resize", place);
		removeEventListener("resize", place);
	});
	window.visualViewport?.addEventListener("resize", place);
	addEventListener("resize", place);

	return {
		el: card,
		place() {
			if (!dialog.open) {
				show(dialog);
				place();
				// Where it starts from has to be drawn once.
				card.getBoundingClientRect();
				dialog.dataset.open = "";
			} else place();
		},
		close,
	};
}
