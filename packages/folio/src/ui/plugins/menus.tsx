import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import type { OpenMenuOptions } from "../../options";
import { IconSlot } from "../CustomButton";
import { useRuntime } from "../context";
import { MenuItem } from "../Dropdown";
import { keepCaret } from "../domView";
import {
	buttonAnchor,
	floatingPortal,
	useDismiss,
	useFloating,
	useOpenedFrom,
} from "../floating";

interface MenuRequest extends OpenMenuOptions {
	/** Another one is drawn anew. */
	id: number;
}

/** The one menu that somebody asked for with `editor.openMenu`. */
export class MenuController {
	current: MenuRequest | null = null;
	private count = 0;
	private listeners = new Set<() => void>();

	subscribe = (listener: () => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};

	private set(request: MenuRequest | null) {
		this.current = request;
		for (const listener of this.listeners) listener();
	}

	/** From the button of the one that is open it only closes that. */
	open(options: OpenMenuOptions): () => void {
		const isAgain = this.current?.anchor === options.anchor;
		this.close();
		if (isAgain || !options.items.length) return () => {};
		const request = { ...options, id: ++this.count };
		options.anchor.setAttribute("aria-expanded", "true");
		this.set(request);
		return () => {
			if (this.current === request) this.close();
		};
	}

	close = () => {
		const { current } = this;
		if (!current) return;
		current.anchor.setAttribute("aria-expanded", "false");
		this.set(null);
		current.onClose?.();
	};
}

export function AskedMenu() {
	const { menus } = useRuntime();
	const request = useSyncExternalStore(
		menus.subscribe,
		() => menus.current,
		() => null,
	);
	return request ? (
		<Menu key={request.id} request={request} close={menus.close} />
	) : null;
}

/** The click that this press becomes is not for what lies there. */
function dropClick() {
	const drop = (e: Event) => {
		e.preventDefault();
		e.stopPropagation();
		stop();
	};
	const stop = () => {
		document.removeEventListener("click", drop, true);
		document.removeEventListener("pointerdown", stop, true);
	};
	document.addEventListener("click", drop, true);
	document.addEventListener("pointerdown", stop, true);
}

function Menu({ request, close }: { request: MenuRequest; close(): void }) {
	const { t, layer } = useRuntime();
	const { anchor: button, label, items } = request;
	const ref = useRef<HTMLDivElement>(null);
	const trigger = useRef(button as HTMLElement);
	const [anchor, setAnchor] = useState(() => buttonAnchor(button));
	const dismiss = useCallback(
		(press?: MouseEvent) => {
			// In the text it only closes the menu; a toolbar answers at once.
			if ((press?.target as Element | null)?.closest(".fo-blocks")) dropClick();
			close();
		},
		[close],
	);
	useDismiss(ref, dismiss, true, trigger);
	useOpenedFrom(ref, button);
	const pos = useFloating(ref, anchor);

	/** What had the focus: it stays there until an arrow key asks for the menu. */
	const before = useRef<Element | null>(null);
	const leave = useRef(() => {});
	leave.current = () => {
		if (ref.current?.contains(document.activeElement))
			(before.current as HTMLElement | null)?.focus({ preventScroll: true });
		close();
	};
	useLayoutEffect(() => {
		before.current = document.activeElement;
	}, []);

	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.isComposing) return;
			if (e.key === "Tab") return leave.current();
			const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
			if (!step && e.key !== "Escape") return;
			e.preventDefault();
			e.stopPropagation();
			if (!step) return leave.current();
			const rows = [
				...(ref.current?.querySelectorAll<HTMLElement>(
					"[role=menuitem]:not(:disabled)",
				) ?? []),
			];
			const at = rows.indexOf(document.activeElement as HTMLElement);
			const next = at < 0 && step < 0 ? rows.length - 1 : at + step;
			rows[(next + rows.length) % rows.length]?.focus();
		};
		document.addEventListener("keydown", onKey, true);
		return () => document.removeEventListener("keydown", onKey, true);
	}, []);

	useEffect(() => {
		const follow = (e: Event) => {
			if (e.target instanceof Node && ref.current?.contains(e.target)) return;
			const box = button.getBoundingClientRect();
			const isSeen =
				button.isConnected && box.bottom > 0 && box.top < window.innerHeight;
			// It would stand beside nothing.
			if (!isSeen) return close();
			setAnchor(buttonAnchor(button));
		};
		document.addEventListener("scroll", follow, true);
		window.addEventListener("resize", follow);
		return () => {
			document.removeEventListener("scroll", follow, true);
			window.removeEventListener("resize", follow);
		};
	}, [button, close]);

	return floatingPortal(
		ref,
		// biome-ignore lint/a11y/noStaticElementInteractions: keeps the caret in the text while clicking
		<div
			ref={ref}
			className="fo-floating fo-menu fo-asked-menu"
			role="menu"
			aria-label={t(label)}
			style={pos ? { left: pos.left, top: pos.top } : { visibility: "hidden" }}
			onMouseDown={keepCaret}
		>
			{items.map((item, index) => (
				<MenuItem
					// biome-ignore lint/suspicious/noArrayIndexKey: they stay as they are while it is open
					key={index}
					icon={item.icon ? <IconSlot icon={item.icon} /> : undefined}
					label={t(item.label)}
					danger={item.danger}
					disabled={item.disabled}
					onClick={() => {
						leave.current();
						item.run();
					}}
				/>
			))}
		</div>,
		layer,
	);
}
