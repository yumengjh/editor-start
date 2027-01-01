/**
 * `<FolioView>`: the read-only renderer as a React component (React is a
 * peer dependency; the editor is not loaded). Server rendering writes the
 * document (a long one: its first sections and a placeholder) and the
 * browser takes that markup over when it hydrates.
 */
import {
	type CSSProperties,
	forwardRef,
	useEffect,
	useImperativeHandle,
	useLayoutEffect,
	useRef,
} from "react";
import { withParagraphIndent } from "./markdown";
import type { Block } from "./model/types";
import { blocksOfMarkdown, outlineOf } from "./render/content";
import { renderDocument } from "./render/document";
import { loadedHighlighter } from "./render/dom";
import type {
	RenderHandle,
	RenderOptions,
	RenderSettings,
	RenderUpdate,
} from "./render/options";
import { renderShell } from "./render/shell";

export type { ImageOptions } from "./model/media";
export { loadHighlighter } from "./render/dom";
export type {
	RenderCodeOptions,
	RenderHandle as FolioViewHandle,
	RenderOutlineItem,
	RenderTheme,
} from "./render/options";

export type FolioViewProps = RenderSettings & {
	markdown?: string;
	blocks?: readonly Block[];
	/** Inline style of the host element (the root's parent). */
	style?: CSSProperties;
	id?: string;
};

const isServer = typeof document === "undefined";
const useIsomorphicLayoutEffect = isServer ? useEffect : useLayoutEffect;

const NO_BLOCKS: readonly Block[] = [];

function optionsOf(props: FolioViewProps): RenderUpdate {
	const { style: _style, id: _id, markdown, blocks, ...settings } = props;
	return markdown !== undefined
		? { ...settings, markdown, blocks: undefined }
		: { ...settings, blocks: blocks ?? NO_BLOCKS, markdown: undefined };
}

const scrollerKind = (scroller: FolioViewProps["scroller"]) =>
	scroller === "window"
		? "window"
		: scroller && scroller !== "self"
			? "element"
			: "self";

/** The server markup: what `renderDocument` takes over in the browser. */
function serverMarkup(props: FolioViewProps): string {
	const blocks = withParagraphIndent(
		props.markdown !== undefined
			? blocksOfMarkdown(props.markdown)
			: ((props.blocks ?? []) as Block[]),
		props.paragraphIndent,
	);
	return renderShell(blocks, {
		virtualize: props.virtualize,
		highlight: props.highlight === false ? null : loadedHighlighter(),
		links: props.links,
		codeBlock: props.codeBlock,
		theme: props.theme,
		className: props.className,
		scroller: scrollerKind(props.scroller),
		typography: props.typography,
		font: props.font,
		headingWeight: props.headingWeight,
		emojiFont: props.emojiFont,
		locale: props.locale,
		page: props.page,
	}).html;
}

/**
 * Read-only rendering of a document. The ref exposes `update`,
 * `scrollToHeading`, `getOutline` and `destroy`.
 */
export const FolioView = forwardRef<RenderHandle, FolioViewProps>(
	function FolioView(props, ref) {
		const host = useRef<HTMLDivElement>(null);
		const view = useRef<RenderHandle | null>(null);
		const latest = useRef(props);
		latest.current = props;

		useIsomorphicLayoutEffect(() => {
			const element = host.current;
			if (!element) return;
			const { onReady: _ignored, ...options } = optionsOf(latest.current);
			const active = renderDocument(element, {
				...options,
				onReady: (handle) => latest.current.onReady?.(handle),
			} as RenderOptions);
			view.current = active;
			return () => {
				active.destroy();
				if (view.current === active) view.current = null;
			};
		}, []);

		useIsomorphicLayoutEffect(() => {
			const { onReady: _ignored, ...options } = optionsOf(props);
			view.current?.update(options);
		});

		useImperativeHandle(
			ref,
			() => ({
				update: (options) => view.current?.update(options),
				scrollToHeading: (target) =>
					view.current?.scrollToHeading(target) ?? false,
				getOutline: () => {
					if (view.current) return view.current.getOutline();
					const { markdown, blocks } = latest.current;
					return outlineOf(
						markdown !== undefined
							? blocksOfMarkdown(markdown)
							: (blocks ?? []),
					);
				},
				destroy: () => view.current?.destroy(),
			}),
			[],
		);

		const style: CSSProperties | undefined =
			scrollerKind(props.scroller) === "self"
				? { height: "100%", ...props.style }
				: props.style;
		return (
			<div
				ref={host}
				id={props.id}
				style={style}
				data-folio-host=""
				// The renderer owns this element's children: React writes the
				// server markup and leaves what is there when it hydrates.
				suppressHydrationWarning
				// biome-ignore lint/security/noDangerouslySetInnerHtml: produced by our escaping serializer
				dangerouslySetInnerHTML={{
					__html: isServer ? serverMarkup(props) : "",
				}}
			/>
		);
	},
);
