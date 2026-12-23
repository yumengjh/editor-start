import { type ComponentType, memo, useLayoutEffect, useRef } from "react";
import {
	type BlockTap,
	type BlockViewProps,
	registerBlockView,
	registerSlashItem,
	type SlashItem,
} from "./blocks/registry";
import { toFencedJson } from "./markdown";
import { escapeHtml } from "./model/inline";
import { type BlockSchema, registerSchema } from "./model/schema";
import type { Block, BlockProps } from "./model/types";
import type { FolioAPI, IconSource } from "./options";
import { IconSlot } from "./ui/CustomButton";
import { useRuntime } from "./ui/context";
import type { IconComponent } from "./ui/icons";

/** What a framework-free block renderer receives. */
export interface DomBlockContext<P extends BlockProps = BlockProps> {
	block: Block<P>;
	readOnly: boolean;
	editor: FolioAPI;
	/** Merge new props into the block (undoable). */
	update(props: Partial<P>): void;
	/** Select this block (e.g. on click) so it can be moved / deleted. */
	select(): void;
}

/** Returned by a DOM renderer to receive updates and clean up. */
export interface DomBlockInstance<P extends BlockProps = BlockProps> {
	update?(ctx: DomBlockContext<P>): void;
	destroy?(): void;
}

export interface BlockDefinition<P extends BlockProps = BlockProps> {
	/** Unique type name, e.g. "video" (letters, digits and "-"). */
	type: string;
	/** Default props of a new block. */
	defaults?: () => P;
	/**
	 * Markdown / HTML conversion and editing behaviour. Everything is
	 * optional: without `toMarkdown` the block round-trips losslessly as a
	 * ```block:<type> JSON fence.
	 */
	schema?: Partial<Omit<BlockSchema<P>, "type" | "defaults">>;
	/** Render with React… */
	component?: ComponentType<BlockViewProps<P>>;
	/** …or with plain DOM: fill `el`, optionally return update / destroy. */
	render?(
		el: HTMLElement,
		ctx: DomBlockContext<P>,
	): DomBlockInstance<P> | undefined;
	/**
	 * What a finger's tap does. `"select"` (default): the first tap selects the
	 * block, so that it can be moved and deleted on a phone; the next ones reach
	 * its content. `"content"`: every tap does. Leave room beside the controls
	 * then, or call `ctx.select()`; the block cannot be selected otherwise.
	 */
	tap?: BlockTap;
	/** Entry in the "/" menu; false to hide it. */
	slash?:
		| false
		| {
				/** Message key or literal text. */
				label: string;
				icon?: IconSource;
				keywords?: string[];
				group?: SlashItem["group"];
				hint?: string;
				props?: Partial<P>;
		  };
}

/**
 * Add a block type. The same definition works for the React component and
 * the framework-free `createEditor` API.
 *
 * ```ts
 * defineBlock({
 *   type: "video",
 *   defaults: () => ({ src: "" }),
 *   render(el, { block }) {
 *     el.innerHTML = `<video controls src="${block.props.src}"></video>`;
 *   },
 *   slash: { label: "Video", keywords: ["video", "视频"] },
 * });
 * ```
 */
export function defineBlock<P extends BlockProps = BlockProps>(
	def: BlockDefinition<P>,
) {
	const schema: BlockSchema<P> = {
		content: false,
		toMarkdown: (block) => toFencedJson(block),
		toHtml: (block) => `<div data-block="${escapeHtml(block.type)}"></div>`,
		plainText: () => "",
		...def.schema,
		type: def.type,
		defaults: def.defaults ?? (() => ({}) as P),
	};
	registerSchema(schema);

	const { tap } = def;
	if (def.component) registerBlockView(def.type, def.component, { tap });
	else if (def.render)
		registerBlockView(def.type, domBlockView(def.render), { tap });

	if (def.slash !== false) {
		const slash = def.slash ?? { label: def.type };
		const icon = slash.icon;
		registerSlashItem({
			id: def.type,
			label: slash.label,
			icon: (typeof icon === "function"
				? icon
				: iconComponent(icon)) as IconComponent,
			keywords: slash.keywords ?? [def.type],
			group: slash.group ?? "advanced",
			type: def.type,
			props: slash.props as BlockProps | undefined,
			hint: slash.hint,
		});
	}
}

function iconComponent(icon: IconSource | undefined) {
	const Icon = ({ size = 16 }: { size?: number }) =>
		icon === undefined ? (
			<svg
				width={size}
				height={size}
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				strokeWidth={1.7}
				aria-hidden="true"
			>
				<rect x="4" y="4" width="16" height="16" rx="3" />
			</svg>
		) : (
			<span style={{ display: "inline-flex", width: size, height: size }}>
				<IconSlot icon={icon} />
			</span>
		);
	return Icon;
}

/** Wrap a DOM render function as a block view. */
function domBlockView<P extends BlockProps>(
	render: NonNullable<BlockDefinition<P>["render"]>,
): ComponentType<BlockViewProps<P>> {
	function DomBlock({ block, readOnly }: BlockViewProps<P>) {
		const { store, api } = useRuntime();
		const el = useRef<HTMLDivElement>(null);
		const instance = useRef<DomBlockInstance<P> | null>(null);
		const ctx = (): DomBlockContext<P> => ({
			block,
			readOnly,
			editor: api,
			update: (props) =>
				store.updateProps(block.id, props as Record<string, unknown>),
			select: () => store.select([block.id]),
		});
		const latest = useRef(ctx);
		latest.current = ctx;

		useLayoutEffect(() => {
			const host = el.current;
			if (!host) return;
			instance.current = render(host, latest.current()) ?? null;
			return () => {
				instance.current?.destroy?.();
				instance.current = null;
				host.replaceChildren();
			};
		}, []);

		// biome-ignore lint/correctness/useExhaustiveDependencies: re-run on block / readOnly changes; the context is read from a ref
		useLayoutEffect(() => {
			instance.current?.update?.(latest.current());
		}, [block, readOnly]);

		return <div ref={el} className="fo-custom-block" data-select-on-click="" />;
	}
	return memo(DomBlock) as unknown as ComponentType<BlockViewProps<P>>;
}
