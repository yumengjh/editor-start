import { readSticker, type StickerProps, stickerProps } from "../model/sticker";
import type { PluginButton } from "../plugin";
import { placeOver } from "./BlockToolbar";
import { CustomButton } from "./CustomButton";
import { useEditor, useRuntime } from "./context";
import { floatingPortal } from "./floating";
import { type IconComponent, Icons } from "./icons";
import { placeItems } from "./plugins/place";
import { useButtons } from "./plugins/useButtons";
import { useBlockToolbar } from "./useBlockToolbar";

const ALIGN = [
	["left", Icons.AlignLeft],
	["center", Icons.AlignCenter],
	["right", Icons.AlignRight],
] as const;

/** Floating toolbar over the sticker that is selected on its own. */
export function StickerToolbar() {
	const { store } = useRuntime();
	const id = useEditor((s) => {
		const { selection } = s;
		if (selection?.kind !== "blocks" || selection.anchor !== selection.focus)
			return null;
		const block = s.blocks[store.indexOf(selection.anchor)];
		return block?.type === "sticker" ? block.id : null;
	});
	const mode = useEditor((s) => s.mode);
	if (!id || mode === "source" || mode === "preview") return null;
	return <Toolbar key={id} id={id} />;
}

function Toolbar({ id }: { id: string }) {
	const { store, t, layer, root } = useRuntime();
	const [ref, pos] = useBlockToolbar(id, ".fo-sticker-box", true);
	const buttons = useButtons();
	const props = useEditor((s) => s.blocks[store.indexOf(id)]?.props);
	if (!props) return null;
	const sticker = readSticker(props);
	const free = sticker.place === "free";

	const set = (patch: Partial<StickerProps>) =>
		store.update(id, (b) => ({
			...b,
			props: stickerProps({ ...b.props, ...patch }),
		}));
	/** Off its line the sticker stays where it is, and the text closes up. */
	const release = () => {
		const host = root.current
			?.querySelector(`.fo-blk[data-block-id="${CSS.escape(id)}"] .fo-sticker`)
			?.getBoundingClientRect();
		const box = root.current
			?.querySelector(
				`.fo-blk[data-block-id="${CSS.escape(id)}"] .fo-sticker-box`,
			)
			?.getBoundingClientRect();
		if (!host?.width || !box) return set({ place: "free" });
		set({
			place: "free",
			x: ((box.left + box.right) / 2 - host.left) / host.width,
			y: ((box.top + box.bottom) / 2 - host.top) / host.width,
		});
	};
	const settle = () =>
		set({
			place: "line",
			align:
				sticker.x < 1 / 3 ? undefined : sticker.x > 2 / 3 ? "right" : "center",
		});

	const button = (
		label: string,
		Icon: IconComponent,
		onClick: () => void,
		on?: boolean,
	) => (
		<button
			type="button"
			className={`fo-icon-btn${on ? " on" : ""}`}
			title={label}
			aria-label={label}
			aria-pressed={on}
			onClick={onClick}
		>
			<Icon size={16} />
		</button>
	);
	return floatingPortal(
		ref,
		// biome-ignore lint/a11y/useSemanticElements: a toolbar, not a form group
		<div
			ref={ref}
			role="group"
			aria-label={t("sticker.toolbar")}
			className="fo-floating fo-inline-toolbar fo-sticker-toolbar"
			style={pos ?? { visibility: "hidden" }}
			// Keeps the focus, and with it the keys, on the selected block.
			onMouseDown={(e) => e.preventDefault()}
			onKeyDown={(e) => e.stopPropagation()}
		>
			{button(t("sticker.line"), Icons.StickerLine, settle, !free)}
			{button(t("sticker.free"), Icons.StickerFree, release, free)}
			<span className="fo-sep" />
			{free
				? button(
						t("sticker.behind"),
						Icons.StickerBehind,
						() => set({ behind: !sticker.behind }),
						sticker.behind,
					)
				: ALIGN.map(([align, Icon]) => (
						<span key={align}>
							{button(
								t(`toolbar.align_${align}`),
								Icon,
								() => set({ align: align === "left" ? undefined : align }),
								(sticker.align ?? "left") === align,
							)}
						</span>
					))}
			{button(
				t("sticker.flip"),
				Icons.Flip,
				() => set({ flip: !sticker.flip }),
				sticker.flip,
			)}
			<span className="fo-sep" />
			{placeItems<string, PluginButton>([], buttons, placeOver("sticker")).map(
				(item) =>
					typeof item === "object" ? (
						<CustomButton key={item.key} keepFocus item={item} />
					) : null,
			)}
			{button(t("sticker.remove"), Icons.Trash, () => {
				// Without a caret elsewhere: that would open a phone's keyboard.
				store.clearSelection();
				store.remove([id]);
			})}
		</div>,
		layer,
	);
}
