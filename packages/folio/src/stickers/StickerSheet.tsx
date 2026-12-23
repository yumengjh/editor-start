import {
	type ReactNode,
	type PointerEvent as ReactPointerEvent,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import type { Translate } from "../i18n";
import { formatBytes } from "../model/media";
import type { StickerCutout } from "../options";
import { Icons } from "../ui/icons";
import type { Area } from "./gif";
import {
	applySubject,
	cutoutOf,
	type Draft,
	openPicture,
	originalOf,
	repaint,
	type Shape,
	type Size,
	savedSize,
	savePicture,
	wholeArea,
} from "./picture";

type Tab = "crop" | "cut" | "size";
type Tool = "area" | "erase" | "restore";
interface Point {
	x: number;
	y: number;
}
interface View {
	/** On top of what fits the picture in the stage. */
	zoom: number;
	x: number;
	y: number;
}
const STILL_VIEW: View = { zoom: 1, x: 0, y: 0 };
const TABS: Tab[] = ["crop", "cut", "size"];
const SIZES: Size[] = [128, 240, 0];
const CORNERS = ["nw", "ne", "sw", "se"] as const;
/** Around the picture, for the frame's handles. */
const MARGIN = 26;
const SMALLEST = 12;
/** A picture this large slows every note down that has it. */
const HEAVY = 2 * 1024 * 1024;

const clamp = (value: number, min: number, max: number) =>
	Math.min(max, Math.max(min, value));

/** The largest square in the middle of an area. */
function squareIn(area: Area): Area {
	const side = Math.min(area.width, area.height);
	return {
		x: Math.round(area.x + (area.width - side) / 2),
		y: Math.round(area.y + (area.height - side) / 2),
		width: side,
		height: side,
	};
}

/** Going back from outside: the same as its button. */
export interface LeaveHandle {
	leave: (() => Promise<void>) | null;
}

export function StickerSheet({
	files,
	t,
	cutout,
	confirm,
	handle,
	onDone,
}: {
	files: readonly File[];
	t: Translate;
	cutout?: StickerCutout;
	confirm(message: string): boolean | Promise<boolean>;
	handle: LeaveHandle;
	onDone(files: File[] | null): void;
}) {
	const [drafts, setDrafts] = useState<Draft[] | null>(null);
	const [current, setCurrent] = useState(0);
	const [tab, setTab] = useState<Tab>("crop");
	const [tool, setTool] = useState<Tool>("area");
	const [reach, setReach] = useState(18);
	const [brush, setBrush] = useState(28);
	const [size, setSize] = useState<Size>(240);
	const [dark, setDark] = useState(false);
	const [notice, setNotice] = useState("");
	const [busy, setBusy] = useState("");
	const [, setRevision] = useState(0);
	const redraw = () => setRevision((n) => n + 1);
	const changed = useRef(false);
	const working = useRef<AbortController | null>(null);
	const draft = drafts?.[current];

	useEffect(() => {
		let live = true;
		void (async () => {
			const opened: Draft[] = [];
			for (const file of files) {
				try {
					opened.push(await openPicture(file));
				} catch (error) {
					console.error("Folio: a picture cannot be opened", error);
				}
				if (!live) return;
			}
			setDrafts(opened);
			const missing = files.length - opened.length;
			if (missing) setNotice(t("sticker.unreadable", { n: missing }));
		})();
		return () => {
			live = false;
			working.current?.abort();
		};
	}, [files, t]);

	const leave = async () => {
		// While it saves or looks for the subject, going back means: not after all.
		if (working.current) {
			working.current.abort();
			return;
		}
		if (changed.current && !(await confirm(t("sticker.discard")))) return;
		onDone(null);
	};
	handle.leave = leave;

	const save = async () => {
		if (!drafts?.length || working.current) return;
		const stop = new AbortController();
		working.current = stop;
		setNotice("");
		const say = (i: number, share = 0) =>
			setBusy(
				t("sticker.saving", {
					n: i + 1,
					all: drafts.length,
					percent: Math.round(share * 100),
				}),
			);
		try {
			const saved: File[] = [];
			for (const [i, each] of drafts.entries()) {
				say(i);
				saved.push(
					await savePicture(each, size, (share) => say(i, share), stop.signal),
				);
				if (stop.signal.aborted) return;
			}
			onDone(saved);
		} catch (error) {
			if (stop.signal.aborted) return;
			console.error("Folio: a sticker cannot be saved", error);
			setNotice(t("sticker.saveFailed"));
		} finally {
			working.current = null;
			setBusy("");
		}
	};

	/** Change the current picture. */
	const edit = (part: Partial<Draft>) => {
		if (!draft) return;
		Object.assign(draft, part);
		changed.current = true;
		// What it said was about before.
		setNotice("");
		redraw();
	};
	const setShape = (shape: Shape) =>
		edit({ shape, crop: shape === "free" ? draft?.crop : cropFor(shape) });
	const cropFor = (shape: Shape) =>
		draft && (shape === "free" ? draft.crop : squareIn(draft.crop));

	/** The last area taken away, so that the slider can still change it. */
	const lastArea = useRef<Point | null>(null);
	const takeArea = (at: Point, value: number) => {
		if (!draft) return;
		const area = cutoutOf(draft).remove(at.x, at.y, value);
		repaint(draft, area);
		if (area) edit({});
		lastArea.current = area ? at : null;
	};
	const undo = () => {
		if (!draft?.cutout) return;
		lastArea.current = null;
		repaint(draft, draft.cutout.undo());
		redraw();
	};
	const changeReach = (value: number) => {
		setReach(value);
		const at = lastArea.current;
		if (!draft?.cutout || !at) return;
		repaint(draft, draft.cutout.undo());
		takeArea(at, value);
		// It stays the one the slider is for, also when it is empty now.
		lastArea.current = at;
	};
	const findSubject = async () => {
		if (!draft || !cutout || working.current) return;
		// Going back stops it, as it stops saving: a service may take long.
		const stop = new AbortController();
		working.current = stop;
		setBusy(t("sticker.finding"));
		setNotice("");
		try {
			const picture = await originalOf(draft);
			if (stop.signal.aborted) return;
			const stopped = new Promise<never>((_, reject) =>
				stop.signal.addEventListener("abort", reject),
			);
			const subject = await Promise.race([
				cutout(picture, { signal: stop.signal }),
				stopped,
			]);
			if (subject && (await applySubject(draft, subject))) {
				lastArea.current = null;
				edit({});
			} else setNotice(t("sticker.noSubject"));
		} catch (error) {
			if (stop.signal.aborted) return;
			console.error("Folio: finding the subject failed", error);
			setNotice(t("sticker.subjectFailed"));
		} finally {
			working.current = null;
			setBusy("");
		}
	};

	const choose = (index: number) => {
		lastArea.current = null;
		setCurrent(index);
	};

	/* ------------------------------ controls ------------------------------ */

	const choice = <T extends string | number>(
		label: string,
		options: readonly (readonly [T, string])[],
		value: T,
		onChange: (value: T) => void,
		disabled = false,
	) => (
		// biome-ignore lint/a11y/useSemanticElements: a row of buttons, not a form group
		<div className="fo-st-choice" role="group" aria-label={label}>
			{options.map(([each, text]) => (
				<button
					key={each}
					type="button"
					aria-pressed={each === value}
					disabled={disabled}
					onClick={() => onChange(each)}
				>
					{text}
				</button>
			))}
		</div>
	);
	const round = (
		label: string,
		icon: ReactNode,
		onClick: () => void,
		{ disabled = false, on }: { disabled?: boolean; on?: boolean } = {},
	) => (
		<button
			type="button"
			className="fo-st-round"
			title={label}
			aria-label={label}
			aria-pressed={on}
			disabled={disabled}
			onClick={onClick}
		>
			{icon}
		</button>
	);
	const slider = (
		label: string,
		value: number,
		min: number,
		max: number,
		onChange: (value: number) => void,
	) => (
		<label className="fo-st-slider">
			<span>{label}</span>
			<input
				type="range"
				min={min}
				max={max}
				value={value}
				onChange={(e) => onChange(Number(e.target.value))}
			/>
		</label>
	);

	let options: ReactNode = null;
	if (!draft) options = null;
	else if (draft.kind === "fixed")
		options = <p className="fo-st-note">{t("sticker.fixed")}</p>;
	else if (tab === "crop")
		options = (
			<div className="fo-st-row">
				{choice(
					t("sticker.crop"),
					[
						["free", t("sticker.shapeFree")],
						["square", t("sticker.shapeSquare")],
						["circle", t("sticker.shapeCircle")],
					],
					draft.shape,
					setShape,
				)}
				{round(t("sticker.reset"), <Icons.Reset size={20} />, () =>
					edit({ shape: "free", crop: wholeArea(draft) }),
				)}
			</div>
		);
	else if (tab === "cut")
		options =
			draft.kind === "gif" ? (
				<p className="fo-st-note">{t("sticker.gifCut")}</p>
			) : (
				<>
					{tool === "area"
						? slider(t("sticker.reach"), reach, 1, 60, changeReach)
						: slider(t("sticker.brush"), brush, 6, 90, setBrush)}
					<div className="fo-st-row">
						{choice(
							t("sticker.cut"),
							[
								["area", t("sticker.toolArea")],
								["erase", t("sticker.toolErase")],
								["restore", t("sticker.toolRestore")],
							],
							tool,
							setTool,
						)}
						{cutout
							? round(
									t("sticker.subject"),
									<Icons.Wand size={20} />,
									() => void findSubject(),
									{ disabled: Boolean(busy) },
								)
							: null}
						{round(t("sticker.undo"), <Icons.Undo size={20} />, undo, {
							disabled: !draft.cutout?.canUndo,
						})}
					</div>
				</>
			);
	else
		options = (
			<>
				<SavedAs key={`${draft.id}/${size}`} draft={draft} size={size} t={t} />
				<div className="fo-st-row">
					{choice(
						t("sticker.size"),
						SIZES.map(
							(each) =>
								[
									each,
									t(
										each === 128
											? "sticker.sizeSmall"
											: each
												? "sticker.sizeNormal"
												: "sticker.sizeFull",
									),
								] as const,
						),
						size,
						setSize,
					)}
				</div>
			</>
		);

	return (
		<div className="fo-st-screen" data-dark={dark ? "" : undefined}>
			<header className="fo-st-top">
				<button
					type="button"
					className="fo-st-round glass"
					aria-label={t("sticker.back")}
					title={t("sticker.back")}
					onClick={() => void leave()}
				>
					<Icons.Close size={22} />
				</button>
				{draft ? (
					<input
						className="fo-st-name"
						value={draft.name}
						maxLength={40}
						placeholder={t("sticker.name")}
						aria-label={t("sticker.name")}
						onChange={(e) => edit({ name: e.target.value })}
						onKeyDown={(e) => {
							if (e.key === "Enter" && !e.nativeEvent.isComposing)
								e.currentTarget.blur();
						}}
					/>
				) : (
					<span />
				)}
				<button
					type="button"
					className="fo-st-done"
					disabled={!drafts?.length || Boolean(busy)}
					onClick={() => void save()}
				>
					{t("sticker.done")}
				</button>
			</header>
			{draft ? (
				<Stage
					key={draft.id}
					draft={draft}
					tab={draft.kind === "fixed" ? "size" : tab}
					tool={tool}
					brush={brush}
					onCrop={(crop) => edit({ crop })}
					onArea={(at) => takeArea(at, reach)}
					onRub={() => {
						lastArea.current = null;
						edit({});
					}}
					onRedraw={redraw}
				/>
			) : (
				<div className="fo-st-stage">
					{drafts ? null : (
						<span className="fo-load-spinner" aria-hidden="true" />
					)}
				</div>
			)}
			<footer className="fo-st-bottom">
				<output className="fo-st-status">{busy || notice}</output>
				{drafts && drafts.length > 1 ? (
					<div className="fo-st-strip">
						{drafts.map((each, i) => (
							<Thumb
								key={each.id}
								draft={each}
								on={i === current}
								label={t("sticker.nth", { n: i + 1, all: drafts.length })}
								onClick={() => choose(i)}
							/>
						))}
					</div>
				) : null}
				<div className="fo-st-options">{options}</div>
				{draft && draft.kind !== "fixed" ? (
					<div className="fo-st-foot">
						<div className="fo-st-tabs">
							{TABS.map((each) => (
								<button
									key={each}
									type="button"
									aria-pressed={each === tab}
									onClick={() => setTab(each)}
								>
									{each === "crop" ? (
										<Icons.Crop size={22} />
									) : each === "cut" ? (
										<Icons.Scissors size={22} />
									) : (
										<Icons.Shrink size={22} />
									)}
									{t(`sticker.${each}`)}
								</button>
							))}
						</div>
						<button
							type="button"
							className="fo-st-round glass"
							title={t("sticker.shade")}
							aria-label={t("sticker.shade")}
							aria-pressed={dark}
							onClick={() => setDark(!dark)}
						>
							<Icons.Shade size={24} />
						</button>
					</div>
				) : null}
			</footer>
		</div>
	);
}

function Thumb({
	draft,
	on,
	label,
	onClick,
}: {
	draft: Draft;
	on: boolean;
	label: string;
	onClick(): void;
}) {
	const ref = useRef<HTMLCanvasElement>(null);
	const { crop, shape } = draft;
	// The picture itself changes in place, so draw it after every render.
	useEffect(() => {
		const canvas = ref.current;
		const context = canvas?.getContext("2d");
		if (!canvas || !context) return;
		const scale = canvas.width / Math.max(crop.width, crop.height);
		const width = crop.width * scale;
		const height = crop.height * scale;
		context.clearRect(0, 0, canvas.width, canvas.height);
		context.drawImage(
			draft.canvas,
			crop.x,
			crop.y,
			crop.width,
			crop.height,
			(canvas.width - width) / 2,
			(canvas.height - height) / 2,
			width,
			height,
		);
	});
	return (
		<button
			type="button"
			className="fo-st-thumb"
			aria-pressed={on}
			aria-label={label}
			onClick={onClick}
		>
			<canvas ref={ref} width={96} height={96} data-shape={shape} />
		</button>
	);
}

/** What the picture will be, measured by saving it. */
function SavedAs({
	draft,
	size,
	t,
}: {
	draft: Draft;
	size: Size;
	t: Translate;
}) {
	const [bytes, setBytes] = useState<number | null>(null);
	useEffect(() => {
		const stop = new AbortController();
		savePicture(draft, size, undefined, stop.signal).then(
			(file) => {
				if (!stop.signal.aborted) setBytes(file.size);
			},
			(error) => {
				if (!stop.signal.aborted) console.error(error);
			},
		);
		return () => stop.abort();
	}, [draft, size]);
	const { width, height } = savedSize(draft, size);
	return (
		<p className="fo-st-note">
			{width} × {height} · {formatBytes(draft.file.size)} →{" "}
			{bytes === null ? "…" : formatBytes(bytes)}
			{bytes !== null && bytes > HEAVY ? (
				<strong>{t("sticker.heavy")}</strong>
			) : null}
		</p>
	);
}

/* ------------------------------------------------------------------ */
/* The picture, and the fingers on it                                  */
/* ------------------------------------------------------------------ */

function Stage({
	draft,
	tab,
	tool,
	brush,
	onCrop,
	onArea,
	onRub,
	onRedraw,
}: {
	draft: Draft;
	tab: Tab;
	tool: Tool;
	brush: number;
	onCrop(crop: Area): void;
	onArea(at: Point): void;
	onRub(): void;
	onRedraw(): void;
}) {
	const stage = useRef<HTMLDivElement>(null);
	const paper = useRef<HTMLDivElement>(null);
	const [room, setRoom] = useState({ width: 0, height: 0 });
	const [view, setView] = useState(STILL_VIEW);
	const [ring, setRing] = useState<Point | null>(null);
	const { crop, shape } = draft;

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
	// The canvas is the draft's own: it keeps what was done to it.
	useLayoutEffect(() => {
		paper.current?.prepend(draft.canvas);
	}, [draft]);
	const zooms = tab === "cut" && draft.kind === "still";
	useEffect(() => {
		if (!zooms) setView(STILL_VIEW);
	}, [zooms]);

	const fit = Math.min(
		(room.width - MARGIN * 2) / draft.width,
		(room.height - MARGIN * 2) / draft.height,
		// Small ones are shown larger, but not as a field of squares.
		4,
	);
	const scale = Math.max(0.01, fit) * view.zoom;
	const left = (room.width - draft.width * scale) / 2 + view.x;
	const top = (room.height - draft.height * scale) / 2 + view.y;
	/** From the screen to the picture's own dots. */
	const toPicture = (p: Point): Point => {
		const box = stage.current?.getBoundingClientRect();
		return {
			x: (p.x - (box?.left ?? 0) - left) / scale,
			y: (p.y - (box?.top ?? 0) - top) / scale,
		};
	};

	/* ------------------------------- crop ------------------------------- */

	const dragCrop = (
		e: ReactPointerEvent<HTMLElement>,
		corner: (typeof CORNERS)[number] | null,
	) => {
		if (e.button !== 0) return;
		e.stopPropagation();
		const el = e.currentTarget;
		el.setPointerCapture(e.pointerId);
		const start = { x: e.clientX, y: e.clientY };
		const old = crop;
		const locked = shape !== "free";
		const move = (ev: PointerEvent) => {
			if (ev.pointerId !== e.pointerId) return;
			const dx = (ev.clientX - start.x) / scale;
			const dy = (ev.clientY - start.y) / scale;
			if (!corner) {
				onCrop({
					...old,
					x: Math.round(clamp(old.x + dx, 0, draft.width - old.width)),
					y: Math.round(clamp(old.y + dy, 0, draft.height - old.height)),
				});
				return;
			}
			const west = corner.endsWith("w");
			const north = corner.startsWith("n");
			/** The corner across stays. */
			const x = west ? old.x + old.width : old.x;
			const y = north ? old.y + old.height : old.y;
			const wide = west ? x : draft.width - x;
			const high = north ? y : draft.height - y;
			const least = Math.min(SMALLEST, wide, high);
			let width = clamp(old.width + (west ? -dx : dx), least, wide);
			let height = clamp(old.height + (north ? -dy : dy), least, high);
			if (locked)
				width = height = Math.min(Math.max(width, height), wide, high);
			width = Math.max(1, Math.round(width));
			height = Math.max(1, Math.round(height));
			onCrop({
				x: west ? x - width : x,
				y: north ? y - height : y,
				width,
				height,
			});
		};
		const end = () => {
			el.removeEventListener("pointermove", move);
			el.removeEventListener("pointerup", end);
			el.removeEventListener("pointercancel", end);
		};
		el.addEventListener("pointermove", move);
		el.addEventListener("pointerup", end);
		el.addEventListener("pointercancel", end);
	};

	/* ------------------------------ cut-out ------------------------------ */

	const pointers = useRef(new Map<number, Point>());
	const press = useRef<{
		start: Point;
		last: Point;
		/** Rubbing has begun. */
		rubs: boolean;
		/** A second finger came: this is about the view. */
		pinch: { a: Point; b: Point; view: View } | null;
		moved: boolean;
	} | null>(null);

	const zoomAt = (from: View, middle: Point, zoom: number, by: Point) => {
		const box = stage.current?.getBoundingClientRect();
		if (!box) return;
		const next = clamp(zoom, 1, 12);
		if (next === 1) return setView(STILL_VIEW);
		// What was under the fingers stays there.
		const cx = middle.x - box.left - box.width / 2;
		const cy = middle.y - box.top - box.height / 2;
		const grown = next / from.zoom;
		const w = (draft.width * Math.max(0.01, fit) * next) / 2;
		const h = (draft.height * Math.max(0.01, fit) * next) / 2;
		setView({
			zoom: next,
			x: clamp(cx - (cx - from.x) * grown + by.x, -w, w),
			y: clamp(cy - (cy - from.y) * grown + by.y, -h, h),
		});
	};
	const rub = (from: Point, to: Point) =>
		repaint(
			draft,
			cutoutOf(draft).rub(
				toPicture(from),
				toPicture(to),
				brush / 2 / scale,
				tool === "erase" ? 0 : 255,
			),
		);
	const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
		if (!zooms || e.button !== 0 || pointers.current.size > 1) return;
		e.currentTarget.setPointerCapture(e.pointerId);
		const at = { x: e.clientX, y: e.clientY };
		pointers.current.set(e.pointerId, at);
		const now = press.current;
		if (now && pointers.current.size === 2) {
			// What the first finger rubbed until now was not meant.
			if (now.rubs) {
				const cut = cutoutOf(draft);
				cut.endRub();
				repaint(draft, cut.undo());
				now.rubs = false;
			}
			const [a, b] = pointers.current.values();
			now.pinch = { a, b, view };
			now.moved = true;
			setRing(null);
			return;
		}
		press.current = {
			start: at,
			last: at,
			rubs: false,
			pinch: null,
			moved: false,
		};
		if (tool !== "area") setRing(at);
	};
	const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
		const now = press.current;
		const at = { x: e.clientX, y: e.clientY };
		if (!now || !pointers.current.has(e.pointerId)) {
			// The brush's size, before a mouse is pressed.
			if (zooms && tool !== "area" && e.pointerType === "mouse") setRing(at);
			return;
		}
		pointers.current.set(e.pointerId, at);
		if (now.pinch) {
			const [a, b] = pointers.current.values();
			if (!b) return;
			const { a: a0, b: b0, view: from } = now.pinch;
			const m0 = { x: (a0.x + b0.x) / 2, y: (a0.y + b0.y) / 2 };
			const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
			zoomAt(
				from,
				m0,
				(from.zoom * Math.hypot(a.x - b.x, a.y - b.y)) /
					Math.max(1, Math.hypot(a0.x - b0.x, a0.y - b0.y)),
				{ x: m.x - m0.x, y: m.y - m0.y },
			);
			return;
		}
		if (Math.hypot(at.x - now.start.x, at.y - now.start.y) > 8)
			now.moved = true;
		if (tool === "area") return;
		// A finger that rests may be the first of two.
		if (!now.rubs && !now.moved && e.pointerType === "touch") return;
		rub(now.rubs ? now.last : now.start, at);
		now.rubs = true;
		now.last = at;
		setRing(at);
	};
	const onPointerEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
		if (!pointers.current.delete(e.pointerId)) return;
		const now = press.current;
		if (!now || pointers.current.size) return;
		press.current = null;
		if (e.pointerType !== "mouse") setRing(null);
		const canceled = e.type === "pointercancel";
		if (tool === "area") {
			if (!now.moved && !canceled) onArea(toPicture(now.start));
			return;
		}
		// A dab without moving.
		if (!now.rubs && !now.pinch && !canceled) {
			rub(now.start, now.start);
			now.rubs = true;
		}
		if (!now.rubs) return;
		cutoutOf(draft).endRub();
		if (canceled) {
			repaint(draft, cutoutOf(draft).undo());
			onRedraw();
		} else onRub();
	};

	/** In the size tab only what will be saved is left. */
	const clip =
		tab !== "size"
			? undefined
			: shape === "circle"
				? `circle(${(crop.width / 2) * scale}px at ${(crop.x + crop.width / 2) * scale}px ${(crop.y + crop.height / 2) * scale}px)`
				: `inset(${crop.y * scale}px ${(draft.width - crop.x - crop.width) * scale}px ${(draft.height - crop.y - crop.height) * scale}px ${crop.x * scale}px)`;
	const box = stage.current?.getBoundingClientRect();
	return (
		<div
			ref={stage}
			className="fo-st-stage"
			data-tool={zooms ? tool : undefined}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={onPointerEnd}
			onPointerCancel={onPointerEnd}
			onPointerLeave={() => setRing(null)}
			onWheel={(e) => {
				if (zooms)
					zoomAt(
						view,
						{ x: e.clientX, y: e.clientY },
						view.zoom * Math.exp(-clamp(e.deltaY, -60, 60) * 0.008),
						{ x: 0, y: 0 },
					);
			}}
		>
			<div
				ref={paper}
				className="fo-st-paper"
				style={{
					width: draft.width * scale,
					height: draft.height * scale,
					transform: `translate(${left}px, ${top}px)`,
					clipPath: clip,
				}}
			/>
			{tab === "crop" ? (
				// Only the picture gets darker, not the screen around it.
				<div
					className="fo-st-dim"
					style={{
						width: draft.width * scale,
						height: draft.height * scale,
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
			) : null}
			{tab === "crop" ? (
				<div
					className="fo-st-frame"
					data-shape={shape}
					style={{
						width: crop.width * scale,
						height: crop.height * scale,
						transform: `translate(${left + crop.x * scale}px, ${top + crop.y * scale}px)`,
					}}
					onPointerDown={(e) => dragCrop(e, null)}
				>
					{CORNERS.map((corner) => (
						<span
							key={corner}
							data-corner={corner}
							onPointerDown={(e) => dragCrop(e, corner)}
						/>
					))}
				</div>
			) : null}
			{ring && box && zooms && tool !== "area" ? (
				<span
					className="fo-st-ring"
					style={{
						width: brush,
						height: brush,
						transform: `translate(${ring.x - box.left - brush / 2}px, ${ring.y - box.top - brush / 2}px)`,
					}}
				/>
			) : null}
		</div>
	);
}
