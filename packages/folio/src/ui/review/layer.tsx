import {
	memo,
	type KeyboardEvent as ReactKeyboardEvent,
	type ReactNode,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { flushSync } from "react-dom";
import { NO_ROOM, scrollRoom } from "../../dom/scrollRoom";
import type { Block, FocusPosition } from "../../model/types";
import { OWN, type ReviewLook } from "../../review/types";
import { RuntimeContext, useEditor, useRuntime } from "../context";
import { Dropdown, MenuItem } from "../Dropdown";
import { keepCaret } from "../domView";
import { Icons } from "../icons";
import { shadowRuntime } from "../shadow";
import { ModifiedBlock, PlainBlock } from "../versions/DiffBlocks";
import { VersionIcons } from "../versions/icons";
import { Frame } from "./Frame";
import { ReviewSign } from "./index";
import { moves, type ReviewItem, type ReviewView } from "./session";

export { ReviewSession } from "./session";

const MARKS = { added: "+", removed: "−", modified: "~", moved: "↕" };
/** Holding the button that long means all of them. */
const HOLD_MS = 500;
const EDITABLE =
	"input, textarea, select, [contenteditable]:not([contenteditable=false])";

/** The nearest box the row can be scrolled in. */
function scrolledIn(element: HTMLElement) {
	const own = element.closest<HTMLElement>("[data-scroller]");
	if (own) return own.getBoundingClientRect();
	return { top: 0, bottom: window.innerHeight };
}

/** Where a row is drawn: in place of its block, where the block leaves, or between blocks. */
export type RowPlace = "own" | "leaves" | "between";

interface RowProps {
	item: ReviewItem;
	/** The block it is drawn at. */
	at: string;
	place: RowPlace;
	/** Its number in a numbered list. */
	ordinal: number;
	current: boolean;
	go: number;
}

/** One proposed change, in the text. */
export const Row = memo(function Row({
	item,
	at,
	place,
	ordinal,
	current,
	go,
}: RowProps) {
	const runtime = useRuntime();
	const { t, options, review, store } = runtime;
	const ref = useRef<HTMLDivElement>(null);
	const { fit, change, kind, set, first, last, group } = item;
	// The buttons are where the change ends up.
	const lead = first && place !== "leaves";

	// biome-ignore lint/correctness/useExhaustiveDependencies: `go` asks for it again
	useLayoutEffect(() => {
		const element = ref.current;
		if (!element || !current || !lead) return;
		if (!review.getShown()?.session.arrive()) return;
		const { activeElement } = document;
		if (!activeElement?.matches(EDITABLE))
			element.focus({ preventScroll: true });
		const box = element.getBoundingClientRect();
		const port = scrolledIn(element);
		// The bar is at the bottom.
		if (box.top < port.top + 60 || box.bottom > port.bottom - 90)
			element.scrollIntoView({ block: "center", behavior: "instant" });
	}, [current, lead, go]);

	const plain = (block: Block | undefined) =>
		block ? <PlainBlock block={block} index={0} ordinal={ordinal} /> : null;

	const notes: string[] = [];
	if (fit.state === "conflict")
		notes.push(t(change.after ? "review.changed" : "review.changedRemoval"));
	else if (fit.state === "gone") notes.push(t("review.gone"));
	else if (fit.state === "adjusted") notes.push(t("review.adjusted"));
	if (place === "leaves") notes.push(t("review.leaves"));
	else if (change.moved && fit.state !== "gone")
		notes.push(t("review.arrives"));

	let body: ReactNode;
	if (place === "leaves") body = plain(fit.before);
	// The block itself is right above; what it was told to say is what is new.
	else if (fit.state === "conflict" && !change.after) body = null;
	else if (fit.state === "gone") body = plain(fit.after);
	else if (kind === "modified" && fit.before && fit.after)
		body = (
			<ModifiedBlock
				before={fit.before}
				after={fit.after}
				index={0}
				ordinal={ordinal}
			/>
		);
	else body = plain(fit.after ?? fit.before);

	const own = set.id === OWN;
	const by = set.by ?? (own ? t("review.me") : undefined);
	const why = current && lead ? change.why : undefined;
	/** It is in the document, to go on writing. */
	const write = Boolean(own && change.after && !options.readOnly);
	// The caret comes here as to any block, by a click or with the arrow keys:
	// then the block is drawn again, and takes it.
	useEffect(() => {
		if (!write) return;
		let off: (() => void) | null = null;
		let asked: FocusPosition | null = null;
		const take = (position: FocusPosition) => {
			off?.();
			store.setActive(at);
			store.focus(at, position);
		};
		off = store.registerFocus(at, (position) => {
			// Asked for before this was drawn: it comes while registering.
			if (off) take(position);
			else asked = position;
			return true;
		});
		if (asked !== null) take(asked);
		return off;
	}, [write, at, store]);
	let said: ReactNode = why ? (by ? `${by}：${why}` : why) : null;
	if (own && current && lead && !options.readOnly)
		said = (
			<>
				{by}：
				<input
					className="fo-review-note"
					defaultValue={change.why}
					placeholder={t("review.addNote")}
					aria-label={t("review.addNote")}
					onMouseDown={(e) => e.stopPropagation()}
					onClick={(e) => e.stopPropagation()}
					onChange={(e) =>
						review.getShown()?.session.setNote(group, e.target.value)
					}
					onKeyDown={(e) => {
						if (e.nativeEvent.isComposing) return;
						if (e.key === "Enter" || e.key === "Escape") {
							e.preventDefault();
							ref.current?.focus({ preventScroll: true });
						}
						e.stopPropagation();
					}}
				/>
			</>
		);
	return (
		// biome-ignore lint/a11y/useSemanticElements: a group of what changed, not of fields
		<div
			ref={ref}
			role="group"
			aria-label={t(`versions.status.${kind}`)}
			className={`fo-versions-row fo-review-row is-${kind}${current ? " is-current" : ""}`}
			data-review-at={at}
			data-review-place={place}
			data-review-state={fit.state}
			data-review-key={item.key}
			data-own={own || undefined}
			data-part={
				first === last
					? first
						? undefined
						: "middle"
					: first
						? "first"
						: "last"
			}
			tabIndex={-1}
			onPointerDown={(e) => e.stopPropagation()}
			onMouseDown={(e) => {
				// The row takes the focus, for its keys; not the text around it.
				e.stopPropagation();
			}}
			onClick={(e) => {
				e.stopPropagation();
				if (write && current) store.focus(at, "end");
				else review.getShown()?.session.goTo(group, false);
			}}
			onKeyDown={(e) => {
				if (e.key !== "Enter" || e.metaKey || e.ctrlKey || !write) return;
				if (e.target !== e.currentTarget) return;
				e.preventDefault();
				store.focus(at, "end");
			}}
		>
			<span className="fo-versions-mark" aria-hidden="true">
				{MARKS[kind]}
			</span>
			{said ? (
				<p
					className={`fo-review-why${typeof said === "string" ? "" : " is-own"}`}
				>
					{said}
				</p>
			) : null}
			{notes.length ? (
				<div className="fo-versions-badges">
					{notes.map((note) => (
						<span key={note} className="fo-versions-badge">
							{note}
						</span>
					))}
				</div>
			) : null}
			{body ? (
				<div className="fo-versions-row-body">
					<RuntimeContext.Provider value={shadowRuntime(runtime)}>
						{body}
					</RuntimeContext.Provider>
				</div>
			) : null}
			{lead && !options.readOnly ? (
				<div className="fo-review-row-tools">
					<button
						type="button"
						className="fo-icon-btn sm"
						title={t("review.reject")}
						aria-label={t("review.reject")}
						onClick={(e) => {
							e.stopPropagation();
							review.decide(false, group);
						}}
					>
						<VersionIcons.Close size={15} />
					</button>
					<button
						type="button"
						className="fo-icon-btn sm"
						title={t("review.accept")}
						aria-label={t("review.accept")}
						onClick={(e) => {
							e.stopPropagation();
							review.decide(true, group);
						}}
					>
						<VersionIcons.Check size={15} />
					</button>
				</div>
			) : null}
		</div>
	);
});

/** A changed block as it would be, without marks but for one in the margin. */
export const AfterRow = memo(function AfterRow({
	item,
	block,
	at,
	ordinal,
}: {
	item: ReviewItem;
	block: Block;
	at: string;
	ordinal: number;
}) {
	const runtime = useRuntime();
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: a way to what changed; the buttons of the bar go there as well
		// biome-ignore lint/a11y/useKeyWithClickEvents: as above
		<div
			className={`fo-review-after is-${item.kind}`}
			data-review-at={at}
			data-review-place={block.id === at ? "own" : "between"}
			onPointerDown={(e) => e.stopPropagation()}
			onMouseDown={(e) => e.stopPropagation()}
			onClick={(e) => {
				e.stopPropagation();
				keepPlace(e.currentTarget, () =>
					runtime.review.getShown()?.session.goTo(item.group, false),
				);
			}}
		>
			<RuntimeContext.Provider value={shadowRuntime(runtime)}>
				<PlainBlock block={block} index={0} ordinal={ordinal} />
			</RuntimeContext.Provider>
		</div>
	);
});

