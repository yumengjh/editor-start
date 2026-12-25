import type { PointerEvent as ReactPointerEvent } from "react";
import { type Area, type Bounds, dragArea, type Handle } from "./crop";

const CORNERS: Handle[] = ["nw", "ne", "sw", "se"];
const SIDES: Handle[] = ["n", "e", "s", "w"];

/**
 * The frame around what is kept of a picture that is shown at `left`, `top` of
 * its parent: drag it, or its corners. Only the picture gets darker around it,
 * not the screen.
 */
export function CropFrame({
	picture,
	scale,
	left,
	top,
	crop,
	ratio,
	shape,
	sides = false,
	grid = false,
	onCrop,
}: {
	/** In its own dots, as `crop` is. */
	picture: Bounds;
	/** From those to the screen. */
	scale: number;
	left: number;
	top: number;
	crop: Area;
	/** Width by height, to keep. */
	ratio?: number;
	/** For styles: a circle is drawn as one. */
	shape?: string;
	/** Its sides can be dragged too, unless the proportions are to stay. */
	sides?: boolean;
	/** Lines at the thirds. */
	grid?: boolean;
	onCrop(crop: Area): void;
}) {
	const drag = (e: ReactPointerEvent<HTMLElement>, handle: Handle | null) => {
		if (e.button !== 0) return;
		e.stopPropagation();
		const el = e.currentTarget;
		el.setPointerCapture(e.pointerId);
		const start = { x: e.clientX, y: e.clientY };
		const move = (ev: PointerEvent) => {
			if (ev.pointerId !== e.pointerId) return;
			const dx = (ev.clientX - start.x) / scale;
			const dy = (ev.clientY - start.y) / scale;
			onCrop(dragArea(crop, handle, dx, dy, picture, ratio));
		};
		const end = (ev: PointerEvent) => {
			if (ev.pointerId !== e.pointerId) return;
			el.removeEventListener("pointermove", move);
			el.removeEventListener("pointerup", end);
			el.removeEventListener("pointercancel", end);
		};
		el.addEventListener("pointermove", move);
		el.addEventListener("pointerup", end);
		el.addEventListener("pointercancel", end);
	};
	return (
		<>
			<div
				className="fo-st-dim"
				style={{
					width: picture.width * scale,
					height: picture.height * scale,
					transform: `translate(${left}px, ${top}px)`,
				}}
			>
				<span
					data-shape={shape}
					style={{
						width: crop.width * scale,
						height: crop.height * scale,
						transform: `translate(${crop.x * scale}px, ${crop.y * scale}px)`,
					}}
				/>
			</div>
			<div
				className="fo-st-frame"
				data-shape={shape}
				data-grid={grid ? "" : undefined}
				style={{
					width: crop.width * scale,
					height: crop.height * scale,
					transform: `translate(${left + crop.x * scale}px, ${top + crop.y * scale}px)`,
				}}
				onPointerDown={(e) => drag(e, null)}
			>
				{/* Before the corners, which are on top where the two meet. */}
				{(sides && !ratio ? [...SIDES, ...CORNERS] : CORNERS).map((handle) => (
					<span
						key={handle}
						data-corner={handle}
						onPointerDown={(e) => drag(e, handle)}
					/>
				))}
			</div>
		</>
	);
}
