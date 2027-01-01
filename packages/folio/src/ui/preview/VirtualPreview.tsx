import { useLayoutEffect, useMemo, useRef } from "react";
import { useEditor, useRuntime, useScrollerClass } from "../context";
import { type Place, useKeptPlace } from "../place";
import { setViewHandle } from "../viewHandles";
import { elementPort } from "./scrollPort";
import { SectionedView } from "./sectionedView";
import { usePreviewEnhancer, usePreviewImages } from "./usePreviewEnhancer";

const DEFAULT_OVERSCAN = { before: 1, after: 2 };

/**
 * Preview of a long document: the exported HTML in sections, of which only
 * those near the viewport are mounted. A thin React shell around the
 * framework-free SectionedView, which owns the article's children.
 */
export function VirtualPreview({
	overscan = DEFAULT_OVERSCAN,
}: {
	/** Height rendered beyond the viewport, in viewport heights. */
	overscan?: { before: number; after: number };
}) {
	const { store, api } = useRuntime();
	const className = useScrollerClass();
	const { locale } = api;
	const own = useEditor((s) => s.blocks);
	const indent = useEditor((s) => s.settings.paragraphIndent);
	// biome-ignore lint/correctness/useExhaustiveDependencies: `forHtml` asks the settings about the indent
	const blocks = useMemo(() => store.forHtml(own), [store, own, indent]);
	const scroller = useRef<HTMLDivElement>(null);
	const article = useRef<HTMLElement>(null);
	const view = useRef<SectionedView | null>(null);
	const enhance = usePreviewEnhancer();
	usePreviewImages(article);
	// Only some of it is there to measure: the view knows which blocks those are.
	const read = (below = 0): Place => {
		if (!view.current) return left.current;
		if (!below && !((scroller.current?.scrollTop ?? 0) > 0)) return null;
		const at = view.current.blockAt(below);
		const index = at ? store.indexOf(at.id) : -1;
		return at && index >= 0 ? { index, part: at.part } : null;
	};
	/** Where it was when it closed: that is asked for once nothing is drawn. */
	const left = useRef<Place>(null);
	const latest = useRef({ blocks, overscan, enhance, read });
	latest.current = { blocks, overscan, enhance, read };

	useLayoutEffect(() => {
		const port = scroller.current;
		const element = article.current;
		if (!port || !element) return;
		const active = new SectionedView({
			port: elementPort(port),
			article: element,
			blocks: latest.current.blocks,
			overscan: latest.current.overscan,
			enhance: (root) => latest.current.enhance(root),
			indexOfBlock: (id) => store.indexOf(id),
			locale,
		});
		view.current = active;
		const unregister = setViewHandle(store, "preview", {
			scrollToBlock: (id) => active.scrollToBlock(id),
		});
		return () => {
			unregister();
			left.current = latest.current.read();
			active.destroy();
			view.current = null;
		};
	}, [store, locale]);

	useLayoutEffect(() => {
		view.current?.setBlocks(blocks);
	}, [blocks]);

	useKeptPlace(
		read,
		(place) => {
			const block = place && store.state.blocks[place.index];
			if (block) view.current?.scrollToBlock(block.id);
		},
		{ scroller: () => scroller.current },
	);

	const { before, after } = overscan;
	useLayoutEffect(() => {
		view.current?.setOverscan({ before, after });
	}, [before, after]);

	return (
		<div ref={scroller} className={className} data-scroller="">
			<div className="fo-page">
				<article ref={article} className="fo-preview fo-preview-virtual" />
			</div>
		</div>
	);
}
