import type { ComponentType, ReactNode } from "react";
import type { Block, BlockProps } from "../model/types";
import type { FolioAPI } from "../options";
import type { BlockToolbar, SlotName } from "../plugin";
import type { IconComponent } from "../ui/icons";

export interface BlockViewProps<P extends BlockProps = BlockProps> {
	block: Block<P>;
	index: number;
	/** Position among sibling list items (list blocks only). */
	ordinal: number;
	readOnly: boolean;
}

export interface TextBlockDecoration<P extends BlockProps = BlockProps> {
	/** Extra class names for the text block wrapper. */
	className?(block: Block<P>, startSize?: string): string;
	/**
	 * Content rendered before the editable text (bullet, checkbox, icon…).
	 * `startSize`: there is no text yet, and it is going to be of this size.
	 */
	Prefix?: ComponentType<BlockViewProps<P> & { startSize?: string }>;
	/** i18n key of the placeholder. */
	placeholder?(block: Block<P>): string;
	/** ARIA role for the editable. */
	role?(block: Block<P>): { role?: string; level?: number };
	multiline?: boolean;
}

export type Slots = Partial<Record<SlotName, ComponentType<BlockViewProps>>>;

/** How a type looks besides what it draws itself; there may be several. */
export interface BlockLook {
	className?(block: Block): string;
	placeholder?(block: Block): string;
	toolbar?: BlockToolbar;
	slots: Slots;
}

/**
 * What a finger's tap does in a block without text. Fingers have no handle to
 * select a block by, so by default the first tap selects the block, and only
 * the next ones reach what is in it. With "content" every tap does; then the
 * block needs some room beside its controls to be selected by. "parts" is
 * between the two: what has `data-live`, or is in it, answers at once, and a
 * first tap anywhere else selects.
 */
export type BlockTap = "select" | "content" | "parts";

/** One that tells itself what is about to change in it. */
export type ComparedProps<P extends BlockProps = BlockProps> =
	BlockViewProps<P> & {
		/** As it was; without it the block is new. */
		was?: Block<P>;
		/** Only this one of the two, the other being beside it. */
		side?: "before" | "after";
		/** Goes on writing in what is proposed. Not there where that cannot be. */
		onUpdate?: (props: Partial<P>) => void;
	};

const compared = new Map<string, ComponentType<ComparedProps>>();
const views = new Map<string, ComponentType<BlockViewProps>>();
/** Without an entry the block sees to taps itself. */
const taps = new Map<string, BlockTap>();
const decorations = new Map<string, TextBlockDecoration>();
const looks = new Map<string, readonly BlockLook[]>();

/** Custom (non-text) block: fully rendered by `View`. */
export function registerBlockView<P extends BlockProps>(
	type: string,
	View: ComponentType<BlockViewProps<P>>,
	{ tap = "select" }: { tap?: BlockTap } = {},
) {
	views.set(type, View as unknown as ComponentType<BlockViewProps>);
	taps.set(type, tap);
}

/** The editor's own blocks, which handle taps, focus and selection themselves. */
export function registerBuiltInView<P extends BlockProps>(
	type: string,
	View: ComponentType<BlockViewProps<P>>,
) {
	views.set(type, View as unknown as ComponentType<BlockViewProps>);
	taps.delete(type);
}

/** Text block: rendered by the shared rich-text editor plus a decoration. */
export function registerTextBlock<P extends BlockProps>(
	type: string,
	decoration: TextBlockDecoration<P>,
) {
	decorations.set(type, decoration as unknown as TextBlockDecoration);
}

/** Add a look for a type, on the whole page; returns how to take it back. */
export function registerLook(type: string, look: BlockLook) {
	looks.set(type, [...(looks.get(type) ?? []), look]);
	return () => {
		looks.set(
			type,
			(looks.get(type) ?? []).filter((each) => each !== look),
		);
	};
}

/** How a type is drawn in a review, instead of as it was and as it would be. */
export const registerCompared = <P extends BlockProps>(
	type: string,
	View: ComponentType<ComparedProps<P>>,
) => void compared.set(type, View as unknown as ComponentType<ComparedProps>);

export const getCompared = (type: string) => compared.get(type);
export const getLooks = (type: string) => looks.get(type) ?? [];
export const getBlockView = (type: string) => views.get(type);
export const getBlockTap = (type: string) => taps.get(type);
export const getDecoration = (type: string) => decorations.get(type);

/* ------------------------------------------------------------------ */
/* Slash menu / "turn into" items                                      */
/* ------------------------------------------------------------------ */

/** One of several that an item can become, e.g. a tip or a warning. */
export interface Kind {
	id: string;
	/** i18n key of the label. */
	label: string;
	icon: IconComponent;
	props: BlockProps;
	/** Of the icon. */
	color?: string;
}

export interface SlashItem {
	id: string;
	/** i18n key of the label. */
	label: string;
	icon: IconComponent;
	/** Extra search terms (both languages are fine). */
	keywords: string[];
	/**
	 * `structure`: what orders a long document, such as a table of contents. The
	 * "+" panel of the phone sorts its items into tabs once there is one of these.
	 */
	group: "basic" | "list" | "structure" | "media" | "advanced";
	type: string;
	props?: BlockProps;
	/** Markdown hint shown on the right, e.g. "#". */
	hint?: string;
	/** Whether text content can be converted into this item in place. */
	turnInto?: boolean;
	render?: () => ReactNode;
	/** Opens this instead of making a block; `type` is unused. */
	action?: "emoji";
	/** Picking it to insert asks which of these. */
	kinds?: Kind[];
	/** Of the icon. */
	color?: string;
	/** Does this instead; `type` is unused. */
	run?: (editor: FolioAPI) => void;
}

const slashItems: SlashItem[] = [];

export function registerSlashItem(item: SlashItem) {
	const existing = slashItems.findIndex((i) => i.id === item.id);
	if (existing >= 0) slashItems.splice(existing, 1, item);
	else slashItems.push(item);
}

export const getSlashItems = () => slashItems;

/** The items one editor offers, given its options. */
export const offeredSlashItems = (options: {
	slashItems: string[] | null;
	attachments: boolean;
	emojis: boolean;
	pluginItems?: readonly SlashItem[];
}) =>
	[...slashItems, ...(options.pluginItems ?? [])].filter(
		(item) =>
			(!options.slashItems || options.slashItems.includes(item.id)) &&
			(options.attachments || item.type !== "attachment") &&
			(options.emojis || item.action !== "emoji"),
	);
