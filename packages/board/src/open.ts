import { messagesFor } from "./locale";
import type { Board, BoardOptions } from "./options";
import { BoardView } from "./view/view";

export interface OpenBoardOptions extends BoardOptions {
	/** The board grows out of this element, such as its preview. */
	from?: Element;
	/**
	 * It is open. `close` does the same as “Done”: for an app whose back button
	 * does not reach the page.
	 */
	onOpen?(close: () => void): void;
	/** After it closed, however that happened. */
	onClose?(): void;
}

const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Open a board over the whole page. “Done” and Escape call `onDone` and close
 * it; `destroy()` closes it at once.
 */
export function openBoard(options: OpenBoardOptions = {}): Board {
	const { from, onOpen, onClose, ...boardOptions } = options;
	// A modal dialog lies above everything and keeps the focus inside.
	const dialog = document.createElement("dialog");
	dialog.className = "yb-dialog";
	dialog.setAttribute(
		"aria-label",
		messagesFor(options.locale, options.messages).board,
	);
	document.body.append(dialog);
	const before = document.activeElement as HTMLElement | null;
	const { overflow } = document.documentElement.style;
	document.documentElement.style.overflow = "hidden";
	dialog.showModal();

	const origin = from?.getBoundingClientRect();
	const animate = (reverse: boolean) => {
		if (calm() || !dialog.animate) return null;
		dialog.style.transformOrigin = origin
			? `${origin.x + origin.width / 2}px ${origin.y + origin.height / 2}px`
			: "";
		return dialog.animate(
			[
				{ opacity: 0, transform: "scale(0.9)", borderRadius: "28px" },
				{ opacity: 1, transform: "none", borderRadius: "0" },
			],
			{
				duration: reverse ? 200 : 320,
				easing: "cubic-bezier(0.2, 0.9, 0.25, 1)",
				direction: reverse ? "reverse" : "normal",
				fill: "both",
			},
		);
	};

	let closed = false;
	const release = () => {
		if (closed) return false;
		closed = true;
		document.documentElement.style.overflow = overflow;
		return true;
	};
	const remove = () => {
		dialog.close();
		dialog.remove();
		before?.focus?.({ preventScroll: true });
		onClose?.();
	};
	const finish = () => {
		if (!release()) return;
		board.endEdit();
		options.onDone?.(board);
		dialog.inert = true;
		const leaving = animate(true);
		const end = () => {
			close();
			remove();
		};
		if (leaving) leaving.finished.then(end, end);
		else end();
	};

	const board = new BoardView(dialog, { ...boardOptions, onDone: finish });
	const close = board.destroy.bind(board);
	board.destroy = () => {
		const open = release();
		close();
		if (open) remove();
	};
	// The back gesture of a phone.
	dialog.addEventListener("cancel", (e) => {
		e.preventDefault();
		finish();
	});
	// The board handles Escape itself while there is something to leave.
	dialog.addEventListener("keydown", (e) => {
		if (e.key !== "Escape" || e.defaultPrevented) return;
		e.preventDefault();
		finish();
	});
	board.focus();
	animate(false)?.finished.then(
		(animation) => animation.cancel(),
		() => {},
	);
	onOpen?.(finish);
	return board;
}
