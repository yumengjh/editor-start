import {
	memo,
	type ReactNode,
	useLayoutEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import {
	type AttachmentProps,
	formatBytes,
	type ImageProps,
	imageAlign,
	imageCaption,
	imageWidth,
	safeFileHref,
	safeImageSrc,
	urlFromInput,
} from "../model/media";
import { useRuntime, useStore } from "../ui/context";
import { Icons } from "../ui/icons";
import { openLightbox } from "../ui/lightbox";
import {
	linkedProps,
	pickFiles,
	type Upload,
	type UploadKind,
} from "../ui/uploads";
import type { BlockViewProps } from "./registry";

/** Non-text blocks take focus by becoming block-selected. */
export function useSelectOnFocus(id: string) {
	const store = useStore();
	useLayoutEffect(() => store.registerFocus(id, () => false), [store, id]);
}

/* ------------------------------------------------------------------ */
/* Divider                                                             */
/* ------------------------------------------------------------------ */

function DividerImpl({ block }: BlockViewProps) {
	useSelectOnFocus(block.id);
	return (
		<div className="fo-divider-block" data-select-on-click="">
			<hr />
		</div>
	);
}
export const DividerBlock = memo(DividerImpl);

/* ------------------------------------------------------------------ */
/* Files: where a block's address comes from, and upload progress      */
/* ------------------------------------------------------------------ */

export function useUpload(id: string): Upload | undefined {
	const { uploads } = useRuntime();
	const read = () => uploads.get(id);
	return useSyncExternalStore(
		(notify) => uploads.subscribe(id, notify),
		read,
		read,
	);
}

/** An image or attachment block with no file yet: paste an address, pick or drop files. */
function EmptyMedia({
	id,
	kind,
	icon,
	readOnly,
}: {
	id: string;
	kind: UploadKind;
	icon: ReactNode;
	readOnly: boolean;
}) {
	const { store, t, uploads } = useRuntime();
	const [url, setUrl] = useState("");
	const [dragOver, setDragOver] = useState(false);
	const embed = () => {
		const src = urlFromInput(url);
		if (src) store.updateProps(id, linkedProps(kind, src));
	};
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: drop target; the controls inside are buttons and inputs
		<div
			className={`fo-image-empty${dragOver ? " drag" : ""}`}
			data-select-on-click=""
			onDragOver={(e) => {
				if (readOnly) return;
				e.preventDefault();
				setDragOver(true);
			}}
			onDragLeave={() => setDragOver(false)}
			onDrop={(e) => {
				if (readOnly) return;
				// Marks the drop as handled for the list and the editor frame.
				e.preventDefault();
				setDragOver(false);
				uploads.fill(id, e.dataTransfer.files);
			}}
		>
			{icon}
			{readOnly ? (
				<span>{t(`${kind}.empty`)}</span>
			) : (
				<>
					<input
						className="fo-image-url"
						placeholder={t(`${kind}.url`)}
						aria-label={t(`${kind}.url`)}
						value={url}
						onChange={(e) => setUrl(e.target.value)}
						onKeyDown={(e) => {
							if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
							e.preventDefault();
							embed();
						}}
					/>
					<button type="button" className="fo-text-btn" onClick={embed}>
						{t("image.embed")}
					</button>
					<span className="fo-muted">{t("image.or")}</span>
					<button
						type="button"
						className="fo-text-btn"
						onClick={() =>
							pickFiles(
								{ accept: kind === "image" ? "image/*" : "", multiple: true },
								(files) => uploads.fill(id, files),
							)
						}
					>
						<Icons.Upload size={14} /> {t("image.upload")}
					</button>
				</>
			)}
		</div>
	);
}

/** "Uploading…", or what went wrong with a retry. */
export function UploadStatus({ id, upload }: { id: string; upload: Upload }) {
	const { t, uploads } = useRuntime();
	if (upload.status === "done") return null;
	if (upload.status === "uploading")
		return (
			<output className="fo-upload-status">
				<span className="fo-load-spinner" aria-hidden="true" />
				{t("upload.busy")}
			</output>
		);
	return (
		<div className="fo-upload-status failed" role="alert">
			<span>{upload.notice ?? t("upload.failed")}</span>
			<button
				type="button"
				className="fo-text-btn sm"
				onClick={() => uploads.retry(id)}
			>
				{t("lazy.retry")}
			</button>
			<button
				type="button"
				className="fo-text-btn sm"
				onClick={() => uploads.discard(id)}
			>
				{t(upload.inserted ? "upload.remove" : "upload.cancel")}
			</button>
		</div>
	);
}

/* ------------------------------------------------------------------ */
/* Image                                                               */
/* ------------------------------------------------------------------ */

