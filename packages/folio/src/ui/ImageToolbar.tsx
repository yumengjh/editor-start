import { Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import {
	type ImageProps,
	imageAlign,
	imageCaption,
	imageWidth,
	safeImageSrc,
	urlFromInput,
} from "../model/media";
import type { Block } from "../model/types";
import type { CustomImageItem, CustomItem, ImageToolbarItem } from "../options";
import { placeOver } from "./BlockToolbar";
import { CustomButton } from "./CustomButton";
import { useEditor, useRuntime } from "./context";
import { floatingPortal } from "./floating";
import { type IconComponent, Icons } from "./icons";
import { editImage, saveImage, viewImage } from "./images";
import { placeItems } from "./plugins/place";
import { useButtons } from "./plugins/useButtons";
import { pickFiles } from "./uploads";
import { useBlockToolbar } from "./useBlockToolbar";

const ALIGN = {
	alignLeft: { value: "left", Icon: Icons.AlignLeft, label: "align_left" },
	alignCenter: {
		value: undefined,
		Icon: Icons.AlignCenter,
		label: "align_center",
	},
	alignRight: { value: "right", Icon: Icons.AlignRight, label: "align_right" },
} as const;

const SIZES = [
	["small", 33],
	["medium", 66],
	["large", 100],
] as const;

/** Floating toolbar over the image that is selected on its own. */
export function ImageToolbar({ items }: { items: ImageToolbarItem[] }) {
	const { store } = useRuntime();
	const block = useEditor((s) => {
		const { selection } = s;
		if (selection?.kind !== "blocks" || selection.anchor !== selection.focus)
			return null;
		const selected = s.blocks[store.indexOf(selection.anchor)];
		return selected?.type === "image" && selected.props.src ? selected : null;
	});
	const mode = useEditor((s) => s.mode);
	const buttons = useButtons();
	if (!block || !items.length || mode === "source" || mode === "preview")
		return null;
	return (
		<Toolbar
			key={block.id}
			block={block as Block<ImageProps>}
			items={placeItems(
				items as (string | CustomItem)[],
				buttons,
				(button) => button.in.image ?? placeOver("image")(button),
			)}
		/>
	);
}

function Toolbar({
	block,
	items,
}: {
	block: Block<ImageProps>;
	/** The host's, and buttons of plugins among them. */
	items: (string | CustomItem)[];
}) {
	const runtime = useRuntime();
	const { store, t, layer, root, uploads } = runtime;
	const { id } = block;
	const { src, alt } = block.props;
	const align = imageAlign(block.props.align);
	const [ref, pos] = useBlockToolbar(id, ".fo-image-frame");
	const [panel, setPanel] = useState<"alt" | "replace" | "layout" | null>(null);

	const closePanel = () => {
		setPanel(null);
		root.current
			?.querySelector<HTMLElement>(".fo-block-list")
			?.focus({ preventScroll: true });
	};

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

	const alignButton = (item: keyof typeof ALIGN) => {
		const { value, Icon, label } = ALIGN[item];
		return button(
			t(`toolbar.${label}`),
			Icon,
			() => store.updateProps(id, { align: value }),
			align === value,
		);
	};
	const width = imageWidth(block.props.width);
	/** In place of the buttons: it stays while one tries what looks good. */
	const layout = () => (
		<>
			{button(t("image.layoutBack"), Icons.ChevronLeft, closePanel)}
			<span className="fo-sep" />
			{SIZES.map(([name, percent]) => (
				<button
					key={name}
					type="button"
					className={`fo-icon-btn fo-image-size${width === percent ? " on" : ""}`}
					title={t(`image.${name}`)}
					aria-label={t(`image.${name}`)}
					aria-pressed={width === percent}
					// Once more: the size it has by itself.
					onClick={() =>
						store.updateProps(id, {
							width: width === percent ? undefined : percent,
						})
					}
				>
					{t(`image.${name}Short`)}
				</button>
			))}
			<span className="fo-sep" />
			{alignButton("alignLeft")}
			{alignButton("alignCenter")}
			{alignButton("alignRight")}
		</>
	);

	const renderItem = (item: string | CustomItem): ReactNode => {
		if (typeof item === "object")
			return (
				<CustomButton
					keepFocus
					item={{
						...item,
						onClick: (editor, event) =>
							(item as Partial<CustomImageItem>).onClick?.(
								editor,
								event,
								block,
							),
					}}
				/>
			);
		switch (item) {
			case "|":
				return <span className="fo-sep" />;
			case "alignLeft":
			case "alignCenter":
			case "alignRight":
				return alignButton(item);
			case "layout":
				return button(t("image.layout"), Icons.Layout, () =>
					setPanel("layout"),
				);
			case "edit":
				return button(t("image.edit"), Icons.Crop, () => {
					void editImage(runtime, id).catch((error: unknown) =>
						console.error("Folio: the image editor did not open", error),
					);
				});
			case "alt":
				return button(t("image.alt"), Icons.Text, () => setPanel("alt"));
			case "replace":
				return button(t("image.replace"), Icons.Swap, () =>
					setPanel("replace"),
				);
			case "view":
				return button(t("image.view"), Icons.Expand, () =>
					viewImage(runtime, id, false),
				);
			case "download":
				return button(t("image.download"), Icons.Download, () => {
					void saveImage(runtime, safeImageSrc(src), alt).catch(
						(error: unknown) =>
							console.error("Folio: saving an image failed", error),
					);
				});
			default:
				return null;
		}
	};

	return floatingPortal(
		ref,
		// biome-ignore lint/a11y/useSemanticElements: a toolbar, not a form group
		<div
			ref={ref}
			role="group"
			aria-label={t("image.toolbar")}
			className="fo-floating fo-inline-toolbar fo-image-toolbar"
			style={pos ?? { visibility: "hidden" }}
			onMouseDown={(e) => {
				if (!(e.target as HTMLElement).closest("input")) e.preventDefault();
			}}
			// Portal events bubble to the editor, where keys act on the block.
			onKeyDown={(e) => {
				e.stopPropagation();
				if (e.key === "Escape" && panel) closePanel();
			}}
		>
			{panel === "layout" ? (
				layout()
			) : panel === "alt" ? (
				<TextPanel
					label={t("image.alt")}
					value={alt}
					onApply={(value) => {
						store.updateProps(id, {
							alt: value,
							caption: imageCaption(block.props),
						});
						closePanel();
					}}
				/>
			) : panel === "replace" ? (
				<TextPanel
					label={t("image.url")}
					// The bytes of an embedded image are no use as text.
					value={/^data:/i.test(src) ? "" : src}
					onApply={(value) => {
						const next = urlFromInput(value);
						if (next && next !== src) store.updateProps(id, { src: next });
						closePanel();
					}}
				>
					<button
						type="button"
						className="fo-text-btn sm"
						onClick={() =>
							pickFiles({ accept: "image/*" }, (files) => {
								uploads.fill(id, files);
								closePanel();
							})
						}
					>
						<Icons.Upload size={14} /> {t("image.upload")}
					</button>
				</TextPanel>
			) : (
				items.map((item, i) => (
					<Fragment key={typeof item === "object" ? item.key : `${item}${i}`}>
						{renderItem(item)}
					</Fragment>
				))
			)}
		</div>,
		layer,
	);
}

function TextPanel({
	label,
	value,
	onApply,
	children,
}: {
	label: string;
	value: string;
	onApply(value: string): void;
	children?: ReactNode;
}) {
	const { t } = useRuntime();
	const [text, setText] = useState(value);
	const input = useRef<HTMLInputElement>(null);
	useEffect(() => input.current?.select(), []);
	return (
		<form
			className="fo-link-form"
			onSubmit={(e) => {
				e.preventDefault();
				onApply(text);
			}}
		>
			<input
				ref={input}
				value={text}
				placeholder={label}
				aria-label={label}
				onChange={(e) => setText(e.target.value)}
			/>
			<button
				type="submit"
				className="fo-icon-btn sm"
				title={t("format.apply")}
				aria-label={t("format.apply")}
			>
				<Icons.Check size={15} />
			</button>
			{children}
		</form>
	);
}
