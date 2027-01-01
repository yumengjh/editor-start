import { applyBodyFont } from "../bodyFont";
import { applyEmojiFont } from "../emojiFont";
import { drawWaiting, serializeHtml, withParagraphIndent } from "../markdown";
import type { Block } from "../model/types";
import { applyHeadingWeight } from "../model/weight";
import { applyTypography } from "../typography";
import { Follower } from "../ui/follow";
import { markImages, onOpenImage } from "../ui/images/rendered";
import {
	elementPort,
	type ScrollPort,
	windowPort,
} from "../ui/preview/scrollPort";
import type { SectionedView } from "../ui/preview/sectionedView";
import {
	isVirtual,
	preloadsNow,
	resolveVirtual,
	VIRTUAL_PREVIEW_DEFAULTS,
	virtualKey,
} from "../virtualConfig";
import { blocksOfMarkdown, hasCodeBlock, outlineOf } from "./content";
import {
	enhanceElement,
	isChinese,
	langOf,
	loadedHighlighter,
	loadHighlighter,
	ROOT_CLASS,
	rootClassName,
	rootStyle,
} from "./dom";
import type {
	RenderHandle,
	RenderOptions,
	RenderOutlineItem,
	RenderSettings,
	RenderUpdate,
} from "./options";

type SectionedModule = typeof import("../ui/preview/sectionedView");

let sectioned: Promise<SectionedModule> | null = null;

/** The sectioned renderer: a chunk of its own, downloaded for long documents only. */
export function loadSectioned(): Promise<SectionedModule> {
	sectioned ??= import("../ui/preview/sectionedView").catch((error) => {
		sectioned = null;
		throw error;
	});
	return sectioned;
}

type ImagesModule = typeof import("./images");

let viewer: Promise<ImagesModule> | null = null;

/** The large view of images: downloaded when someone is about to open one. */
function loadImages(): Promise<ImagesModule> {
	viewer ??= import("./images").catch((error) => {
		viewer = null;
		throw error;
	});
	return viewer;
}

/** Room left above a heading scrolled to, px (as in the editor's preview). */
const JUMP_GAP = 8;

const scrollerKind = (scroller: RenderSettings["scroller"]) =>
	scroller === "window"
		? "window"
		: scroller && scroller !== "self"
			? "element"
			: "self";

/**
 * Render a read-only document into `target`. Short documents render whole.
 * Long documents render only the sections near the viewport.
 * When `target` already contains `renderToHtml(input, { shell: true, ... }).html`,
 * reuse its root and mounted sections. Pass the same content and virtualization
 * settings on the server and client.
 */
export function renderDocument(
	target: HTMLElement,
	options: RenderOptions,
): RenderHandle {
	return new DocumentView(target, options);
}

class DocumentView implements RenderHandle {
	private readonly root: HTMLElement;
	private readonly article: HTMLElement;
	private settings: RenderSettings;
	private markdown: string | undefined;
	private source: readonly Block[] | undefined;
	private blocks: readonly Block[] = [];
	private port: ScrollPort;
	private view: SectionedView | null = null;
	private mode: "full" | "virtual" | null = null;
	/** Server markup still to take over. */
	private adopting: "full" | "virtual" | null = null;
	private loadId = 0;
	private jump: string | null = null;
	private ready = false;
	private destroyed = false;
	private outline: RenderOutlineItem[] | null = null;
	private indexes: Map<string, number> | null = null;
	private idle: number | undefined;
	/** Takes away the image that is shown large. */
	private closeImage: (() => void) | null = null;

	constructor(target: HTMLElement, options: RenderOptions) {
		const doc = target.ownerDocument;
		const existing = target.firstElementChild;
		const article = existing?.querySelector<HTMLElement>(
			":scope > article.fo-preview",
		);
		if (
			existing instanceof HTMLElement &&
			existing.classList.contains(ROOT_CLASS) &&
			existing.hasAttribute("data-folio-ssr") &&
			article
		) {
			this.root = existing;
			this.article = article;
			this.adopting = article.classList.contains("fo-preview-virtual")
				? "virtual"
				: "full";
			existing.removeAttribute("data-folio-ssr");
		} else {
			this.root = doc.createElement("div");
			this.article = doc.createElement("article");
			this.article.className = "fo-preview";
			this.root.append(this.article);
			target.replaceChildren(this.root);
		}
		const { markdown, blocks, ...settings } = options;
		this.settings = settings;
		this.setContent(markdown, blocks);
		this.applyRoot();
		this.port = this.makePort();
		onOpenImage(this.article, (img) => void this.openImage(img));
		// The pointer comes before the press.
		this.article.addEventListener("pointerover", (e) => {
			if (e.target instanceof HTMLImageElement && this.imagesOn)
				loadImages().catch(() => {});
		});
		this.render();
	}

	/* ------------------------------ API ------------------------------ */

