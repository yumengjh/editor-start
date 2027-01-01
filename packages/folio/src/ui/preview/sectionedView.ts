import {
	type HtmlSection,
	HtmlSections,
	type SectionLayout,
} from "../../markdown/sections";
import type { Block } from "../../model/types";
import { Follower } from "../follow";
import type { FenwickHeights } from "../virtual/fenwick";
import type { IndexRange } from "../virtual/types";
import { buildSegments, sameRange } from "../virtual/windowing";
import { type PreviewLayout, SectionHeights } from "./heights";
import {
	type Overscan,
	PreviewWindow,
	type WindowHost,
	type WindowModel,
} from "./previewWindow";
import type { ScrollPort } from "./scrollPort";

/** No range yet: the first alignment always sets one. */
const UNSET: IndexRange = { from: -1, to: -1 };
const SAMPLE = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

/** Class of a section element. */
export const SECTION_CLASS = "fo-preview-section";
const SPACER_CLASS = "fo-preview-spacer";

/** Font metrics and width of the article, for the height estimates. */
export function readLayout(article: HTMLElement): PreviewLayout {
	const view = article.ownerDocument.defaultView;
	const style = view?.getComputedStyle(article);
	const font = Number.parseFloat(style?.fontSize ?? "") || 16;
	const lineHeight = style?.lineHeight ?? "";
	const line = lineHeight.endsWith("px")
		? Number.parseFloat(lineHeight)
		: (Number.parseFloat(lineHeight) || 1.6) * font;
	const context = article.ownerDocument
		.createElement("canvas")
		.getContext("2d");
	let unit = font / 2;
	if (context && style) {
		context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
		unit = context.measureText(SAMPLE).width / SAMPLE.length || unit;
	}
	return { width: article.clientWidth || 720, font, line, unit };
}

export interface SectionedViewOptions {
	/** Where the document scrolls. */
	port: ScrollPort;
	/** The element the sections render into; its class names are the caller's. */
	article: HTMLElement;
	blocks: readonly Block[];
	/** Height rendered beyond the viewport, in viewport heights. Default `{ before: 1, after: 2 }`. */
	overscan?: Overscan;
	/** Runs on a section's element each time its HTML is set: highlighting, link attributes. */
	enhance?(element: HTMLElement): void;
	/** A faster block lookup than a scan (the editor's store). */
	indexOfBlock?(id: string): number;
	/**
	 * Take over the sections already in the article (server-rendered, with
	 * `data-key`) instead of rendering them again; anything else in it is
	 * replaced.
	 */
	adopt?: boolean;
	/** Of what the blocks write themselves: "zh", "en" (default). */
	locale?: string;
}

interface Mounted {
	element: HTMLElement;
	section: HtmlSection;
}

/**
 * Markup (the contract with server-rendered HTML, render/shell.ts):
 *
 * ```html
 * <article class="fo-preview fo-preview-virtual">   <!-- the caller's -->
 *   <div class="fo-preview-section fo-preview-first" data-key="{first block id}">…section HTML…</div>
 *   <div class="fo-preview-section" data-key="…">…</div>
 *   <div class="fo-preview-spacer" aria-hidden="true" data-from="12" data-to="340" style="height: 51234px"></div>
 *   <div class="fo-preview-section fo-preview-last" data-key="…">…</div>
 * </article>
 * ```
 *
 * - A section is a `div` directly in the article; its HTML is
 *   `serializeHtml` of its blocks (`HtmlSection.html()`), its `data-key` the
 *   id of its first block (`HtmlSection.key`). `fo-preview-first` marks the
 *   document's first section, `fo-preview-last` its last.
 * - Spacers stand in for the sections not mounted (`data-from` / `data-to`:
 *   section indexes, end exclusive).
 * - With `adopt`, sections already in the article with a `data-key` are
 *   reused as they are (only `enhance` runs on them); everything else in
 *   the article (a server placeholder, `fo-view-placeholder`) is removed.
 *
 * A long document's HTML in sections (markdown/sections.ts), of which only
 * those near the viewport are in the DOM. No framework: the editor's preview
 * (VirtualPreview.tsx) and the read-only renderer (render/) both wrap it.
 *
 * - Sections are cached by block identity: an edit regenerates the HTML of
 *   the section that holds the changed block only.
 * - Heights are estimated from the blocks, measured once mounted (and by
 *   ResizeObserver afterwards), and the scroll position is corrected for the
 *   difference before the browser paints (previewWindow.ts).
 * - `enhance` runs only on mounted sections.
 */
