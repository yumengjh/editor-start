import { useLayoutEffect, useMemo, useRef } from "react";
import { useEditor, useRuntime, useScrollerClass } from "../context";
import { readPreview, useKeptPlace } from "../place";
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
	const latest = useRef({ blocks, overscan, enhance });
	latest.current = { blocks, overscan, enhance };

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
			active.destroy();
			view.current = null;
		};
	}, [store, locale]);

	useLayoutEffect(() => {
		view.current?.setBlocks(blocks);
	}, [blocks]);

	// Only some of it is there to measure: the block itself is what it can find.
	useKeptPlace(
		(below) => readPreview(store, scroller.current, article.current, below),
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