/** What stands for a block of the document; what is new next to it does not. */
const DRAWN =
	".fo-blk[data-block-id], [data-review-at]:not([data-review-place=between])";

/** Scrolling that has stopped that long is over. */
const SCROLLED_MS = 140;
/** What the empty place for something new takes. */
const SLOT = 40;

/** As long as things move to their place, and how: quick at first. */
const GLIDE = { duration: 340, easing: "cubic-bezier(0.22, 0.8, 0.3, 1)" };
/** When changes appear by themselves: to be followed with the eyes. */
const PART = { duration: 620, easing: "cubic-bezier(0.3, 0.9, 0.3, 1)" };

/** Run it when the text has stopped moving, as after a page slid in; soon in any case. */
export function whenStill(root: () => HTMLElement | null, run: () => void) {
	let frame = 0;
	let same = 0;
	let was = "";
	let since = 0;
	const look = (now: number) => {
		since ||= now;
		const list = root()?.querySelector(".fo-blocks");
		const box = list?.getBoundingClientRect();
		const place = box ? `${Math.round(box.left)} ${Math.round(box.top)}` : "";
		same = place && place === was ? same + 1 : 0;
		was = place;
		if (same >= 6 || now - since > 1500) run();
		else frame = requestAnimationFrame(look);
	};
	frame = requestAnimationFrame(look);
	return () => cancelAnimationFrame(frame);
}

