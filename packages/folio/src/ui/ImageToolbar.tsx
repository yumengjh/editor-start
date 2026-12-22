import {
	Fragment,
	type ReactNode,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import {
	type ImageProps,
	imageAlign,
	imageCaption,
	safeImageSrc,
	urlFromInput,
} from "../model/media";
import type { Block } from "../model/types";
import type { ImageToolbarItem } from "../options";
import { CustomButton } from "./CustomButton";
import { useEditor, useRuntime } from "./context";
import { type IconComponent, Icons } from "./icons";
import { openLightbox } from "./lightbox";
import { pickFiles } from "./uploads";
import { SCROLLER_SELECTOR, scrollport } from "./virtual/blockGeometry";

const ALIGN = {
	alignLeft: { value: "left", Icon: Icons.AlignLeft, label: "align_left" },
	alignCenter: {
		value: undefined,
		Icon: Icons.AlignCenter,
		label: "align_center",
	},
	alignRight: { value: "right", Icon: Icons.AlignRight, label: "align_right" },
} as const;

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
	if (!block || !items.length || mode === "source" || mode === "preview")
		return null;
	return (
		<Toolbar key={block.id} block={block as Block<ImageProps>} items={items} />
	);
}

function Toolbar({
	block,
	items,
}: {
	block: Block<ImageProps>;
	items: ImageToolbarItem[];
}) {
	const runtime = useRuntime();
	const { store, t, layer, root, uploads } = runtime;
	const { id } = block;
	const { src, alt } = block.props;
	const align = imageAlign(block.props.align);
	const ref = useRef<HTMLDivElement>(null);
	const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
	const [panel, setPanel] = useState<"alt" | "replace" | null>(null);

	/** Above the image, kept inside the visible part of the editor. */
	const place = useCallback(() => {
		const bar = ref.current;
		const frame = root.current?.querySelector<HTMLElement>(
			`.fo-blk[data-block-id="${CSS.escape(id)}"] .fo-image-frame`,
		);
		if (!bar || !frame) return setPos(null);
		const scroller = frame.closest<HTMLElement>(SCROLLER_SELECTOR);
		const port = scroller
			? scrollport(scroller)
			: { top: 0, bottom: window.innerHeight };
		const min = Math.max(0, port.top) + 8;
		const max = Math.min(window.innerHeight, port.bottom) - 8;
		const rect = frame.getBoundingClientRect();
		const height = bar.offsetHeight;
		const top = Math.max(rect.top - height - 8, min);
		if (top + height > Math.min(rect.bottom, max)) return setPos(null);
		const left = rect.left + rect.width / 2 - bar.offsetWidth / 2;
		const next = {
			top,
			left: Math.max(
				8,
				Math.min(left, window.innerWidth - bar.offsetWidth - 8),
			),
		};
		setPos((old) =>
			old?.left === next.left && old.top === next.top ? old : next,
		);
	}, [id, root]);

	// Also after every render: the block or the panel may have changed size.
	useLayoutEffect(place);
	useEffect(() => {
		const observer = new ResizeObserver(place);
		const element = root.current?.querySelector(
			`.fo-blk[data-block-id="${CSS.escape(id)}"]`,
		);
		if (element) observer.observe(element);
		document.addEventListener("scroll", place, true);
		window.addEventListener("resize", place);
		return () => {
			observer.disconnect();
			document.removeEventListener("scroll", place, true);
			window.removeEventListener("resize", place);
		};
	}, [id, root, place]);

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

	const renderItem = (item: ImageToolbarItem): ReactNode => {
		if (typeof item === "object")
			return (
				<CustomButton
					keepFocus
					item={{
						...item,
						onClick: (editor, event) => item.onClick(editor, event, block),
					}}
				/>
			);
		switch (item) {
			case "|":
				return <span className="fo-sep" />;
			case "alignLeft":
			case "alignCenter":
			case "alignRight": {
				const { value, Icon, label } = ALIGN[item];
				return button(
					t(`toolbar.${label}`),
					Icon,
					() => store.updateProps(id, { align: value }),
					align === value,
				);
			}
			case "alt":
				return button(t("image.alt"), Icons.Text, () => setPanel("alt"));
			case "replace":
				return button(t("image.replace"), Icons.Swap, () =>
					setPanel("replace"),
				);
			case "view":
				return button(t("image.view"), Icons.Expand, () =>
					openLightbox(runtime, { src: safeImageSrc(src), alt }),
				);
			case "download":
				return button(t("image.download"), Icons.Download, () =>
					downloadImage(safeImageSrc(src), alt),
				);
			default:
				return null;
		}
	};

	return createPortal(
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
			{panel === "alt" ? (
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

/** Save an image; another site's image opens in a new tab instead when the browser insists. */
function downloadImage(src: string, name: string) {
	const a = document.createElement("a");
	a.href = src;
	a.download = name || "image";
	a.target = "_blank";
	a.rel = "noreferrer noopener";
	a.click();
}
