import { memo, useLayoutEffect, useRef, useState } from "react";
import { safeHref } from "../model/inline";
import { useRuntime, useStore } from "../ui/context";
import { Icons } from "../ui/icons";
import type { BlockViewProps } from "./registry";

/** Non-text blocks take focus by becoming block-selected. */
function useSelectOnFocus(id: string) {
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
/* Image                                                               */
/* ------------------------------------------------------------------ */

type ImageProps = { src: string; alt: string; width?: number };

function ImageImpl({ block, readOnly }: BlockViewProps<ImageProps>) {
	const { store, t, options } = useRuntime();
	const id = block.id;
	const { src, alt, width } = block.props;
	const [url, setUrl] = useState("");
	const [failed, setFailed] = useState(false);
	const [dragOver, setDragOver] = useState(false);
	const fileInput = useRef<HTMLInputElement>(null);
	const figure = useRef<HTMLElement>(null);
	useSelectOnFocus(id);

	const loadFile = async (file?: File | null) => {
		if (!file || !file.type.startsWith("image/")) return;
		const data = await options.uploadImage(file);
		setFailed(false);
		store.updateProps(id, {
			src: data,
			alt: alt || file.name.replace(/\.\w+$/, ""),
		});
	};

	const startResize = (e: React.PointerEvent, side: 1 | -1) => {
		e.preventDefault();
		e.stopPropagation();
		const fig = figure.current;
		const host = fig?.parentElement;
		if (!fig || !host) return;
		const startX = e.clientX;
		const startW = fig.getBoundingClientRect().width;
		const max = host.getBoundingClientRect().width;
		let next = width ?? 100;
		const move = (ev: PointerEvent) => {
			const w = Math.min(
				max,
				Math.max(80, startW + (ev.clientX - startX) * side * 2),
			);
			next = Math.round((w / max) * 100);
			fig.style.width = `${next}%`;
		};
		const up = () => {
			window.removeEventListener("pointermove", move);
			window.removeEventListener("pointerup", up);
			store.updateProps(id, { width: next >= 99 ? undefined : next });
		};
		window.addEventListener("pointermove", move);
		window.addEventListener("pointerup", up);
	};

	if (!src) {
		return (
			// biome-ignore lint/a11y/noStaticElementInteractions: drop target; the controls inside are buttons and inputs
			<div
				className={`fo-image-empty${dragOver ? " drag" : ""}`}
				onDragOver={(e) => {
					e.preventDefault();
					setDragOver(true);
				}}
				onDragLeave={() => setDragOver(false)}
				onDrop={(e) => {
					e.preventDefault();
					e.stopPropagation();
					setDragOver(false);
					void loadFile(e.dataTransfer.files[0]);
				}}
			>
				<Icons.Image size={20} />
				{readOnly ? (
					<span>{t("image.empty")}</span>
				) : (
					<>
						<input
							className="fo-image-url"
							placeholder={t("image.url")}
							value={url}
							onChange={(e) => setUrl(e.target.value)}
							onKeyDown={(e) => {
								if (e.key === "Enter" && url.trim()) {
									e.preventDefault();
									store.updateProps(id, { src: url.trim() });
								}
							}}
						/>
						<button
							type="button"
							className="fo-text-btn"
							onClick={() =>
								url.trim() && store.updateProps(id, { src: url.trim() })
							}
						>
							{t("image.embed")}
						</button>
						<span className="fo-muted">{t("image.or")}</span>
						<button
							type="button"
							className="fo-text-btn"
							onClick={() => fileInput.current?.click()}
						>
							<Icons.Upload size={14} /> {t("image.upload")}
						</button>
						<input
							ref={fileInput}
							type="file"
							accept="image/*"
							hidden
							onChange={(e) => void loadFile(e.target.files?.[0])}
						/>
					</>
				)}
			</div>
		);
	}

	return (
		<div className="fo-image-block">
			<figure ref={figure} style={width ? { width: `${width}%` } : undefined}>
				<div className="fo-image-frame" data-select-on-click="">
					{failed ? (
						<div className="fo-image-failed">
							<Icons.Image size={18} /> {t("image.failed")}
						</div>
					) : (
						<img
							src={safeHref(src)}
							alt={alt}
							draggable={false}
							onError={() => setFailed(true)}
						/>
					)}
					{!readOnly && (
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
				<figcaption>
					<input
						className="fo-caption"
						value={alt}
						placeholder={readOnly ? "" : t("image.caption")}
						readOnly={readOnly}
						onChange={(e) =>
							store.updateProps(
								id,
								{ alt: e.target.value },
								{ coalesce: `alt:${id}` },
							)
						}
						onFocus={() => store.clearSelection()}
					/>
				</figcaption>
			</figure>
		</div>
	);
}
export const ImageBlock = memo(ImageImpl);
