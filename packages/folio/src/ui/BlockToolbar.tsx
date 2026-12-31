import { useMemo } from "react";
import type { CustomItem } from "../options";
import type { PluginButton } from "../plugin";
import { CustomButton } from "./CustomButton";
import { useEditor, useRuntime } from "./context";
import { keepCaret } from "./domView";
import { floatingPortal } from "./floating";
import { placeItems } from "./plugins/place";
import { useButtons } from "./plugins/useButtons";
import { useBlockToolbar } from "./useBlockToolbar";

/** Where a button goes in the toolbar over blocks of this type. */
export const placeOver = (type: string) => (button: PluginButton) =>
	button.in.block?.types.includes(type) && button.in.block;

/**
 * Floating toolbar over a block that is selected on its own, with what plugins
 * have for its type. Pictures and stickers have their own, which take in the
 * same buttons.
 */
export function BlockToolbar() {
	const { store, extras } = useRuntime();
	const selected = useEditor((s) => {
		const { selection, mode } = s;
		if (selection?.kind !== "blocks" || selection.anchor !== selection.focus)
			return null;
		if (mode === "source" || mode === "preview") return null;
		return s.blocks[store.indexOf(selection.anchor)] ?? null;
	});
	const buttons = useButtons();
	const type = selected?.type ?? "";
	const own = useMemo(
		() => extras.looks(type).flatMap(({ toolbar }) => toolbar ?? []),
		[extras, type],
	);
	if (!selected || type === "image" || type === "sticker") return null;
	const items = placeItems<string, PluginButton>(
		own.flatMap(({ items }) => items),
		buttons,
		placeOver(type),
	);
	// Names of buttons that are not there now, and lines beside nothing.
	const known = items.filter(
		(item) => typeof item === "object" || item === "|",
	);
	const shown = known.filter(
		(item, i) =>
			item !== "|" || (i > 0 && i < known.length - 1 && known[i + 1] !== "|"),
	);
	if (!shown.some((item) => item !== "|")) return null;
	const frame = own.find((each) => each.frame)?.frame ?? ".fo-blk-body";
	return (
		<Toolbar key={selected.id} id={selected.id} frame={frame} items={shown} />
	);
}

function Toolbar({
	id,
	frame,
	items,
}: {
	id: string;
	frame: string;
	items: (string | CustomItem)[];
}) {
	const { t, layer } = useRuntime();
	const [ref, pos] = useBlockToolbar(id, frame, true);
	return floatingPortal(
		ref,
		// biome-ignore lint/a11y/useSemanticElements: a toolbar, not a form group
		<div
			ref={ref}
			role="group"
			aria-label={t("toolbar.block")}
			className="fo-floating fo-inline-toolbar fo-block-toolbar"
			style={pos ?? { visibility: "hidden" }}
			onMouseDown={keepCaret}
			// Portal events bubble to the editor, where keys act on the block.
			onKeyDown={(e) => {
				if (e.key !== "Escape") e.stopPropagation();
			}}
		>
			{items.map((item, i) =>
				typeof item === "object" ? (
					<CustomButton key={item.key} keepFocus item={item} />
				) : (
					// biome-ignore lint/suspicious/noArrayIndexKey: lines are all the same
					<span key={i} className="fo-sep" />
				),
			)}
		</div>,
		layer,
	);
}
