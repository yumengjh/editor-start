import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { serializeHtml } from "../markdown";
import { BlockList } from "./BlockList";
import { useEditor, useRuntime } from "./context";
import { LazyBoundary, lazyPart } from "./LazyPart";
import { retryableImport } from "./lazyImport";
import { enhancePreview } from "./preview/enhance";

/* ------------------------------------------------------------------ */
/* WYSIWYG                                                             */
/* ------------------------------------------------------------------ */

export function WysiwygView() {
	return (
		<div className="fo-scroller fo-editor-scroller" data-scroller="">
			<div className="fo-page">
				<BlockList />
			</div>
		</div>
	);
}

/* ------------------------------------------------------------------ */
/* Preview (read-only rendering of the exported HTML)                  */
/* ------------------------------------------------------------------ */

/** Above this many blocks, `virtualPreview: "auto"` renders only nearby sections. */
const AUTO_VIRTUAL_PREVIEW_AFTER = 300;

export function wantsVirtualPreview(
	option: boolean | "auto",
	blocks: number,
): boolean {
	return (
		option === true ||
		(option === "auto" && blocks > AUTO_VIRTUAL_PREVIEW_AFTER)
	);
}

const importVirtualPreview = retryableImport(
	() => import("./preview/VirtualPreview"),
);
const VirtualPreview = lazyPart(() =>
	importVirtualPreview().then((module) => module.VirtualPreview),
);

/** Start downloading the sectioned preview (about 6 KB gzip). */
export function preloadVirtualPreview() {
	VirtualPreview.preload();
}

export function PreviewView() {
	const { store, options } = useRuntime();
	const auto = options.virtualPreview === "auto";
	// Decided when preview mode opens. "auto" only ever switches on while the
	// view is shown: a long document loaded into an open preview.
	const long = useEditor(
		(s) => auto && s.blocks.length > AUTO_VIRTUAL_PREVIEW_AFTER,
	);
	const [virtual, setVirtual] = useState(
		() => options.virtualPreview === true || long,
	);
	if (long && !virtual) setVirtual(true);
	if (!virtual) return <FullPreview />;
	return (
		<LazyBoundary
			part="longDoc"
			kind="fill"
			onClose={() => store.setMode("wysiwyg")}
		>
			<VirtualPreview />
		</LazyBoundary>
	);
}

/** The whole document in one piece. */
function FullPreview() {
	const blocks = useEditor((s) => s.blocks);
	const html = useMemo(() => serializeHtml(blocks), [blocks]);
	const ref = useRef<HTMLElement>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: re-highlight after the HTML is replaced
	useLayoutEffect(() => {
		if (ref.current) enhancePreview(ref.current);
	}, [html]);
	return (
		<div className="fo-scroller fo-editor-scroller" data-scroller="">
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