/** Run it each time the text was scrolled and stopped, or its box changed. */
export function whenScrolled(root: HTMLElement | null, run: () => void) {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const soon = () => {
		clearTimeout(timer);
		timer = setTimeout(run, SCROLLED_MS);
	};
	// The page may be what scrolls.
	const targets = root ? [root, document] : [document];
	for (const target of targets) target.addEventListener("scroll", soon, true);
	window.addEventListener("resize", soon);
	return () => {
		clearTimeout(timer);
		for (const target of targets)
			target.removeEventListener("scroll", soon, true);
		window.removeEventListener("resize", soon);
	};
}

/** Tells of a block, or of the gap next to it, whether one can see it: not behind the buttons. */
export function inSight(root: HTMLElement | null) {
	const list = root?.querySelector<HTMLElement>(".fo-blocks");
	if (!root || !list) return () => false;
	const scroller = list.closest<HTMLElement>("[data-scroller]");
	const port = scrolledIn(list);
	const room = scroller ? scrollRoom(scroller) : NO_ROOM;
	const top = Math.max(port.top, 0) + room.top;
	let bottom = Math.min(port.bottom, window.innerHeight);
	const page = scroller ?? document.documentElement;
	const bar = root.querySelector(".fo-review-bar")?.getBoundingClientRect();
	// At the end there is nothing to wait for.
	if (page.scrollHeight - page.scrollTop - page.clientHeight > 2)
		bottom = Math.min(bottom - room.bottom, bar?.height ? bar.top : bottom);
	return (id: string, how: string) => {
		const box = list
			.querySelector(`.fo-blk[data-block-id="${CSS.escape(id)}"]`)
			?.getBoundingClientRect();
		if (!box) return false;
		if (how === "before") return box.top >= top - 8 && box.top < bottom;
		if (how === "after") return box.bottom > top && box.bottom + SLOT < bottom;
		const seen = Math.min(box.bottom, bottom) - Math.max(box.top, top);
		return seen >= Math.min(60, box.height * 0.6);
	};
}

/** The empty place something new is about to take. */
export const Slot = ({ at, how }: { at: string; how: "before" | "after" }) => (
	<div
		className="fo-review-slot"
		data-review-slot={`${at} ${how}`}
		aria-hidden="true"
	>
		<Frame />
		<span>+</span>
	</div>
);

