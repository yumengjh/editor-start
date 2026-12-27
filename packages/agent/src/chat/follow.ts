import { make, makeIcon, pressable } from "../editor";
import { icons } from "../icons";

/** So near the end that one is there. */
const NEAR = 6;

/**
 * A box that is scrolled along with what comes in at its end, until the user
 * goes back in it. Then it stays there, and a button leads to the newest.
 */
export function drawFollowing(
	className: string,
	label: string,
	/** Whether there is an end to be at; else it is read from the top. */
	hasEnd = () => true,
) {
	const inside = make("div", `${className}-inside`);
	const box = make("div", className, inside);
	const latest = pressable(
		make("button", "ya-latest", makeIcon(icons.down), make("span", "", label)),
		() => toEnd(),
	);
	latest.hidden = true;
	const element = make("div", `${className}-frame`, box, latest);
	let follows = true;
	let top = 0;
	let height = 0;
	/** When a finger, a wheel or a key last moved it. */
	let byHand = Number.NEGATIVE_INFINITY;
	const hand = () => {
		byHand = performance.now();
	};

	const gap = () => box.scrollHeight - box.clientHeight - box.scrollTop;
	const setFollows = (next: boolean) => {
		follows = next;
		latest.hidden = next;
	};
	const toEnd = () => {
		setFollows(true);
		box.scrollTop = hasEnd() ? box.scrollHeight : 0;
		top = box.scrollTop;
		height = box.scrollHeight;
	};
	box.addEventListener(
		"scroll",
		() => {
			const { scrollTop } = box;
			if (gap() <= NEAR) setFollows(true);
			// Down is on the way to the end; only up is away from it. When something
			// above folds up the browser goes up, too: that is nobody's wish.
			else if (
				scrollTop < top - 1 &&
				(box.scrollHeight === height || performance.now() - byHand < 1000)
			)
				setFollows(false);
			top = scrollTop;
			height = box.scrollHeight;
		},
		{ passive: true },
	);
	for (const name of ["wheel", "touchmove", "pointerdown", "keydown"] as const)
		box.addEventListener(name, hand, { passive: true });
	// More of it, or less room, such as with the keyboard: before it is painted.
	const watch = new ResizeObserver(() => {
		if (!hasEnd()) return;
		if (follows) toEnd();
		else if (gap() <= NEAR) setFollows(true);
	});
	watch.observe(inside);
	watch.observe(box);
	return { element, box, inside, toEnd, destroy: () => watch.disconnect() };
}
