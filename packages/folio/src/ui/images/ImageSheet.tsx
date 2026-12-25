import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Translate } from "../../i18n";
import { Icons } from "../icons";
import { CropFrame } from "./CropFrame";
import {
	type Area,
	areaOfRatio,
	flipArea,
	type Pose,
	posed,
	turnAreaLeft,
	turnLeft,
	UPRIGHT,
} from "./crop";
import {
	closePicture,
	drawPicture,
	openPicture,
	type Picture,
	PictureError,
	savePicture,
	wholeOf,
} from "./picture";

/** Around the picture, for the frame's handles. */
const MARGIN = 26;
/** Small ones are shown larger, but not as a field of squares. */
const LARGEST = 4;
/** Dots of the canvas on the screen; the picture itself is drawn for saving. */
const SHOWN = 1600;
const RATIOS = ["free", "1:1", "4:3", "3:4", "16:9", "9:16"] as const;
type Ratio = (typeof RATIOS)[number];

const ratioOf = (ratio: Ratio): number | undefined => {
	if (ratio === "free") return undefined;
	const [width, height] = ratio.split(":").map(Number);
	return width / height;
};
/** The same proportions, lying on the side. */
const turned = (ratio: Ratio): Ratio =>
	ratio === "free"
		? ratio
		: (ratio.split(":").reverse().join(":") as Exclude<Ratio, "free">);

/** Going back from outside: the same as its button. */
export interface LeaveHandle {
	leave: (() => Promise<void>) | null;
}

interface Edit {
	pose: Pose;
	crop: Area;
	ratio: Ratio;
}