/** It takes its place: it springs up, and a ring goes out from it. */
function arrives(row: HTMLElement) {
	const kind = row.className.match(/ is-(added|removed|modified|moved)/)?.[1];
	const name = { added: "add", removed: "del", modified: "mod", moved: "move" }[
		kind ?? "modified"
	];
	const color = getComputedStyle(row).getPropertyValue(`--fo-ver-${name}`);
	row.animate(
		[
			{ boxShadow: `0 0 0 2px ${color}` },
			{ boxShadow: `0 0 0 3px ${color}`, offset: 0.3 },
			{ boxShadow: "0 0 0 14px transparent" },
		],
		{ duration: 800, easing: "ease-out" },
	);
	row.querySelector(".fo-versions-row-body")?.animate(
		[
			{ opacity: 0, filter: "blur(10px)", transform: "scale(0.94)" },
			{ opacity: 1, filter: "blur(0)", transform: "scale(1.02)", offset: 0.6 },
			{ opacity: 1, filter: "blur(0)", transform: "none" },
		],
		{ duration: 760, easing: "ease-out" },
	);
}

/**
 * Change what is drawn, and let it be seen: what stays slides to its new
 * place, what is new comes up in the gap. Only by transform, opacity and one
 * filter, so nothing is laid out while it moves.
 */
export function glide(root: HTMLElement, change: () => void, slow = false) {
	const pace = slow ? PART : GLIDE;
	const list = root.querySelector<HTMLElement>(".fo-blocks");
	if (!list || !moves() || typeof list.animate !== "function") return change();
	const scroller = list.closest<HTMLElement>("[data-scroller]");
	const scrolled = () => scroller?.scrollTop ?? window.scrollY;
	const port = scrolledIn(list);
	const inSight = ({ top, bottom }: DOMRect) =>
		bottom > port.top - 200 && top < port.bottom + 200;
	/** By the block, whether it is drawn as itself or as a change; else by the change. */
	const drawn = () => {
		const found = new Map<string, { element: HTMLElement; box: DOMRect }>();
		for (const element of list.querySelectorAll<HTMLElement>(
			".fo-blk[data-block-id], .fo-review-row, .fo-review-slot",
		)) {
			if (element.parentElement?.closest(".fo-review-row")) continue;
			const { blockId, reviewAt, reviewPlace, reviewKey, reviewSlot } =
				element.dataset;
			const own = blockId ?? (reviewPlace === "between" ? null : reviewAt);
			const box = element.getBoundingClientRect();
			if (inSight(box))
				found.set(own ? `b${own}` : `r${reviewKey ?? reviewSlot}`, {
					element,
					box,
				});
		}
		return found;
	};
	const before = drawn();
	const from = scrolled();
	flushSync(change);
	const by = scrolled() - from;
	for (const [key, { element, box }] of drawn()) {
		const old = before.get(key);
		if (!old) {
			// In a gap that opens; not what only came into view by scrolling.
			if (element.matches(".fo-review-row") || !by)
				element.animate(
					[
						{ opacity: 0, transform: "translateY(-14px) scale(0.95)" },
						{
							opacity: 0,
							transform: "translateY(-12px) scale(0.95)",
							offset: 0.2,
						},
						{ opacity: 1, transform: "none" },
					],
					pace,
				);
			if (slow && element.matches(".fo-review-row")) arrives(element);
			continue;
		}
		const moved = old.box.top - box.top - by;
		if (Math.abs(moved) >= 1)
			element.animate(
				[{ transform: `translateY(${moved}px)` }, { transform: "none" }],
				pace,
			);
		if (
			element.matches(".fo-review-row") &&
			!old.element.matches(".fo-review-row")
		)
			arrives(element);
	}
}