	update(next: RenderUpdate): void {
		if (this.destroyed) return;
		const before = this.settings;
		const { markdown, blocks, ...rest } = next;
		const settings: RenderSettings = { ...before };
		for (const key of Object.keys(rest) as (keyof RenderSettings)[])
			(settings as Record<string, unknown>)[key] = rest[key];
		this.settings = settings;
		let changed = false;
		if (markdown !== undefined || blocks !== undefined)
			changed = this.setContent(markdown, blocks);
		this.applyRoot();
		const rebuild =
			before.scroller !== settings.scroller ||
			before.locale !== settings.locale ||
			(before.highlight !== false) !== (settings.highlight !== false) ||
			(before.images !== false) !== (settings.images !== false) ||
			JSON.stringify(before.links) !== JSON.stringify(settings.links) ||
			JSON.stringify(before.codeBlock) !== JSON.stringify(settings.codeBlock);
		if (rebuild) {
			this.view?.destroy();
			this.view = null;
			this.mode = null;
			this.port = this.makePort();
		}
		if (
			rebuild ||
			changed ||
			(before.paragraphIndent ?? "first") !==
				(settings.paragraphIndent ?? "first") ||
			virtualKey(before.virtualize) !== virtualKey(settings.virtualize)
		)
			this.render();
	}

	scrollToHeading(idOrIndex: string | number): boolean {
		if (this.destroyed) return false;
		const outline = this.getOutline();
		const heading =
			typeof idOrIndex === "number"
				? outline[idOrIndex]
				: outline.find((item) => item.id === idOrIndex);
		if (!heading) return false;
		this.jump = heading.id;
		this.runJump();
		return true;
	}

	getOutline(): RenderOutlineItem[] {
		this.outline ??= outlineOf(this.blocks);
		return this.outline.map((item) => ({ ...item }));
	}

	destroy(): void {
		if (this.destroyed) return;
		this.destroyed = true;
		this.loadId++;
		this.cancelIdle();
		this.follower?.destroy();
		this.view?.destroy();
		this.view = null;
		this.closeImage?.();
		this.root.remove();
	}

	/* --------------------------- internals --------------------------- */

	/** Returns whether the content changed. */
	private setContent(
		markdown: string | undefined,
		blocks: readonly Block[] | undefined,
	): boolean {
		if (markdown !== undefined) {
			if (markdown === this.markdown && this.source === undefined) return false;
			this.markdown = markdown;
			this.source = undefined;
			this.blocks = blocksOfMarkdown(markdown);
		} else {
			const next = blocks ?? [];
			if (next === this.source && this.markdown === undefined) return false;
			this.source = next;
			this.markdown = undefined;
			this.blocks = next;
		}
		this.outline = null;
		this.indexes = null;
		return true;
	}

	/** As they are drawn: `paragraphIndent` is part of the HTML. */
	private drawn(): Block[] {
		return withParagraphIndent(
			this.blocks as Block[],
			this.settings.paragraphIndent,
		);
	}

	private applyRoot(): void {
		const root = this.root;
		const { theme = "auto", className } = this.settings;
		const kind = scrollerKind(this.settings.scroller);
		const name = rootClassName(className, this.blocks);
		if (root.className !== name) root.className = name;
		if (root.dataset.theme !== theme) root.dataset.theme = theme;
		if (root.dataset.scroller !== kind) root.dataset.scroller = kind;
		const { locale, page = false } = this.settings;
		if (locale) root.lang = locale;
		else root.removeAttribute("lang");
		root.toggleAttribute("data-page", page);
		applyTypography(root, this.settings.typography);
		applyEmojiFont(root, this.settings.emojiFont);
		applyBodyFont(root, this.settings.font);
		applyHeadingWeight(root, this.settings.headingWeight);
		const style = rootStyle(kind);
		if (style) {
			root.style.height = "100%";
			root.style.overflow = "auto";
		} else {
			root.style.removeProperty("height");
			root.style.removeProperty("overflow");
		}
	}

	private makePort(): ScrollPort {
		const scroller = this.settings.scroller;
		if (scroller === "window") {
			const view = this.root.ownerDocument.defaultView;
			if (view) return windowPort(view);
		}
		if (scroller instanceof HTMLElement) return elementPort(scroller);
		return elementPort(this.root);
	}

	private get locale(): string {
		return this.settings.locale ?? (langOf(this.root) || "en");
	}

	private get highlightOn(): boolean {
		return this.settings.highlight !== false;
	}

	private get imagesOn(): boolean {
		return this.settings.images !== false;
	}

	private async openImage(img: HTMLImageElement): Promise<void> {
		const module = await loadImages().catch((error: unknown) => {
			console.error("[folio] the view of images failed to load", error);
			return null;
		});
		const { images } = this.settings;
		// A second press while it was on its way.
		if (!module || this.destroyed || images === false) return;
		if (this.root.querySelector(":scope > dialog[open]")) return;
		this.closeImage = module.openImages({
			root: this.root,
			article: this.article,
			img,
			blocks: this.blocks,
			indexOf: (id) => this.indexOf(id),
			images: typeof images === "object" ? images : {},
			chinese: isChinese(this.root),
			scrollToBlock: (id) => this.view?.scrollToBlock(id),
		});
	}

