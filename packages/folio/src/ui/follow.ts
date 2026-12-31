/**
 * Tells what lies over the text when that text moved: another width, a word
 * more, a picture that is there now. Before anything of it is painted.
 */
import { followIn } from "../layout/words";
import { floats, getSchema } from "../model/schema";
import type { Block } from "../model/types";

/** What changes in there is drawn, and moves no text. */
const OVER = ".floats, [data-floats], svg";

interface Watched {
	runs: Set<() => void>;
	stop(): void;
}
const watched = new WeakMap<Element, Watched>();

function watch(text: Element): Watched {
	const runs = new Set<() => void>();
	let waiting = false;
	const run = () => {
		waiting = false;
		for (const each of [...runs]) each();
	};
	const soon = () => {
		if (waiting) return;
		waiting = true;
		// After whoever else hears of the same change and draws something.
		queueMicrotask(run);
	};
	const written = new MutationObserver((records) => {
		const isText = ({ target, addedNodes, removedNodes }: MutationRecord) => {
			const at = target instanceof Element ? target : target.parentElement;
			if (!at || at.closest(OVER)) return false;
			const all = [...addedNodes, ...removedNodes];
			// Its own frames, and one that is drawn over the text as well.
			return (
				!all.length ||
				all.some((node) => !(node instanceof Element && node.matches(OVER)))
			);
		};
		if (records.some(isText)) soon();
	});
	written.observe(text, {
		childList: true,
		characterData: true,
		// A block that is looked at, or was accepted, has other room around it.
		attributes: true,
		subtree: true,
	});
	text.addEventListener("transitionend", soon);
	const sized = new ResizeObserver(run);
	sized.observe(text);
	void document.fonts?.ready.then(run);
	return {
		runs,
		stop() {
			text.removeEventListener("transitionend", soon);
			written.disconnect();
			sized.disconnect();
			runs.clear();
		},
	};
}

/** `run` at every change of the text in `text`; returns what ends it. */
export function onTextMoved(text: Element, run: () => void): () => void {
	const all = watched.get(text) ?? watch(text);
	watched.set(text, all);
	all.runs.add(run);
	return () => {
		all.runs.delete(run);
		if (all.runs.size) return;
		all.stop();
		watched.delete(text);
	};
}

const followsOf = (block: Block) => getSchema(block.type)?.follow ?? null;

/** For finished HTML: what lies over it goes to its words, now and from then on. */
export class Follower {
	private stop: (() => void) | null = null;

	constructor(
		private readonly article: HTMLElement,
		/** What is in it, and the blocks it was made of. */
		private readonly parts: () => Iterable<{
			element: HTMLElement;
			blocks: readonly Block[];
		}>,
	) {}

	/** Something of it is there anew. */
	update() {
		const parts = [...this.parts()];
		const isNeeded = parts.some(({ blocks }) =>
			blocks.some((block) => floats(block) && followsOf(block)),
		);
		if (!isNeeded) return this.destroy();
		this.stop ??= onTextMoved(this.article, this.run);
		this.run();
	}
	private run = () => {
		for (const { element, blocks } of this.parts())
			followIn(element, blocks, followsOf, floats, this.article);
	};
	destroy() {
		this.stop?.();
		this.stop = null;
	}
}
