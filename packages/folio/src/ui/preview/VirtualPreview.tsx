import {
	memo,
	type ReactNode,
	useCallback,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { type HtmlSection, HtmlSections } from "../../markdown/sections";
import { useEditor, useStore } from "../context";
import { setViewHandle } from "../viewHandles";
import type { IndexRange } from "../virtual/types";
import { buildSegments, offsetAt } from "../virtual/windowing";
import { enhancePreview } from "./enhance";
import { type PreviewLayout, SectionHeights } from "./heights";
import { PreviewWindow, type WindowModel } from "./previewWindow";

const EMPTY_RANGE: IndexRange = { from: 0, to: 0 };
const SAMPLE = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

function readLayout(article: HTMLElement): PreviewLayout {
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

const Section = memo(function Section({
	section,
	first,
	last,
	attach,
}: {
	section: HtmlSection;
	first: boolean;
	last: boolean;
	attach(key: string, element: HTMLElement | null): void;
}) {
	const html = section.html();
	const element = useRef<HTMLDivElement | null>(null);
	const key = section.key;
	const ref = useCallback(
		(node: HTMLDivElement | null) => {
			element.current = node;
			attach(key, node);
		},
		[attach, key],
	);
	// biome-ignore lint/correctness/useExhaustiveDependencies: re-highlight after the HTML is replaced
	useLayoutEffect(() => {
		if (element.current) enhancePreview(element.current);
	}, [html]);
	let className = "fo-preview-section";
	if (first) className += " fo-preview-first";
	if (last) className += " fo-preview-last";
	return (
		<div
			ref={ref}
			className={className}
			// biome-ignore lint/security/noDangerouslySetInnerHtml: produced by our escaping serializer
			dangerouslySetInnerHTML={{ __html: html }}
		/>
	);
});

/**
 * Preview of a long document: the exported HTML in sections
 * (markdown/sections.ts), of which only those near the viewport are mounted.
 */
export function VirtualPreview() {
	const store = useStore();
	const blocks = useEditor((s) => s.blocks);
	const [cache] = useState(() => new HtmlSections());
	const [heights, setHeights] = useState<SectionHeights | null>(null);
	const [range, setRange] = useState(EMPTY_RANGE);
	const [pin, setPin] = useState<string | null>(null);
	const [revision, setRevision] = useState(0);
	const scroller = useRef<HTMLDivElement>(null);
	const article = useRef<HTMLElement>(null);
	const [rows] = useState(() => new Map<string, HTMLElement>());
	const preview = useRef<PreviewWindow | null>(null);

	const layout = useMemo(() => cache.build(blocks), [cache, blocks]);
	const keyIndex = useMemo(
		() =>
			new Map(layout.sections.map((section, index) => [section.key, index])),
		[layout],
	);
	// biome-ignore lint/correctness/useExhaustiveDependencies: `revision` asks for fresh estimates
	const index = useMemo(
		() => heights?.build(layout.sections) ?? null,
		[heights, layout, revision],
	);
	const model = useRef<WindowModel | null>(null);

	const attach = useCallback(
		(key: string, element: HTMLElement | null) => {
			if (element) rows.set(key, element);
			else if (rows.get(key)) rows.delete(key);
			preview.current?.attach(key, element);
		},
		[rows],
	);

	useLayoutEffect(() => {
		if (!index) return;
		model.current = {
			blocks,
			sections: layout.sections,
			starts: layout.starts,
			heights: index,
			keyIndex,
			rendered: range,
		};
		// A render can yield before it commits, and a measurement taken in
		// between is not in the spacer heights it computed: set them from the
		// heights as they are now.
		for (const spacer of article.current?.querySelectorAll<HTMLElement>(
			":scope > .fo-preview-spacer",
		) ?? []) {
			const from = Number(spacer.dataset.from);
			const to = Number(spacer.dataset.to);
			const height = `${Math.max(0, offsetAt(index, to) - offsetAt(index, from))}px`;
			if (spacer.style.height !== height) spacer.style.height = height;
		}
	});

	// The layout is known once the article is in the DOM: estimates start from it.
	useLayoutEffect(() => {
		if (article.current)
			setHeights(new SectionHeights(readLayout(article.current)));
	}, []);

	useLayoutEffect(() => {
		const element = article.current;
		const port = scroller.current;
		const view = element?.ownerDocument.defaultView;
		if (!heights || !element || !port || !view) return;
		const active = new PreviewWindow(
			view,
			port,
			element,
			heights,
			{
				read: () => model.current as WindowModel,
				indexOfBlock: (id) => store.indexOf(id),
				setRange,
				setPin,
				refresh: () => setRevision((value) => value + 1),
				relayout: () => {
					if (heights.setLayout(readLayout(element)))
						setRevision((value) => value + 1);
				},
			},
			rows,
		);
		preview.current = active;
		const unregister = setViewHandle(store, "preview", {
			scrollToBlock: (id) => active.scrollToBlock(id),
		});
		return () => {
			unregister();
			active.disconnect();
			preview.current = null;
		};
	}, [heights, rows, store]);

	useLayoutEffect(() => {
		preview.current?.sync();
	});

	const children: ReactNode[] = [];
	if (index) {
		const count = layout.sections.length;
		const pinned = pin === null ? undefined : keyIndex.get(pin);
		for (const segment of buildSegments(
			index,
			range,
			pinned === undefined ? [] : [pinned],
		)) {
			if (segment.kind === "spacer") {
				children.push(
					<div
						key={`spacer:${segment.from}`}
						aria-hidden="true"
						className="fo-preview-spacer"
						data-from={segment.from}
						data-to={segment.to}
						style={{ height: segment.height }}
					/>,
				);
				continue;
			}
			for (let i = segment.from; i < segment.to; i++) {
				const section = layout.sections[i];
				children.push(
					<Section
						key={section.key}
						section={section}
						first={i === 0}
						last={i === count - 1}
						attach={attach}
					/>,
				);
			}
		}
	}

	return (
		<div
			ref={scroller}
			className="fo-scroller fo-editor-scroller"
			data-scroller=""
		>
			<div className="fo-page">
				<article ref={article} className="fo-preview fo-preview-virtual">
					{children}
				</article>
			</div>
		</div>
	);
}
