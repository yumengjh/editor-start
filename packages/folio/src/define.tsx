import {
	registerBlockView,
	registerCompared,
	registerLook,
	registerSlashItem,
	registerTextBlock,
} from "./blocks/registry";
import { extendSchema, registerSchema } from "./model/schema";
import type { BlockProps } from "./model/types";
import {
	type BlockDefinition,
	type BlockExtension,
	type FolioPlugin,
	installPlugin,
	schemaOf,
} from "./plugin";
import { domView, lookOf } from "./ui/domView";
import { iconOf } from "./ui/iconOf";

/** Everything about a type but how it is written. */
function registerView<P extends BlockProps>(def: BlockDefinition<P>) {
	const { type, tap } = def;
	if (def.component) registerBlockView(type, def.component, { tap });
	else if (def.render)
		registerBlockView(
			type,
			domView(def.render, {
				className: "fo-custom-block",
				"data-select-on-click": "",
			}),
			{ tap },
		);
	if (def.compare)
		registerCompared(
			type,
			domView(def.compare, { className: "fo-custom-block" }),
		);
	if (def.schema?.content) registerTextBlock(type, {});
	if (
		def.slots ||
		def.components ||
		def.className ||
		def.placeholder ||
		def.toolbar
	)
		registerLook(type, lookOf(def));

	if (def.slash === false) return;
	const slash = def.slash ?? { label: type };
	registerSlashItem({
		id: type,
		label: slash.label,
		icon: iconOf(slash.icon),
		keywords: slash.keywords ?? [type],
		group: slash.group ?? "advanced",
		type,
		props: slash.props as BlockProps | undefined,
		hint: slash.hint,
		turnInto: slash.turnInto,
	});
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
	registerSchema(schemaOf(def));
	registerView(def);
}

/**
 * Change a block type that exists, built-in or not, in every editor of the
 * page: what it keeps in Markdown, and what is drawn around it. Returns a
 * function that takes the change back.
 *
 * ```ts
 * extendBlock("todo", {
 *   slots: { end: (el, { block }) => { el.textContent = block.props.owner ?? ""; } },
 * });
 * ```
 */
export function extendBlock<P extends BlockProps = BlockProps>(
	type: string,
	extension: BlockExtension<P>,
): () => void {
	const offSchema = extendSchema(type, extension);
	const offLook = registerLook(type, lookOf(extension));
	return () => {
		offSchema();
		offLook();
	};
}

const seen = new WeakSet<FolioPlugin>();

/** Before a document is read: the plugin's types, for the whole page. */
export function installWithViews(plugin: FolioPlugin) {
	installPlugin(plugin);
	if (seen.has(plugin)) return;
	seen.add(plugin);
	for (const def of plugin.blocks ?? []) registerView(def);
}
