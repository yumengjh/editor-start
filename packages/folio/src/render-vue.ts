/**
 * `FolioView` for Vue 3: the read-only renderer as a Vue component. React is
 * not required.
 */
import {
	defineComponent,
	h,
	onBeforeUnmount,
	onMounted,
	type PropType,
	watch,
} from "vue";
import type { ParagraphIndent } from "./markdown";
import type { ImageOptions } from "./model/media";
import type { Block } from "./model/types";
import { blocksOfMarkdown, outlineOf } from "./render/content";
import { renderDocument } from "./render/document";
import type {
	LinkOptions,
	RenderCodeOptions,
	RenderHandle,
	RenderOptions,
	RenderOutlineItem,
	RenderTheme,
	RenderUpdate,
} from "./render/options";
import type { Typography } from "./typography";
import type { VirtualSwitch } from "./virtualConfig";

export type { ImageOptions } from "./model/media";
export type {
	RenderCodeOptions,
	RenderHandle as FolioViewHandle,
	RenderOutlineItem,
	RenderTheme,
} from "./render/options";

const NO_BLOCKS: readonly Block[] = [];

/**
 * Read-only rendering of a document. Props mirror the renderer's options;
 * `ready` is emitted once content is on screen. The component exposes
 * `update`, `scrollToHeading`, `getOutline` and `destroy` (template ref).
 */
export const FolioView = defineComponent({
	name: "FolioView",
	props: {
		markdown: String,
		blocks: Array as PropType<readonly Block[]>,
		theme: String as PropType<RenderTheme>,
		className: String,
		// Without a default Vue would turn a missing Boolean prop into false.
		highlight: { type: Boolean, default: undefined },
		virtualize: {
			type: [Boolean, String, Object] as PropType<VirtualSwitch>,
			default: undefined,
		},
		codeBlock: Object as PropType<RenderCodeOptions>,
		images: {
			type: [Boolean, Object] as PropType<boolean | ImageOptions>,
			default: undefined,
		},
		links: {
			type: [Object, Boolean] as PropType<LinkOptions>,
			default: undefined,
		},
		typography: {
			type: [Boolean, Object] as PropType<Typography>,
			default: undefined,
		},
		font: String,
		headingWeight: Number,
		emojiFont: String,
		locale: String,
		page: { type: Boolean, default: undefined },
		paragraphIndent: String as PropType<ParagraphIndent>,
		// `null`: any value (an element is not a plain Object to Vue).
		scroller: {
			type: null as unknown as PropType<HTMLElement | "self" | "window">,
			default: undefined,
		},
	},
	emits: {
		ready: (_view: RenderHandle) => true,
	},
	setup(props, { emit, expose }) {
		let host: HTMLElement | null = null;
		let view: RenderHandle | null = null;
		const options = (): RenderUpdate => ({
			theme: props.theme,
			className: props.className,
			highlight: props.highlight,
			virtualize: props.virtualize,
			links: props.links,
			images: props.images,
			codeBlock: props.codeBlock,
			typography: props.typography,
			font: props.font,
			headingWeight: props.headingWeight,
			emojiFont: props.emojiFont,
			locale: props.locale,
			page: props.page,
			paragraphIndent: props.paragraphIndent,
			scroller: props.scroller,
			...(props.markdown !== undefined
				? { markdown: props.markdown }
				: { blocks: props.blocks ?? NO_BLOCKS }),
		});
		onMounted(() => {
			if (!host) return;
			view = renderDocument(host, {
				...options(),
				onReady: (handle) => emit("ready", handle),
			} as RenderOptions);
		});
		watch(options, (next) => view?.update(next));
		onBeforeUnmount(() => {
			view?.destroy();
			view = null;
		});
		expose({
			update: (next: RenderUpdate) => view?.update(next),
			scrollToHeading: (target: string | number) =>
				view?.scrollToHeading(target) ?? false,
			getOutline: (): RenderOutlineItem[] =>
				view?.getOutline() ??
				outlineOf(
					props.markdown !== undefined
						? blocksOfMarkdown(props.markdown)
						: (props.blocks ?? NO_BLOCKS),
				),
			destroy: () => view?.destroy(),
		});
		return () =>
			h("div", {
				ref: (element: unknown) => {
					host = element as HTMLElement | null;
				},
				"data-folio-host": "",
				style:
					props.scroller === "window" || typeof props.scroller === "object"
						? undefined
						: { height: "100%" },
			});
	},
});