	private enhance = (element: HTMLElement): void => {
		drawWaiting(element, () => this.enhance(element));
		const waiting = enhanceElement(element, {
			highlight: this.highlightOn,
			links: this.settings.links,
			codeBlock: this.settings.codeBlock,
		});
		if (this.imagesOn)
			markImages(element, isChinese(this.root) ? "查看大图" : "View large");
		if (waiting) this.loadHighlight();
	};

	private follower: Follower | null = null;
	/** What lies over the text goes to its words, in a document in one piece. */
	private follow(blocks: readonly Block[]): void {
		this.follower?.destroy();
		const element = this.article;
		this.follower = new Follower(element, () => [{ element, blocks }]);
		this.follower.update();
	}

	private loadHighlight(): void {
		if (loadedHighlighter()) return;
		loadHighlighter().then(
			() => {
				if (this.destroyed || !this.highlightOn) return;
				if (this.mode === "full") this.enhance(this.article);
				else this.view?.enhanceMounted();
			},
			() => {
				// Code stays plain; a later render tries again.
			},
		);
	}

	private render(): void {
		const blocks = this.drawn();
		const config = resolveVirtual(
			this.settings.virtualize,
			VIRTUAL_PREVIEW_DEFAULTS,
		);
		if (this.highlightOn && !loadedHighlighter() && hasCodeBlock(blocks))
			this.loadHighlight();
		if (!isVirtual(config, blocks.length)) {
			this.loadId++;
			this.view?.destroy();
			this.view = null;
			this.article.className = "fo-preview";
			if (this.adopting !== "full")
				this.article.innerHTML = serializeHtml(blocks, {
					locale: this.locale,
				});
			this.adopting = null;
			this.enhance(this.article);
			this.follow(blocks);
			this.mode = "full";
			this.settled();
			// "hover" means nothing here (no mode button): only "idle" preloads.
			if (preloadsNow(config, blocks.length)) this.preloadWhenIdle();
			return;
		}
		this.cancelIdle();
		if (this.view) {
			this.view.setOverscan(config.overscan);
			this.view.setBlocks(blocks);
			this.settled();
			return;
		}
		const id = ++this.loadId;
		loadSectioned().then(
			(module) => {
				if (this.destroyed || id !== this.loadId) return;
				const adopt = this.adopting === "virtual";
				this.adopting = null;
				if (!adopt) this.article.replaceChildren();
				this.article.className = "fo-preview fo-preview-virtual";
				this.follower?.destroy();
				this.view = new module.SectionedView({
					port: this.port,
					article: this.article,
					blocks: this.drawn(),
					overscan: config.overscan,
					enhance: this.enhance,
					indexOfBlock: (blockId) => this.indexOf(blockId),
					adopt,
					locale: this.locale,
				});
				this.mode = "virtual";
				this.settled();
			},
			(error: unknown) => {
				if (this.destroyed || id !== this.loadId) return;
				// Without the sectioned renderer, render the document whole.
				console.error("[folio] the sectioned renderer failed to load", error);
				this.adopting = null;
				this.article.className = "fo-preview";
				this.article.innerHTML = serializeHtml(this.drawn(), {
					locale: this.locale,
				});
				this.enhance(this.article);
				this.follow(this.drawn());
				this.mode = "full";
				this.settled();
			},
		);
	}

	private indexOf(id: string): number {
		if (!this.indexes) {
			const indexes = new Map<string, number>();
			for (let i = 0; i < this.blocks.length; i++)
				indexes.set(this.blocks[i].id, i);
			this.indexes = indexes;
		}
		return this.indexes.get(id) ?? -1;
	}

	private settled(): void {
		this.runJump();
		if (this.ready) return;
		this.ready = true;
		const onReady = this.settings.onReady;
		if (onReady) queueMicrotask(() => !this.destroyed && onReady(this));
	}

	private runJump(): void {
		const id = this.jump;
		if (id === null || !this.mode) return;
		this.jump = null;
		if (this.mode === "virtual") {
			this.view?.scrollToBlock(id);
			return;
		}
		const index = this.getOutline().findIndex((item) => item.id === id);
		const element = this.article.querySelectorAll<HTMLElement>(
			":scope > :is(h1, h2, h3, h4, h5, h6)",
		)[index];
		if (!element) return;
		const port = this.port;
		port.scrollTo(
			port.scrollTop() +
				element.getBoundingClientRect().top -
				port.viewTop() -
				port.room().top -
				JUMP_GAP,
		);
	}

	private preloadWhenIdle(): void {
		if (this.idle !== undefined) return;
		const view = this.root.ownerDocument.defaultView;
		const run = () => {
			this.idle = undefined;
			if (!this.destroyed) loadSectioned().catch(() => {});
		};
		this.idle = view?.requestIdleCallback
			? view.requestIdleCallback(run, { timeout: 2000 })
			: (setTimeout(run, 200) as unknown as number);
	}

	private cancelIdle(): void {
		if (this.idle === undefined) return;
		const view = this.root.ownerDocument.defaultView;
		if (view?.cancelIdleCallback) view.cancelIdleCallback(this.idle);
		else clearTimeout(this.idle);
		this.idle = undefined;
	}
}