export class SectionedView {
	private readonly cache: HtmlSections;
	private readonly heights: SectionHeights;
	private readonly window: PreviewWindow;
	private readonly article: HTMLElement;
	private readonly mounted = new Map<string, Mounted>();
	private readonly spacers: HTMLElement[] = [];
	private readonly enhance: ((element: HTMLElement) => void) | undefined;
	private readonly follower: Follower;
	private adoptable: Map<string, HTMLElement> | null = null;
	private blocks: readonly Block[];
	private layout: SectionLayout;
	private keyIndex: Map<string, number>;
	private index: FenwickHeights;
	private model: WindowModel;
	private range: IndexRange = UNSET;
	private pin: string | null = null;
	private indexDirty = false;
	// Nothing is rendered before the first alignment has picked a range, so
	// server-rendered sections stay in place until they are taken over.
	private domDirty = false;
	private destroyed = false;

	constructor(options: SectionedViewOptions) {
		const article = options.article;
		const view = article.ownerDocument.defaultView;
		if (!view) throw new Error("SectionedView needs a document with a window");
		this.article = article;
		this.enhance = options.enhance;
		this.follower = new Follower(article, () =>
			[...this.mounted.values()].map(({ element, section }) => ({
				element,
				blocks: section.blocks,
			})),
		);
		this.cache = new HtmlSections({ view: { locale: options.locale } });
		this.blocks = options.blocks;
		if (options.adopt) {
			this.adoptable = new Map();
			for (const element of article.querySelectorAll<HTMLElement>(
				`:scope > .${SECTION_CLASS}[data-key]`,
			))
				this.adoptable.set(element.dataset.key ?? "", element);
		}
		this.heights = new SectionHeights(readLayout(article));
		this.layout = this.cache.build(this.blocks);
		this.keyIndex = keyIndexOf(this.layout);
		this.index = this.heights.build(this.layout.sections);
		this.model = this.snapshot();
		const indexOfBlock = options.indexOfBlock;
		const host: WindowHost = {
			read: () => this.model,
			indexOfBlock: (id) =>
				indexOfBlock
					? indexOfBlock(id)
					: this.blocks.findIndex((block) => block.id === id),
			setRange: (range) => {
				if (sameRange(range, this.range)) return;
				this.range = range;
				this.domDirty = true;
			},
			setPin: (key) => {
				if (key === this.pin) return;
				this.pin = key;
				this.domDirty = true;
			},
			refresh: () => {
				this.indexDirty = true;
			},
			relayout: () => {
				if (this.heights.setLayout(readLayout(article))) this.indexDirty = true;
			},
			commit: () => this.commit(),
		};
		this.window = new PreviewWindow(
			view,
			options.port,
			article,
			this.heights,
			host,
		);
		if (options.overscan) this.window.overscan = { ...options.overscan };
		this.window.sync();
		this.adoptable = null;
	}

	/** Show another version of the document. */
	setBlocks(blocks: readonly Block[]): void {
		if (this.destroyed || blocks === this.blocks) return;
		this.blocks = blocks;
		this.layout = this.cache.build(blocks);
		this.keyIndex = keyIndexOf(this.layout);
		this.indexDirty = true;
		this.window.sync();
	}

	setOverscan(overscan: Overscan): void {
		const current = this.window.overscan;
		if (current.before === overscan.before && current.after === overscan.after)
			return;
		this.window.overscan = { ...overscan };
		this.window.sync();
	}

	/** Bring a block's rendering to the top of the viewport (it stays there while sections around it settle). */
	scrollToBlock(id: string): void {
		if (!this.destroyed) this.window.scrollToBlock(id);
	}

	/** The block so many px below the top of what can be read, and how far into it that is. */
	blockAt(below: number): { id: string; part: number } | null {
		return this.destroyed ? null : this.window.blockAt(below);
	}

	/** Run `enhance` again on every mounted section (e.g. once a highlighter has loaded). */
	enhanceMounted(): void {
		if (!this.enhance) return;
		for (const { element } of this.mounted.values()) this.enhance(element);
	}

