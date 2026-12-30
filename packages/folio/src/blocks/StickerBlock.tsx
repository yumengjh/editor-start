import {
	memo,
	type PointerEvent as ReactPointerEvent,
	useEffect,
	useRef,
	useState,
} from "react";
import { safeImageSrc } from "../model/media";
import {
	readSticker,
	STICKER_MIN,
	type StickerProps,
	stickerProps,
	stickerTransform,
	turned,
} from "../model/sticker";
import { useRuntime } from "../ui/context";
import { Icons } from "../ui/icons";
import { StickerImage } from "../ui/StickerImage";
import { dropSticker } from "../ui/stickers";
import {
	UploadStatus,
	useSelectedAlone,
	useSelectOnFocus,
	useUpload,
} from "./MediaBlocks";
import type { BlockViewProps } from "./registry";

/** What one pointer does: move the sticker, pull a corner, or turn it. */
type Mode = "move" | "size" | "turn";
interface Point {
	x: number;
	y: number;
}
/** Where the sticker is while it is handled; the document gets it at the end. */
interface Live {
	/** Pixels from where the document has it. */
	dx: number;
	dy: number;
	width: number;
	rotate: number;
	/** On the text's middle line, which is then shown. */
	middle: boolean;
}

/** A press that moves less than this is a click. */
const SLOP = 3;
const SNAP_PX = 6;
const SNAP_DEGREES = 5;
const CORNERS = ["nw", "ne", "sw", "se"] as const;

