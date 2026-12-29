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

export function openLayer(options: LayerOptions): Layer {
	const { home, from, label, onOpen, onClose } = options;
	const dialog = document.createElement("dialog");
	dialog.className = "tt-layer folio-layer";
	for (const name of ["data-theme", "data-skin", "data-glass"]) {
		const value = home.closest(`[${name}]`)?.getAttribute(name);
		if (value) dialog.setAttribute(name, value);
	}
	dialog.toggleAttribute("data-dark", isDark(home));
	const card = document.createElement("section");
	card.className = "tt-card";
	card.tabIndex = -1;
	// Not the first field: that would call the keyboard of a phone.
	card.setAttribute("autofocus", "");
	dialog.setAttribute("aria-label", label);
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
			`${Math.min(0.5, Math.max(0.16, origin.width / WIDTH))}`,
		);
	};

	let closed = false;
	const close = () => {
		if (closed) return;
		closed = true;
		dialog.inert = true;
		delete dialog.dataset.open;
		window.visualViewport?.removeEventListener("resize", place);
		removeEventListener("resize", place);
		setTimeout(
			() => {
				dialog.close();
				dialog.remove();
			},
			calm() ? 0 : 340,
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
	window.visualViewport?.addEventListener("resize", place);
	addEventListener("resize", place);
	onOpen?.(close);

	return {
		el: card,
		place() {
			if (!dialog.open) {
				dialog.showModal();
				place();
				// Where it starts from has to be drawn once.
				card.getBoundingClientRect();
				dialog.dataset.open = "";
			} else place();
		},
		close,
	};
}
