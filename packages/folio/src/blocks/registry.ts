import type { ComponentType, ReactNode } from "react";
import type { Block, BlockProps } from "../model/types";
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
	className?(block: Block<P>): string;
	/** Content rendered before the editable text (bullet, checkbox, icon…). */
	Prefix?: ComponentType<BlockViewProps<P>>;
	/** i18n key of the placeholder. */
	placeholder?(block: Block<P>): string;
	/** ARIA role for the editable. */
	role?(block: Block<P>): { role?: string; level?: number };
	multiline?: boolean;
}

/**
 * What a finger's tap does in a block without text. Fingers have no handle to
 * select a block by, so by default the first tap selects the block, and only
 * the next ones reach what is in it. With "content" every tap does; then the
 * block needs some room beside its controls to be selected by.
 */
export type BlockTap = "select" | "content";

const views = new Map<string, ComponentType<BlockViewProps>>();
/** Without an entry the block sees to taps itself. */
const taps = new Map<string, BlockTap>();
const decorations = new Map<string, TextBlockDecoration>();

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

export const getBlockView = (type: string) => views.get(type);
export const getBlockTap = (type: string) => taps.get(type);
export const getDecoration = (type: string) => decorations.get(type);

/* ------------------------------------------------------------------ */
/* Slash menu / "turn into" items                                      */
/* ------------------------------------------------------------------ */

export interface SlashItem {
	id: string;
	/** i18n key of the label. */
	label: string;
	icon: IconComponent;
	/** Extra search terms (both languages are fine). */
	keywords: string[];
	group: "basic" | "list" | "media" | "advanced";
	type: string;
	props?: BlockProps;
	/** Markdown hint shown on the right, e.g. "#". */
	hint?: string;
	/** Whether text content can be converted into this item in place. */
	turnInto?: boolean;
	render?: () => ReactNode;
	/** Opens this instead of making a block; `type` is unused. */
	action?: "emoji";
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
}) =>
	slashItems.filter(
		(item) =>
			(!options.slashItems || options.slashItems.includes(item.id)) &&
			(options.attachments || item.type !== "attachment") &&
			(options.emojis || item.action !== "emoji"),
	);
