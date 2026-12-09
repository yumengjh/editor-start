import { useLayoutEffect, useMemo, useRef } from "react";
import { serializeHtml } from "../markdown";
import { BlockList } from "./BlockList";
import { useEditor } from "./context";
import { highlightCode } from "./highlight";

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

export function PreviewView() {
	const blocks = useEditor((s) => s.blocks);
	const html = useMemo(() => serializeHtml(blocks), [blocks]);
	const ref = useRef<HTMLElement>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: re-highlight after the HTML is replaced
	useLayoutEffect(() => {
		for (const code of ref.current?.querySelectorAll<HTMLElement>(
			"pre > code",
		) ?? []) {
			const lang = code.className.match(/language-([\w+#-]+)/)?.[1] ?? "";
			code.innerHTML = highlightCode(code.textContent ?? "", lang);
		}
		for (const a of ref.current?.querySelectorAll<HTMLAnchorElement>(
			"a[href]",
		) ?? []) {
			a.target = "_blank";
			a.rel = "noreferrer noopener";
		}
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
