import { el, isCalm } from "./icons";

/** As in the styles. */
const LEAVES_MS = 280;
/** This far it has to be taken back, of its width; or this fast, px/ms. */
const FAR = 0.4;
const FAST = 0.35;

/**
 * A panel out of the left or the right edge, over what is there. The text is
 * neither moved nor darkened. It follows a finger back to its edge.
 */
export class Drawer {
	readonly element = el("div", "fo-floating yol-drawer");
	private readonly beside = el("div", "yol-beside");
	private gone: Promise<void> | null = null;
	private readonly offs: (() => void)[] = [];

	constructor(
		private readonly layer: HTMLElement,
		readonly side: "left" | "right",
		label: string,
		/** It begins to go, however that came about. */
		private readonly onClose: () => void,
	) {
		const { element, beside } = this;
		element.dataset.side = side;
		element.setAttribute("role", "dialog");
		element.setAttribute("aria-modal", "true");
		element.setAttribute("aria-label", label);
		element.tabIndex = -1;
		beside.addEventListener("click", () => void this.close());
		for (const each of [element, beside]) this.follow(each);
	}

	open() {
		const { element, beside, layer } = this;
		layer.append(beside, element);
		const onKey = (event: KeyboardEvent) => {
			// Something in it, or above it, may have closed first.
			if (event.key !== "Escape" || event.defaultPrevented || event.isComposing)
				return;
			event.preventDefault();
			event.stopPropagation();
			void this.close();
		};
		element.addEventListener("keydown", onKey);
		document.addEventListener("keydown", onKey);
		// The field in it is not under the keyboard.
		const port = window.visualViewport;
		const fit = () => {
			if (!port) return;
			const low = window.innerHeight - port.height - port.offsetTop;
			element.style.setProperty("--low", `${Math.max(0, Math.round(low))}px`);
		};
		fit();
		port?.addEventListener("resize", fit);
		this.offs.push(
			() => document.removeEventListener("keydown", onKey),
			() => port?.removeEventListener("resize", fit),
		);
		void element.offsetWidth;
		element.dataset.open = "";
	}

	close(): Promise<void> {
		if (this.gone) return this.gone;
		const { element, beside } = this;
		for (const off of this.offs.splice(0)) off();
		beside.remove();
		if (element.contains(document.activeElement))
			(document.activeElement as HTMLElement).blur();
		element.style.transform = "";
		delete element.dataset.held;
		delete element.dataset.open;
		element.inert = true;
		this.gone = new Promise((done) =>
			setTimeout(
				() => {
					element.remove();
					done();
				},
				isCalm() ? 0 : LEAVES_MS,
			),
		);
		this.onClose();
		return this.gone;
	}

	private follow(each: HTMLElement) {
		const { element } = this;
		const sign = this.side === "left" ? -1 : 1;
		let from: { x: number; y: number; on: boolean } | null = null;
		let by = 0;
		let seen: [time: number, by: number][] = [];
		each.addEventListener("pointerdown", (e) => {
			if (e.pointerType === "mouse") return;
			from = { x: e.clientX, y: e.clientY, on: false };
			by = 0;
			seen = [];
		});
		each.addEventListener("pointermove", (e) => {
			if (!from || this.gone) return;
			const x = e.clientX - from.x;
			const y = e.clientY - from.y;
			if (!from.on) {
				// Up or down it is the list that moves.
				if (Math.abs(y) > 10 && Math.abs(y) > Math.abs(x)) from = null;
				if (!from || Math.abs(x) < 9) return;
				from.on = true;
				from.x += Math.sign(x) * 9;
				each.setPointerCapture(e.pointerId);
				element.dataset.held = "";
			}
			by = (e.clientX - from.x) * sign;
			// Away from its edge it gives way a little.
			if (by < 0) by = -14 * (1 - Math.exp(by / 60));
			seen = [
				...seen.filter(([time]) => e.timeStamp - time < 80),
				[e.timeStamp, by],
			];
			element.style.transform = `translateX(${by * sign}px)`;
		});
		const end = (e: PointerEvent) => {
			const held = from?.on;
			from = null;
			if (!held) return;
			const [time, was] = seen[0] ?? [e.timeStamp, by];
			const speed = (by - was) / Math.max(1, e.timeStamp - time);
			// The click that may come with letting go chooses nothing; the next one does.
			const swallow = (click: Event) => {
				click.stopPropagation();
				click.preventDefault();
			};
			window.addEventListener("click", swallow, { capture: true, once: true });
			setTimeout(
				() => window.removeEventListener("click", swallow, { capture: true }),
				60,
			);
			delete element.dataset.held;
			if (speed > FAST || (by > element.offsetWidth * FAR && speed > -0.1))
				void this.close();
			else element.style.transform = "";
		};
		each.addEventListener("pointerup", end);
		each.addEventListener("pointercancel", end);
	}
}
