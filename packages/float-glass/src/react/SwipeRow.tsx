import {
	type MouseEvent,
	type PointerEvent,
	type ReactNode,
	useEffect,
	useRef,
} from "react";
import { drawIcon } from "./Icon";
import { type Anchor, at, from, Menu, type MenuItem } from "./Overlay";
import { useUi } from "./UiProvider";

const WIDTH = 68;
const LONG_PRESS_MS = 500;
/** Farther than this a finger is dragging. */
const SLOP = 8;
/** Pulled to the right as far as this, letting go does it. */
const LEAD = 64;
/** At the left edge the page may go back (`edgeSwipeBack`). */
const EDGE = 28;
let close: (() => void) | null = null;

export interface RowAction extends Omit<MenuItem, "run"> {
	/** The word under the icon, where there is little room. */
	short: string;
	run(anchor: Anchor): void;
}

/** A row that shows its actions when pushed to the left, or as a menu on a long press. */
export function SwipeRow(props: {
	label: string;
	actions: RowAction[];
	/** Done by pulling the row to the right; also the first one in the menu. */
	lead?: RowAction;
	/** One of a grid: it has the menu, and does not slide. */
	tile?: boolean;
	/** What it stands for is open beside the list. */
	current?: boolean;
	onClick(): void;
	children: ReactNode;
}) {
	const { show, edgeSwipeBack } = useUi();
	const row = useRef<HTMLDivElement>(null);
	const drag = useRef<{
		x: number;
		y: number;
		from: number;
		on: boolean;
	} | null>(null);
	const offset = useRef(0);
	const moved = useRef(false);
	const press = useRef(0);
	const full = props.actions.length * WIDTH;
	useEffect(() => () => window.clearTimeout(press.current), []);

	const slide = (to: number, smooth: boolean) => {
		offset.current = to;
		const el = row.current;
		if (!el) return;
		el.toggleAttribute("data-sliding", !smooth);
		el.toggleAttribute("data-open", to < 0);
		el.toggleAttribute("data-lead", to > 0);
		el.toggleAttribute("data-ready", to >= LEAD);
		el.style.setProperty("--slide-by", `${to}px`);
	};
	const shut = () => {
		slide(0, true);
		if (close === shut) close = null;
	};
	const openMenu = (x: number, y: number) => {
		window.clearTimeout(press.current);
		if (moved.current) return;
		moved.current = true;
		drag.current = null;
		const anchor = at(x, y);
		const all = props.lead ? [props.lead, ...props.actions] : props.actions;
		const groups = [all.filter((a) => !a.danger), all.filter((a) => a.danger)];
		show(
			<Menu
				anchor={anchor}
				label={props.label}
				groups={groups
					.filter((group) => group.length)
					.map((group) =>
						group.map((action) => ({
							...action,
							run: () => action.run(anchor),
						})),
					)}
			/>,
		);
	};

	const onDown = (e: PointerEvent) => {
		moved.current = false;
		if (offset.current === 0 && close) {
			// The first touch elsewhere only closes the open row.
			close();
			close = null;
			moved.current = true;
			return;
		}
		if (e.button !== 0) return;
		const { clientX: x, clientY: y } = e;
		drag.current = { x, y, from: offset.current, on: false };
		window.clearTimeout(press.current);
		if (e.pointerType !== "mouse" && offset.current === 0)
			press.current = window.setTimeout(() => openMenu(x, y), LONG_PRESS_MS);
	};
	const onMove = (e: PointerEvent<HTMLButtonElement>) => {
		const now = drag.current;
		if (!now) return;
		const dx = e.clientX - now.x;
		const dy = e.clientY - now.y;
		if (!now.on) {
			if (Math.hypot(dx, dy) > SLOP) window.clearTimeout(press.current);
			if (Math.abs(dx) < SLOP || Math.abs(dx) < Math.abs(dy)) return;
			// A list scrolls up and down; in a grid that is all there is.
			if (props.tile) return;
			now.on = true;
			moved.current = true;
			e.currentTarget.setPointerCapture(e.pointerId);
		}
		const leads = props.lead && !(edgeSwipeBack && now.x < EDGE);
		const to = leads ? now.from + dx : Math.min(0, now.from + dx);
		slide(
			to < -full
				? -full + (to + full) / 4
				: to > LEAD
					? LEAD + (to - LEAD) / 4
					: to,
			false,
		);
	};
	const onUp = (e: PointerEvent) => {
		window.clearTimeout(press.current);
		const now = drag.current;
		drag.current = null;
		if (!now?.on) return;
		if (offset.current > 0) {
			const pulled = offset.current >= LEAD && e.type === "pointerup";
			shut();
			if (pulled) props.lead?.run(at(e.clientX, e.clientY));
			return;
		}
		if (offset.current > (now.from < 0 ? -full * 0.75 : -full * 0.35))
			return shut();
		slide(-full, true);
		close = shut;
	};
	const onContextMenu = (e: MouseEvent) => {
		e.preventDefault();
		// The menu key has no place of its own.
		const box = e.currentTarget.getBoundingClientRect();
		openMenu(e.clientX || box.left + 24, e.clientY || box.top + box.height / 2);
	};

	return (
		<div ref={row} className={props.tile ? "ui-swipe ui-tile" : "ui-swipe"}>
			{props.lead?.icon ? (
				<div className="ui-swipe-lead" aria-hidden="true">
					{drawIcon(props.lead.icon, 22)}
				</div>
			) : null}
			<div className="ui-swipe-actions">
				{props.actions.map((action) => (
					<button
						key={action.label}
						type="button"
						tabIndex={-1}
						className={action.danger ? "ui-danger" : undefined}
						onClick={(e) => {
							const { rect } = from(e.currentTarget);
							shut();
							action.run({ rect });
						}}
					>
						{action.icon ? drawIcon(action.icon, 20) : null}
						{action.short}
					</button>
				))}
			</div>
			<button
				type="button"
				className={props.tile ? "ui-tile-body" : "ui-row"}
				aria-current={props.current || undefined}
				onPointerDown={onDown}
				onPointerMove={onMove}
				onPointerUp={onUp}
				onPointerCancel={onUp}
				onContextMenu={onContextMenu}
				onClick={() => {
					if (moved.current) return;
					if (offset.current < 0) return shut();
					props.onClick();
				}}
			>
				{props.children}
			</button>
		</div>
	);
}