/** Crop, turn and mirror one picture; `onDone` gets it as a file, or null. */
export function ImageSheet({
	src,
	name,
	t,
	confirm,
	handle,
	onDone,
}: {
	src: string;
	name: string;
	t: Translate;
	confirm(message: string): Promise<boolean>;
	handle: LeaveHandle;
	onDone(file: File | null): void;
}) {
	const [picture, setPicture] = useState<Picture | null>(null);
	const [edit, setEdit] = useState<Edit | null>(null);
	const [notice, setNotice] = useState("");
	const [busy, setBusy] = useState(false);
	const stage = useRef<HTMLDivElement>(null);
	const canvas = useRef<HTMLCanvasElement>(null);
	const [room, setRoom] = useState({ width: 0, height: 0 });

	useEffect(() => {
		let live = true;
		let opened: Picture | null = null;
		openPicture(src).then(
			(found) => {
				if (!live) return closePicture(found);
				opened = found;
				setPicture(found);
				setEdit({
					pose: UPRIGHT,
					crop: wholeOf(found, UPRIGHT),
					ratio: "free",
				});
			},
			(error: unknown) => {
				if (!live) return;
				const fixed = error instanceof PictureError && error.reason === "fixed";
				setNotice(t(fixed ? "image.editFixed" : "image.editUnreadable"));
			},
		);
		return () => {
			live = false;
			if (opened) closePicture(opened);
		};
	}, [src, t]);

	useLayoutEffect(() => {
		const el = stage.current;
		if (!el) return;
		const measure = () =>
			setRoom({ width: el.clientWidth, height: el.clientHeight });
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(el);
		return () => observer.disconnect();
	}, []);

	const size = picture && edit ? posed(picture, edit.pose) : null;
	const pose = edit?.pose;
	useLayoutEffect(() => {
		const el = canvas.current;
		if (!el || !picture || !pose) return;
		const whole = wholeOf(picture, pose);
		const scale = Math.min(1, SHOWN / Math.max(whole.width, whole.height));
		el.width = Math.max(1, Math.round(whole.width * scale));
		el.height = Math.max(1, Math.round(whole.height * scale));
		drawPicture(el, picture, pose, whole);
	}, [picture, pose]);

	const changed = Boolean(
		size &&
			edit &&
			(edit.pose.turns ||
				edit.pose.flip ||
				edit.crop.width !== size.width ||
				edit.crop.height !== size.height),
	);
	handle.leave = async () => {
		if (busy) return;
		if (changed && !(await confirm(t("image.discard")))) return;
		onDone(null);
	};
	const save = async () => {
		if (!picture || !edit || busy) return;
		if (!changed) return onDone(null);
		setBusy(true);
		setNotice("");
		try {
			onDone(await savePicture(picture, edit.pose, edit.crop, name));
		} catch (error) {
			console.error("Folio: a picture cannot be saved", error);
			setNotice(t("image.editFailed"));
			setBusy(false);
		}
	};

	const scale = size
		? Math.max(
				0.01,
				Math.min(
					(room.width - MARGIN * 2) / size.width,
					(room.height - MARGIN * 2) / size.height,
					LARGEST,
				),
			)
		: 1;
	const left = size ? (room.width - size.width * scale) / 2 : 0;
	const top = size ? (room.height - size.height * scale) / 2 : 0;

	const round = (
		label: string,
		Icon: typeof Icons.Flip,
		onClick: () => void,
	) => (
		<button
			type="button"
			className="fo-st-round"
			title={label}
			aria-label={label}
			disabled={!edit || busy}
			onClick={onClick}
		>
			<Icon size={21} />
		</button>
	);
	return (
		<div className="fo-st-screen">
			<header className="fo-st-top">
				<button
					type="button"
					className="fo-st-round glass"
					aria-label={t("sticker.back")}
					title={t("sticker.back")}
					onClick={() => void handle.leave?.()}
				>
					<Icons.Close size={22} />
				</button>
				<output className="fo-st-note">
					{edit ? `${edit.crop.width} × ${edit.crop.height}` : ""}
				</output>
				<button
					type="button"
					className="fo-st-done"
					disabled={!edit || busy}
					onClick={() => void save()}
				>
					{t("sticker.done")}
				</button>
			</header>
			<div ref={stage} className="fo-st-stage">
				{picture && edit && size ? (
					<>
						<div
							className="fo-st-paper"
							style={{
								width: size.width * scale,
								height: size.height * scale,
								transform: `translate(${left}px, ${top}px)`,
							}}
						>
							<canvas ref={canvas} />
						</div>
						<CropFrame
							picture={size}
							scale={scale}
							left={left}
							top={top}
							crop={edit.crop}
							ratio={ratioOf(edit.ratio)}
							sides
							grid
							onCrop={(crop) => setEdit({ ...edit, crop })}
						/>
					</>
				) : notice ? null : (
					<span className="fo-load-spinner" aria-hidden="true" />
				)}
			</div>
			<footer className="fo-st-bottom">
				<output className="fo-st-status">
					{busy ? t("image.saving") : notice}
				</output>
				<div className="fo-st-options">
					{edit && size ? (
						<>
							<div className="fo-st-row fo-st-turns">
								{round(t("image.turnLeft"), Icons.TurnLeft, () =>
									setEdit({
										pose: turnLeft(edit.pose),
										crop: turnAreaLeft(edit.crop, size),
										ratio: turned(edit.ratio),
									}),
								)}
								{round(t("image.flip"), Icons.Flip, () =>
									setEdit({
										...edit,
										pose: { ...edit.pose, flip: !edit.pose.flip },
										crop: flipArea(edit.crop, size),
									}),
								)}
								{picture
									? round(t("image.reset"), Icons.Reset, () =>
											setEdit({
												pose: UPRIGHT,
												crop: wholeOf(picture, UPRIGHT),
												ratio: "free",
											}),
										)
									: null}
							</div>
							{/* biome-ignore lint/a11y/useSemanticElements: a row of buttons, not a form group */}
							<div
								className="fo-st-choice fo-st-ratios"
								role="group"
								aria-label={t("image.ratio")}
							>
								{RATIOS.map((each) => (
									<button
										key={each}
										type="button"
										aria-pressed={each === edit.ratio}
										disabled={busy}
										onClick={() => {
											const ratio = ratioOf(each);
											setEdit({
												...edit,
												ratio: each,
												crop: ratio
													? areaOfRatio(edit.crop, ratio, size)
													: edit.crop,
											});
										}}
									>
										{each === "free" ? t("image.ratioFree") : each}
									</button>
								))}
							</div>
						</>
					) : null}
				</div>
			</footer>
		</div>
	);
}