function ImageImpl({ block, readOnly }: BlockViewProps<ImageProps>) {
	const runtime = useRuntime();
	const { store, t } = runtime;
	const id = block.id;
	const { alt } = block.props;
	const width = imageWidth(block.props.width);
	const align = imageAlign(block.props.align);
	const caption = imageCaption(block.props);
	const upload = useUpload(id);
	const src = upload?.preview ?? safeImageSrc(block.props.src);
	const [failedSrc, setFailedSrc] = useState<string | null>(null);
	const failed = failedSrc === src;
	const figure = useRef<HTMLElement>(null);
	useSelectOnFocus(id);

	const startResize = (e: React.PointerEvent, side: 1 | -1) => {
		e.preventDefault();
		e.stopPropagation();
		const fig = figure.current;
		const host = fig?.parentElement;
		const img = fig?.querySelector("img");
		if (!fig || !host || !img) return;
		const startX = e.clientX;
		const startW = img.getBoundingClientRect().width;
		const max = host.getBoundingClientRect().width;
		// A centered image grows on both sides at once.
		const speed = align ? 1 : 2;
		let next: number | null = null;
		const move = (ev: PointerEvent) => {
			const w = Math.min(
				max,
				Math.max(80, startW + (ev.clientX - startX) * side * speed),
			);
			next = Math.max(1, Math.round((w / max) * 100));
			fig.dataset.sized = "";
			fig.style.width = `${next}%`;
		};
		const up = () => {
			window.removeEventListener("pointermove", move);
			window.removeEventListener("pointerup", up);
			window.removeEventListener("pointercancel", up);
			if (next === null) return;
			// Full width is what a large image has anyway.
			const natural = next >= 99 && img.naturalWidth >= max;
			if (natural && width === undefined) {
				fig.style.width = "";
				delete fig.dataset.sized;
			}
			store.updateProps(id, {
				width: natural ? undefined : next >= 99 ? 100 : next,
			});
		};
		window.addEventListener("pointermove", move);
		window.addEventListener("pointerup", up);
		window.addEventListener("pointercancel", up);
	};

	if (!block.props.src && !upload)
		return (
			<EmptyMedia
				id={id}
				kind="image"
				icon={<Icons.Image size={20} />}
				readOnly={readOnly}
			/>
		);

	const view = () => openLightbox(runtime, { src, alt });
	const image = (
		<img
			src={src}
			alt={alt}
			draggable={false}
			onError={() => setFailedSrc(src)}
			onDoubleClick={readOnly ? undefined : view}
		/>
	);
	return (
		<div className="fo-image-block" data-align={align}>
			<figure
				ref={figure}
				data-sized={width === undefined ? undefined : ""}
				style={width === undefined ? undefined : { width: `${width}%` }}
			>
				<div className="fo-image-frame" data-select-on-click="">
					{failed ? (
						<div className="fo-image-failed">
							<Icons.Image size={18} /> {t("image.failed")}
						</div>
					) : readOnly ? (
						<button
							type="button"
							className="fo-image-zoom"
							title={t("image.view")}
							onClick={view}
						>
							{image}
						</button>
					) : (
						image
					)}
					{upload ? <UploadStatus id={id} upload={upload} /> : null}
					{!readOnly && !failed && (
						<>
							<span
								className="fo-resize-handle left"
								onPointerDown={(e) => startResize(e, -1)}
							/>
							<span
								className="fo-resize-handle right"
								onPointerDown={(e) => startResize(e, 1)}
							/>
						</>
					)}
				</div>
				{readOnly && !caption ? null : (
					<figcaption>
						<input
							className="fo-caption"
							value={caption}
							placeholder={readOnly ? "" : t("image.caption")}
							aria-label={t("image.caption")}
							readOnly={readOnly}
							onChange={(e) =>
								store.updateProps(
									id,
									// One text serves as both until the alt text is set apart.
									block.props.caption === undefined
										? { alt: e.target.value }
										: { caption: e.target.value },
									{ coalesce: `alt:${id}` },
								)
							}
							onFocus={() => store.clearSelection()}
						/>
					</figcaption>
				)}
			</figure>
		</div>
	);
}
export const ImageBlock = memo(ImageImpl);

/* ------------------------------------------------------------------ */
/* Attachment                                                          */
/* ------------------------------------------------------------------ */

function AttachmentImpl({ block, readOnly }: BlockViewProps<AttachmentProps>) {
	const { store, t } = useRuntime();
	const id = block.id;
	const { src, name } = block.props;
	const size = formatBytes(block.props.size);
	const upload = useUpload(id);
	useSelectOnFocus(id);

	if (!src && !upload)
		return (
			<EmptyMedia
				id={id}
				kind="attachment"
				icon={<Icons.Paperclip size={20} />}
				readOnly={readOnly}
			/>
		);
	const extension = /\.(\w{1,5})$/.exec(name)?.[1] ?? "";
	return (
		<div className="fo-attachment" data-select-on-click="">
			<span className="fo-attachment-icon" aria-hidden="true">
				{extension || <Icons.Paperclip size={18} />}
			</span>
			<span className="fo-attachment-text">
				<input
					className="fo-attachment-name"
					value={name}
					title={name}
					placeholder={t("attachment.name")}
					aria-label={t("attachment.name")}
					readOnly={readOnly}
					onChange={(e) =>
						store.updateProps(
							id,
							{ name: e.target.value },
							{ coalesce: `name:${id}` },
						)
					}
					onFocus={() => store.clearSelection()}
				/>
				{size ? <span className="fo-attachment-size">{size}</span> : null}
			</span>
			{upload ? <UploadStatus id={id} upload={upload} /> : null}
			{src ? (
				<a
					className="fo-icon-btn"
					data-interactive=""
					href={safeFileHref(src)}
					download={name || true}
					target="_blank"
					rel="noreferrer noopener"
					title={t("attachment.download")}
					aria-label={t("attachment.download")}
				>
					<Icons.Download size={16} />
				</a>
			) : null}
		</div>
	);
}
export const AttachmentBlock = memo(AttachmentImpl);
