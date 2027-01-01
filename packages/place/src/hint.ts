import type { Editor } from "./editor";

const STAYS_MS = 8000;
const LEAVES_MS = 220;

/**
 * Says it at the bottom of the text, above what lies there. It goes away by
 * itself, or when one reads on; it takes neither the caret nor the keyboard.
 */
export function showHint(
	{ root, t }: Editor,
	words: string,
	go: () => void,
): () => void {
	const scroller = root?.querySelector<HTMLElement>("[data-scroller]");
	if (!root || !scroller) return () => {};
	const place = document.createElement("div");
	place.className = "ypl-place";
	place.setAttribute("role", "status");
	const button = document.createElement("button");
	button.type = "button";
	button.className = "fo-floating ypl-hint";
	const said = document.createElement("span");
	said.textContent = words;
	const act = document.createElement("b");
	act.textContent = t("place.go");
	button.append(said, act);
	place.append(button);

	const [frame, text] = [root, scroller].map((el) =>
		el.getBoundingClientRect(),
	);
	// What the look keeps free there, for its own controls.
	const free =
		Number.parseFloat(getComputedStyle(scroller).scrollPaddingBottom) || 0;
	place.style.left = `${text.left - frame.left}px`;
	place.style.width = `${text.width}px`;
	place.style.bottom = `${frame.bottom - text.bottom + free + 12}px`;

	let timer = 0;
	const close = () => {
		clearTimeout(timer);
		scroller.removeEventListener("scroll", onScroll);
		button.disabled = true;
		button.dataset.leaving = "";
		setTimeout(() => place.remove(), LEAVES_MS);
	};
	const wait = () => {
		clearTimeout(timer);
		timer = window.setTimeout(close, STAYS_MS);
	};
	const from = scroller.scrollTop;
	const onScroll = () => {
		if (Math.abs(scroller.scrollTop - from) > scroller.clientHeight) close();
	};
	button.addEventListener("pointerdown", (event) => event.preventDefault());
	button.addEventListener("mousedown", (event) => event.preventDefault());
	button.addEventListener("click", () => {
		close();
		go();
	});
	button.addEventListener("pointerenter", () => clearTimeout(timer));
	button.addEventListener("pointerleave", () => {
		if (!button.disabled) wait();
	});
	scroller.addEventListener("scroll", onScroll, { passive: true });
	root.append(place);
	wait();
	return close;
}
