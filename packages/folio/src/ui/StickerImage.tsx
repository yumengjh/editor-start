import { useEffect, useRef, useSyncExternalStore } from "react";

const QUERY = "(prefers-reduced-motion: reduce)";
const subscribe = (notify: () => void) => {
	const media = window.matchMedia(QUERY);
	media.addEventListener("change", notify);
	return () => media.removeEventListener("change", notify);
};

/**
 * A sticker's picture. People who ask for less motion get the first frame:
 * a canvas, as nothing else stops a GIF.
 */
export function StickerImage({
	src,
	name,
	onFail,
	lazy,
}: {
	src: string;
	name: string;
	onFail?(): void;
	lazy?: boolean;
}) {
	const still = useSyncExternalStore(
		subscribe,
		() => window.matchMedia(QUERY).matches,
		() => false,
	);
	const canvas = useRef<HTMLCanvasElement>(null);
	const failed = useRef(onFail);
	failed.current = onFail;
	useEffect(() => {
		const el = canvas.current;
		if (!still || !el) return;
		const image = new Image();
		image.onload = () => {
			el.width = image.naturalWidth;
			el.height = image.naturalHeight;
			el.getContext("2d")?.drawImage(image, 0, 0);
		};
		image.onerror = () => failed.current?.();
		image.src = src;
		return () => {
			image.onload = image.onerror = null;
		};
	}, [still, src]);
	if (!still)
		return (
			<img
				src={src}
				alt={name}
				draggable={false}
				decoding="async"
				loading={lazy ? "lazy" : undefined}
				onError={onFail}
			/>
		);
	return <canvas ref={canvas} role="img" aria-label={name} />;
}