const snapTurn = (degrees: number) => {
	const right = Math.round(degrees / 90) * 90;
	return turned(Math.abs(degrees - right) < SNAP_DEGREES ? right : degrees);
};
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const angle = (a: Point, b: Point) =>
	(Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
const between = (a: Point, b: Point): Point => ({
	x: (a.x + b.x) / 2,
	y: (a.y + b.y) / 2,
});

function StickerImpl({ block, readOnly }: BlockViewProps<StickerProps>) {
	const { store, t } = useRuntime();
	const { id } = block;
	useSelectOnFocus(id);
	const upload = useUpload(id);
	const alone = useSelectedAlone(id);
	const host = useRef<HTMLDivElement>(null);
	const box = useRef<HTMLDivElement>(null);
	const [live, setLive] = useState<Live | null>(null);
	const stop = useRef<(() => void) | null>(null);
	useEffect(() => () => stop.current?.(), []);
	const [failedSrc, setFailedSrc] = useState<string | null>(null);

	const sticker = readSticker(block.props);
	const free = sticker.place === "free";
	const src = upload?.preview ?? (sticker.src && safeImageSrc(sticker.src));
	const editable = alone && !readOnly;

	const begin = (e: ReactPointerEvent, mode: Mode) => {
		const touch = e.pointerType === "touch";
		// An unselected sticker leaves the finger to the page.
		if (readOnly || e.button !== 0 || stop.current || (touch && !alone)) return;
		// On a line of its own there is nowhere to move it; two fingers resize it.
		if (mode === "move" && !free && !touch) return;
		const hostEl = host.current;
		const boxEl = box.current;
		if (!hostEl || !boxEl) return;
		const { corner } = (e.currentTarget as HTMLElement).dataset;
		const side = corner?.endsWith("w") ? -1 : 1;
		const text = hostEl.getBoundingClientRect();
		const rect = boxEl.getBoundingClientRect();
		/** The centre when the gesture began. */
		const centre = {
			x: (rect.left + rect.right) / 2,
			y: (rect.top + rect.bottom) / 2,
		};
		const pointers = new Map<number, Point>([
			[e.pointerId, { x: e.clientX, y: e.clientY }],
		]);
		let now: Live = {
			dx: 0,
			dy: 0,
			width: sticker.width,
			rotate: sticker.rotate,
			middle: false,
		};
		/** Fingers come and go: each change starts again from what there is. */
		let from = { at: [...pointers.values()], live: now };
		const rebase = () => {
			from = { at: [...pointers.values()], live: now };
		};
		let moved = false;

		const update = () => {
			const [a, b] = pointers.values();
			const [a0, b0] = from.at;
			const old = from.live;
			let { dx, dy, width, rotate } = old;
			if (b && b0) {
				const size = distance(a, b) / Math.max(1, distance(a0, b0));
				width = old.width * size;
				if (free) {
					const turn = angle(a, b) - angle(a0, b0);
					rotate = snapTurn(old.rotate + turn);
					const m0 = between(a0, b0);
					const m = between(a, b);
					dx += m.x - m0.x;
					dy += m.y - m0.y;
				}
			} else if (mode === "move") {
				if (!free) return;
				dx += a.x - a0.x;
				dy += a.y - a0.y;
			} else {
				const middle = { x: centre.x + old.dx, y: centre.y + old.dy };
				if (mode === "turn")
					rotate = snapTurn(old.rotate + angle(middle, a) - angle(middle, a0));
				else if (free)
					width =
						(old.width * distance(middle, a)) /
						Math.max(1, distance(middle, a0));
				else
					width +=
						((a.x - a0.x) * side * (sticker.align === "center" ? 2 : 1)) /
						text.width;
			}
			let middle = false;
			if (free) {
				const x = Math.min(text.right, Math.max(text.left, centre.x + dx));
				const line = text.left + text.width / 2;
				middle =
					(mode === "move" || Boolean(b)) && Math.abs(x - line) < SNAP_PX;
				dx = (middle ? line : x) - centre.x;
			}
			now = {
				dx,
				dy,
				width: Math.min(1, Math.max(STICKER_MIN, width)),
				rotate,
				middle,
			};
			setLive(now);
		};

		const onDown = (ev: PointerEvent) => {
			if (ev.pointerType !== "touch" || pointers.size !== 1) return;
			pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
			// Its second finger may be beside a small sticker.
			ev.stopPropagation();
			moved = true;
			rebase();
		};
		const onMove = (ev: PointerEvent) => {
			const last = pointers.get(ev.pointerId);
			if (!last) return;
			const point = { x: ev.clientX, y: ev.clientY };
			if (!moved && distance(point, from.at[0]) < SLOP) return;
			moved = true;
			pointers.set(ev.pointerId, point);
			update();
		};
		const end = () => {
			stop.current?.();
			setLive(null);
			if (!moved) return;
			const { width, rotate, dx, dy } = now;
			if (free && (dx || dy))
				dropSticker(
					store,
					hostEl,
					id,
					{ x: centre.x + dx, y: centre.y + dy },
					{ width, rotate },
				);
			else if (width !== sticker.width || rotate !== sticker.rotate)
				store.update(id, (b) => ({
					...b,
					props: stickerProps({ ...b.props, width, rotate }),
				}));
		};
		const onUp = (ev: PointerEvent) => {
			if (!pointers.delete(ev.pointerId)) return;
			if (!pointers.size) return end();
			rebase();
		};
		const onCancel = (ev: PointerEvent) => {
			if (!pointers.has(ev.pointerId)) return;
			// The page scrolls, or a call comes in: as if it had not begun.
			stop.current?.();
			setLive(null);
		};
		// Two fingers are for the sticker, not for scrolling or zooming the page.
		const onTouch = (ev: TouchEvent) => {
			if (ev.touches.length > 1 && ev.cancelable) ev.preventDefault();
		};
		const touches = { passive: false, capture: true };
		window.addEventListener("pointerdown", onDown, true);
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
		window.addEventListener("pointercancel", onCancel);
		if (touch) {
			window.addEventListener("touchstart", onTouch, touches);
			window.addEventListener("touchmove", onTouch, touches);
		}
		stop.current = () => {
			stop.current = null;
			window.removeEventListener("pointerdown", onDown, true);
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
			window.removeEventListener("pointercancel", onCancel);
			window.removeEventListener("touchstart", onTouch, touches);
			window.removeEventListener("touchmove", onTouch, touches);
		};
	};

	const { dx = 0, dy = 0 } = live ?? {};
	const shown = live ? { ...sticker, ...live } : sticker;
	// The mirror is for the picture: its handles keep their corners.
	const transform = [
		dx || dy ? `translate(${dx}px, ${dy}px)` : "",
		stickerTransform({ ...shown, flip: false }),
	]
		.filter(Boolean)
		.join(" ");
	const failed = Boolean(src) && failedSrc === src;
	return (
		<div
			ref={host}
			className="fo-sticker"
			data-place={sticker.place}
			data-align={sticker.align}
			data-behind={sticker.behind ? "" : undefined}
			data-selected={editable ? "" : undefined}
			data-fixed={readOnly ? "" : undefined}
		>
			{live?.middle ? <span className="fo-sticker-middle" /> : null}
			<div
				ref={box}
				className="fo-sticker-box"
				data-float-box=""
				data-select-on-click=""
				onPointerDown={(e) => begin(e, "move")}
				style={{
					width: `${shown.width * 100}%`,
					...(free && {
						left: `${sticker.x * 100}%`,
						marginTop: `${sticker.y * 100}%`,
					}),
					transform: transform || undefined,
					// For what stands on it and is to be read upright.
					...(shown.rotate && { "--fo-upright": `${-shown.rotate}deg` }),
				}}
			>
				<div
					className="fo-sticker-picture"
					data-empty={failed || !src ? "" : undefined}
					title={failed || !src ? t("sticker.failed") : undefined}
					style={{
						aspectRatio: sticker.ratio,
						transform: sticker.flip ? "scaleX(-1)" : undefined,
					}}
				>
					{failed || !src ? (
						<Icons.Sticker size={22} />
					) : (
						<StickerImage
							src={src}
							name={sticker.name}
							onFail={() => setFailedSrc(src)}
						/>
					)}
				</div>
				{upload && upload.status !== "done" ? (
					<UploadStatus id={id} upload={upload} />
				) : null}
				{editable ? (
					<>
						{CORNERS.map((corner) => (
							<span
								key={corner}
								className="fo-sticker-corner"
								data-corner={corner}
								onPointerDown={(e) => {
									e.stopPropagation();
									begin(e, "size");
								}}
							/>
						))}
						{free ? (
							<span
								className="fo-sticker-turn"
								onPointerDown={(e) => {
									e.stopPropagation();
									begin(e, "turn");
								}}
							/>
						) : null}
					</>
				) : null}
			</div>
		</div>
	);
}
export const StickerBlock = memo(StickerImpl);