/** Change how the text is shown while what is being read stays where it is. */
function keepPlace(within: HTMLElement, change: () => void) {
	const root = within.closest<HTMLElement>(".folio");
	const list = root?.querySelector<HTMLElement>(".fo-blocks");
	if (!root || !list) return change();
	const port = scrolledIn(list);
	const idOf = (element: HTMLElement) =>
		element.dataset.blockId ?? element.dataset.reviewAt;
	const drawn = () =>
		[...list.querySelectorAll<HTMLElement>(DRAWN)].filter(
			(element) => !element.parentElement?.closest("[data-review-at]"),
		);
	const seen = drawn()
		.map((element) => ({
			id: idOf(element),
			box: element.getBoundingClientRect(),
		}))
		.filter(({ box }) => box.bottom > port.top + 60 && box.top < port.bottom);
	flushSync(change);
	const now = new Map(drawn().map((element) => [idOf(element), element]));
	for (const { id, box } of seen) {
		const element = now.get(id);
		if (!element) continue;
		const moved = element.getBoundingClientRect().top - box.top;
		const scroller = list.closest<HTMLElement>("[data-scroller]");
		if (scroller) scroller.scrollTop += moved;
		else window.scrollBy(0, moved);
		return;
	}
}

/** A press decides on the current one; holding it offers all that are left. */
function DecideButton({
	accepted,
	label,
	count,
	children,
}: {
	accepted: boolean;
	label: string;
	count: number;
	children: ReactNode;
}) {
	const { review, t } = useRuntime();
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const held = useRef(false);
	const stop = () => clearTimeout(timer.current);
	useEffect(() => () => clearTimeout(timer.current), []);
	const many = count > 1;
	const all = (close: () => void) => {
		const fitting = accepted ? review.fitting() : count;
		const rest = count - fitting;
		return (
			<MenuItem
				icon={children}
				label={t(accepted ? "review.acceptAll" : "review.rejectAll", {
					count: fitting,
				})}
				hint={rest ? t("review.apart", { count: rest }) : undefined}
				disabled={!fitting}
				onClick={() => {
					close();
					review.decide(accepted, "all");
				}}
			/>
		);
	};
	return (
		<Dropdown
			className={`fo-review-all is-${accepted ? "accept" : "reject"}`}
			trigger={({ ref, open, toggle }) => {
				const offer = () => {
					stop();
					held.current = true;
					if (!open) toggle();
				};
				return (
					<button
						ref={ref}
						type="button"
						className={`fo-icon-btn fo-review-${accepted ? "accept" : "reject"}`}
						title={
							many
								? `${label}（${t(accepted ? "review.holdAccept" : "review.holdReject")}）`
								: label
						}
						aria-label={label}
						aria-haspopup={many ? "menu" : undefined}
						aria-expanded={many ? open : undefined}
						onPointerDown={(e) => {
							held.current = false;
							stop();
							if (many && !open && e.button === 0)
								timer.current = setTimeout(offer, HOLD_MS);
						}}
						onPointerUp={stop}
						onPointerLeave={stop}
						onPointerCancel={stop}
						onContextMenu={(e) => {
							e.preventDefault();
							if (many) offer();
						}}
						onClick={() => {
							// The end of holding it is no press.
							if (held.current) held.current = false;
							else if (open) toggle();
							else review.decide(accepted, null);
						}}
					>
						{children}
					</button>
				);
			}}
		>
			{all}
		</Dropdown>
	);
}

const TIP_KEY = "folio:review-tip";
const TIP_MS = 6000;

/** Says once that holding a button is for all of them: nothing else shows it. */
function HoldTip() {
	const { t } = useRuntime();
	const [shown, setShown] = useState(() => {
		try {
			return !localStorage.getItem(TIP_KEY);
		} catch {
			// It cannot be remembered, and must not come each time.
			return false;
		}
	});
	useEffect(() => {
		if (!shown) return;
		try {
			localStorage.setItem(TIP_KEY, "1");
		} catch {}
		const hide = () => setShown(false);
		const timer = setTimeout(hide, TIP_MS);
		document.addEventListener("pointerdown", hide, true);
		return () => {
			clearTimeout(timer);
			document.removeEventListener("pointerdown", hide, true);
		};
	}, [shown]);
	return shown ? (
		<output className="fo-review-tip">{t("review.holdTip")}</output>
	) : null;
}

