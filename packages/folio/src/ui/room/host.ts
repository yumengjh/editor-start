import type { RoomState, TextRoom } from "../../room";
import { holdView } from "../side/holdView";

/** As `--ui-push` of the look: it starts at once, and comes to rest slowly. */
const MOVE = { duration: 380, easing: "cubic-bezier(.32,.72,0,1)" };

/** The most that somebody needs, of each side. */
export function mostOf(rooms: Iterable<TextRoom>): Required<TextRoom> {
	const most = { left: 0, right: 0 };
	for (const { left = 0, right = 0 } of rooms) {
		most.left = Math.max(most.left, left);
		most.right = Math.max(most.right, right);
	}
	return most;
}

const innerWidth = (root: HTMLElement) => {
	const { paddingLeft, paddingRight } = getComputedStyle(root);
	return Math.round(
		root.clientWidth -
			Number.parseFloat(paddingLeft) -
			Number.parseFloat(paddingRight),
	);
};

/** Who wants room beside the text, and how the text gets there. */
export class RoomHost {
	private readonly rooms = new Map<string, TextRoom>();
	private given: Required<TextRoom> = { left: 0, right: 0 };
	/** It was seen: from then on it moves, instead of being elsewhere. */
	private seen = false;

	constructor(
		private readonly root: () => HTMLElement | null,
		private readonly cards: {
			has(): boolean;
			subscribe(listener: () => void): () => void;
		},
	) {}

	set(owner: string, room: TextRoom | null) {
		if (room) this.rooms.set(owner, room);
		else if (!this.rooms.delete(owner)) return;
		const next = mostOf(this.rooms.values());
		const { given } = this;
		if (next.left === given.left && next.right === given.right) return;
		this.given = next;
		const root = this.root();
		if (!root) return;
		const put = () => {
			root.toggleAttribute("data-room", next.left + next.right > 0);
			root.style.setProperty("--fo-left", `${next.left}px`);
			root.style.setProperty("--fo-right", `${next.right}px`);
		};
		if (this.seen) glide(root, put);
		else {
			put();
			requestAnimationFrame(() =>
				requestAnimationFrame(() => {
					this.seen = true;
				}),
			);
		}
	}

	subscribe(listener: (state: RoomState) => void): () => void {
		const root = this.root();
		if (!root) return () => {};
		let last: RoomState | null = null;
		const look = () => {
			const state = { width: innerWidth(root), cards: this.cards.has() };
			if (last?.width === state.width && last.cards === state.cards) return;
			last = state;
			listener(state);
		};
		look();
		// Its content box: that gets narrower when a panel is docked.
		const sized = new ResizeObserver(look);
		sized.observe(root);
		const off = this.cards.subscribe(look);
		return () => {
			sized.disconnect();
			off();
		};
	}
}

/** Laid out once, at its new place; then it goes there from the old one. */
function glide(root: HTMLElement, put: () => void) {
	const page = root.querySelector<HTMLElement>(
		".fo-stage > .fo-scroller > .fo-page",
	);
	if (!page) return put();
	const before = page.getBoundingClientRect();
	const back = holdView(root);
	put();
	const after = page.getBoundingClientRect();
	if (Math.abs(after.width - before.width) >= 1) back();
	const x = before.left - after.left;
	if (Math.abs(x) < 1 || matchMedia("(prefers-reduced-motion: reduce)").matches)
		return;
	for (const animation of page.getAnimations())
		if (animation.id === "fo-room") animation.cancel();
	page.animate([{ transform: `translateX(${x}px)` }, { transform: "none" }], {
		...MOVE,
		id: "fo-room",
	});
}
