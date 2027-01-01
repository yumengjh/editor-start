import type { Editor, Heading } from "./editor";
import { isCalm } from "./icons";

function elementOf(
	editor: Editor,
	headings: readonly Heading[],
	id: string,
): HTMLElement | null {
	const { root } = editor;
	if (editor.getMode() !== "preview")
		return (
			root?.querySelector<HTMLElement>(
				`.fo-blocks [data-block-id="${CSS.escape(id)}"]`,
			) ?? null
		);
	const all = root?.querySelectorAll<HTMLElement>(
		".fo-preview :is(h1,h2,h3,h4,h5,h6)",
	);
	// Of a long document only a part is there, and which is not said.
	return all?.length === headings.length
		? all[headings.findIndex((heading) => heading.id === id)]
		: null;
}

/** Still for so many frames, it has arrived; it may take a few to set off. */
const STILL = 5;
const LONGEST_MS = 2500;

/** Goes to a heading, and shows for a moment which one it was. */
export function goTo(editor: Editor, headings: readonly Heading[], id: string) {
	editor.scrollToBlock(id, "start");
	if (isCalm()) return;
	const began = performance.now();
	let last = Number.NaN;
	let still = 0;
	const look = () => {
		const scroller = editor.root?.querySelector("[data-scroller]");
		if (!scroller || performance.now() - began > LONGEST_MS) return;
		still = scroller.scrollTop === last ? still + 1 : 0;
		last = scroller.scrollTop;
		if (still < STILL) return void requestAnimationFrame(look);
		const element = elementOf(editor, headings, id);
		if (!element || !editor.root) return;
		const tint = getComputedStyle(editor.root)
			.getPropertyValue("--fo-accent-soft")
			.trim();
		const on = {
			backgroundColor: tint,
			boxShadow: `0 0 0 6px ${tint}`,
			borderRadius: "6px",
		};
		const off = {
			backgroundColor: "transparent",
			boxShadow: "0 0 0 6px transparent",
			borderRadius: "6px",
		};
		element.animate(
			[off, { ...on, offset: 0.18 }, { ...on, offset: 0.45 }, off],
			{ duration: 1100, easing: "ease-out" },
		);
	};
	requestAnimationFrame(look);
}