/** Going through the changes, at the bottom of the editor. */
export function Bar({ view }: { view: ReviewView }) {
	const { t, options, review, root, mac } = useRuntime();
	const typing = useEditor((s) => s.activeId !== null);
	const { groups, index, open, look, temporary } = view;
	const count = groups.length;

	useEffect(() => {
		const element = root.current;
		if (!element || !open) return;
		const onKeyDown = (event: KeyboardEvent) => {
			const { target, key, altKey, shiftKey } = event;
			if (event.defaultPrevented || !(target instanceof HTMLElement)) return;
			// In text these keys are for the text.
			if (target.closest(EDITABLE) || target.closest(".fo-versions")) return;
			const mod = mac ? event.metaKey : event.ctrlKey;
			if (key === "Escape" && !target.closest("[role=dialog]")) review.leave();
			else if (altKey && !mod && key === "ArrowDown") review.next();
			else if (altKey && !mod && key === "ArrowUp") review.previous();
			else if (mod && !altKey && key === "Enter") review.accept(shiftKey);
			else if (mod && !altKey && (key === "Backspace" || key === "Delete"))
				review.reject(shiftKey);
			else return;
			event.preventDefault();
			event.stopPropagation();
		};
		element.addEventListener("keydown", onKeyDown, true);
		return () => element.removeEventListener("keydown", onKeyDown, true);
	}, [root, review, open, mac]);

	const alt = mac ? "⌥" : "Alt+";
	const attributes = {
		className: "fo-review-bar",
		// On a phone the keyboard's toolbar has this place.
		"data-typing": typing ? "" : undefined,
		onMouseDown: keepCaret,
		onKeyDown: (e: ReactKeyboardEvent) => {
			if (e.key === "Enter" || e.key === " ") e.stopPropagation();
		},
	};
	if (!open)
		return (
			// biome-ignore lint/a11y/noStaticElementInteractions: only keeps the caret in the text
			<div {...attributes} data-closed="">
				<button
					type="button"
					className="fo-text-btn"
					title={t("review.show")}
					aria-label={t("review.showCount", { count })}
					onClick={() => review.setOpen(true)}
				>
					<VersionIcons.Compare size={17} />
					{count}
				</button>
			</div>
		);
	const see = (element: HTMLElement, next: ReviewLook) => {
		// To read it all; what is being written would stay as it is.
		const { activeElement } = document;
		if (activeElement instanceof HTMLElement && activeElement.matches(EDITABLE))
			activeElement.blur();
		keepPlace(element, () => review.setLook(next));
	};
	if (look !== "diff")
		return (
			<div {...attributes} role="toolbar" aria-label={t("review.title")}>
				<div className="fo-segmented">
					{(["before", "diff", "after"] as const).map((each) => (
						<button
							key={each}
							type="button"
							className={look === each ? "on" : ""}
							aria-pressed={look === each}
							onClick={(e) => see(e.currentTarget, each)}
						>
							{t(`review.look.${each}`)}
						</button>
					))}
				</div>
			</div>
		);
	const leave = t(temporary ? "review.end" : "review.hide");
	return (
		<div {...attributes} role="toolbar" aria-label={t("review.title")}>
			<button
				type="button"
				className="fo-icon-btn"
				title={`${leave}  Esc`}
				aria-label={leave}
				onClick={() => review.leave()}
			>
				<VersionIcons.ChevronDown size={18} />
			</button>
			<button
				type="button"
				className="fo-icon-btn"
				title={t("review.preview")}
				aria-label={t("review.preview")}
				onClick={(e) => see(e.currentTarget, "after")}
			>
				<Icons.Eye size={18} />
			</button>
			<span className="fo-review-sep" />
			<button
				type="button"
				className="fo-icon-btn fo-review-prev"
				disabled={count < 2}
				title={`${t("versions.prevChange")}  ${alt}↑`}
				aria-label={t("versions.prevChange")}
				onClick={() => review.previous()}
			>
				<VersionIcons.ChevronUp size={18} />
			</button>
			<output className="fo-review-count">
				{t("versions.position", { current: index + 1, total: count })}
			</output>
			<button
				type="button"
				className="fo-icon-btn fo-review-next"
				disabled={count < 2}
				title={`${t("versions.nextChange")}  ${alt}↓`}
				aria-label={t("versions.nextChange")}
				onClick={() => review.next()}
			>
				<VersionIcons.ChevronDown size={18} />
			</button>
			{options.readOnly ? null : (
				<>
					<span className="fo-review-sep" />
					<DecideButton
						accepted={false}
						label={t("review.reject")}
						count={count}
					>
						<VersionIcons.Close size={18} />
					</DecideButton>
					<DecideButton accepted label={t("review.accept")} count={count}>
						<VersionIcons.Check size={18} />
					</DecideButton>
					{typing ? <ReviewSign /> : count > 1 ? <HoldTip /> : null}
				</>
			)}
		</div>
	);
}