	/** Number of sections the document is cut into. */
	get sectionCount(): number {
		return this.layout.sections.length;
	}

	/** Stop observing and remove what this view rendered. */
	destroy(): void {
		if (this.destroyed) return;
		this.destroyed = true;
		this.window.disconnect();
		this.follower.destroy();
		for (const { element } of this.mounted.values()) element.remove();
		for (const spacer of this.spacers) spacer.remove();
		this.mounted.clear();
	}

	private snapshot(): WindowModel {
		return {
			blocks: this.blocks,
			sections: this.layout.sections,
			starts: this.layout.starts,
			heights: this.index,
			keyIndex: this.keyIndex,
			rendered: this.range,
		};
	}

	/** Apply pending changes to the DOM (called by the windowing inside `sync`). */
	private commit(): boolean {
		if (this.destroyed || (!this.indexDirty && !this.domDirty)) return false;
		if (this.indexDirty) {
			this.indexDirty = false;
			this.index = this.heights.build(this.layout.sections);
		}
		this.domDirty = false;
		this.render();
		this.model = this.snapshot();
		return true;
	}

	private render(): void {
		const { sections } = this.layout;
		const count = sections.length;
		const pinned = this.pin === null ? undefined : this.keyIndex.get(this.pin);
		const wanted: HTMLElement[] = [];
		const keep = new Set<string>();
		let spacerCount = 0;
		for (const segment of buildSegments(
			this.index,
			this.range,
			pinned === undefined ? [] : [pinned],
		)) {
			if (segment.kind === "spacer") {
				const spacer = this.spacer(spacerCount++);
				spacer.dataset.from = String(segment.from);
				spacer.dataset.to = String(segment.to);
				const height = `${segment.height}px`;
				if (spacer.style.height !== height) spacer.style.height = height;
				wanted.push(spacer);
				continue;
			}
			for (let i = segment.from; i < segment.to; i++) {
				const section = sections[i];
				keep.add(section.key);
				wanted.push(this.mount(section, i === 0, i === count - 1));
			}
		}
		for (const [key, entry] of this.mounted) {
			if (keep.has(key)) continue;
			this.mounted.delete(key);
			entry.element.remove();
			this.window.attach(key, null);
		}
		for (let i = spacerCount; i < this.spacers.length; i++)
			this.spacers[i].remove();
		this.spacers.length = spacerCount;
		// Put the wanted nodes in order, moving as few as possible; whatever
		// else is in the article ends up after them and is removed.
		const article = this.article;
		let cursor: ChildNode | null = article.firstChild;
		for (const node of wanted) {
			if (node === cursor) cursor = cursor.nextSibling;
			else article.insertBefore(node, cursor);
		}
		while (cursor) {
			const next: ChildNode | null = cursor.nextSibling;
			cursor.remove();
			cursor = next;
		}
		this.follower.update();
	}

	private spacer(index: number): HTMLElement {
		let spacer = this.spacers[index];
		if (!spacer) {
			spacer = this.article.ownerDocument.createElement("div");
			spacer.className = SPACER_CLASS;
			spacer.setAttribute("aria-hidden", "true");
			this.spacers[index] = spacer;
		}
		return spacer;
	}

	private mount(
		section: HtmlSection,
		first: boolean,
		last: boolean,
	): HTMLElement {
		let entry = this.mounted.get(section.key);
		if (entry && entry.section !== section) {
			entry.section = section;
			entry.element.innerHTML = section.html();
			this.enhance?.(entry.element);
		}
		if (!entry) {
			let element = this.adoptable?.get(section.key);
			if (element) this.adoptable?.delete(section.key);
			else {
				element = this.article.ownerDocument.createElement("div");
				element.dataset.key = section.key;
				element.innerHTML = section.html();
			}
			this.enhance?.(element);
			entry = { element, section };
			this.mounted.set(section.key, entry);
			this.window.attach(section.key, element);
		}
		let className = SECTION_CLASS;
		if (first) className += " fo-preview-first";
		if (last) className += " fo-preview-last";
		if (entry.element.className !== className)
			entry.element.className = className;
		return entry.element;
	}
}

function keyIndexOf(layout: SectionLayout): Map<string, number> {
	return new Map(layout.sections.map((section, index) => [section.key, index]));
}
