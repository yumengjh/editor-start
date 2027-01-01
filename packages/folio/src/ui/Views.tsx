import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { serializeHtml } from "../markdown";
import { isVirtual, type ResolvedVirtual } from "../virtualConfig";
import { BlockList } from "./BlockList";
import { useEditor, useRuntime, useScrollerClass } from "./context";
import { CoverSurface } from "./cover";
import { LazyBoundary, lazyPart } from "./LazyPart";
import { retryableImport } from "./lazyImport";
import {
	readBlocks,
	readPreview,
	showBlocks,
	showPreview,
	useKeptPlace,
} from "./place";
import {
	useFollower,
	usePreviewEnhancer,
	usePreviewImages,
} from "./preview/usePreviewEnhancer";

/* ------------------------------------------------------------------ */
/* WYSIWYG                                                             */
/* ------------------------------------------------------------------ */

export function WysiwygView() {
	const className = useScrollerClass();
	const { store } = useRuntime();
	const scroller = useRef<HTMLDivElement>(null);
	useKeptPlace(
		() => readBlocks(store, scroller.current),
		(place) => showBlocks(store, scroller.current, place),
		{ scroller: () => scroller.current },
	);
	return (
		<div ref={scroller} className={className} data-scroller="">
			<div className="fo-page fo-page-write">
				<BlockList />
			</div>
			<CoverSurface />
		</div>
	);
}

/* ------------------------------------------------------------------ */
/* Preview (read-only rendering of the exported HTML)                  */
/* ------------------------------------------------------------------ */

const importVirtualPreview = retryableImport(
	() => import("./preview/VirtualPreview"),
);
const VirtualPreview = lazyPart<Pick<ResolvedVirtual, "overscan">>(() =>
	importVirtualPreview().then((module) => module.VirtualPreview),
);

/** Start downloading the sectioned preview (about 6 KB gzip). */
export function preloadVirtualPreview() {
	VirtualPreview.preload();
}

export function PreviewView() {
	const { store, options } = useRuntime();
	const config = options.virtualPreview;
	// Decided when preview mode opens. "auto" only ever switches on while the
	// view is shown: a long document loaded into an open preview.
	const long = useEditor(
		(s) => config.mode === "auto" && isVirtual(config, s.blocks.length),
	);
	const [virtual, setVirtual] = useState(() => config.mode === "on" || long);
	if (long && !virtual) setVirtual(true);
	// Rendered code is finished once; other settings begin anew.
	const { wrap, lineNumbers } = options.codeBlock;
	const key = `${wrap} ${lineNumbers}`;
	if (!virtual) return <FullPreview key={key} />;
	return (
		<LazyBoundary
			part="longDoc"
			kind="fill"
			onClose={() => store.setMode("wysiwyg")}
		>
			<VirtualPreview key={key} overscan={config.overscan} />
		</LazyBoundary>
	);
}

/** The whole document in one piece. */
function FullPreview() {
	const className = useScrollerClass();
	const blocks = useEditor((s) => s.blocks);
	const { store, api } = useRuntime();
	const indent = useEditor((s) => s.settings.paragraphIndent);
	// biome-ignore lint/correctness/useExhaustiveDependencies: see below
	const html = useMemo(
		// It asks the settings about the indent.
		() => serializeHtml(store.forHtml(blocks), { locale: api.locale }),
		[store, blocks, indent, api.locale],
	);
	const ref = useRef<HTMLElement>(null);
	const enhance = usePreviewEnhancer();
	usePreviewImages(ref);
	// biome-ignore lint/correctness/useExhaustiveDependencies: re-highlight after the HTML is replaced
	useLayoutEffect(() => {
		if (ref.current) enhance(ref.current);
	}, [html]);
	const shown = useRef(blocks);
	shown.current = blocks;
	useFollower(ref, shown, html);
	const scroller = useRef<HTMLDivElement>(null);
	useKeptPlace(
		(below) => readPreview(store, scroller.current, ref.current, below),
		(place) => showPreview(store, scroller.current, ref.current, place),
		{ scroller: () => scroller.current },
	);
	return (
		<div ref={scroller} className={className} data-scroller="">
			<div className="fo-page">
				<article
					ref={ref}
					className="fo-preview"
					// biome-ignore lint/security/noDangerouslySetInnerHtml: produced by our escaping serializer
					dangerouslySetInnerHTML={{ __html: html }}
				/>
			</div>
		</div>
	);
}
