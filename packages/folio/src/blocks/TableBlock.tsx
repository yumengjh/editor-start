import {
	type KeyboardEvent,
	memo,
	type ReactNode,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { copyText } from "../dom/copyText";
import type { PastePayload } from "../dom/paste";
import { caretOnFirstLine, caretOnLastLine } from "../dom/selection";
import { lengthOf, textOf } from "../model/inline";
import { createBlock } from "../model/schema";
import {
	type CellBox,
	commonFill,
	countCells,
	fillCells,
	insertColumn,
	insertRow,
	mergeCells,
	pasteCells,
	removeColumns,
	splitCells,
	type TableBorders,
	type TableOption,
	tableLayout,
	toggleTableOption,
	withBorders,
	removeRows as withoutRows,
} from "../model/table";
import type { Run } from "../model/types";
import { focusSibling } from "../store/commands";
import { CellGrips } from "../ui/CellGrips";
import { useRuntime, useStore, useT } from "../ui/context";
import { keepFocus, MenuItem } from "../ui/Dropdown";
import {
	type Anchor,
	floatingPortal,
	useDismiss,
	useFloating,
} from "../ui/floating";
import { Icons } from "../ui/icons";
import {
	type ChangeInfo,
	type RichApi,
	RichText,
	type RichTextHandle,
} from "../ui/RichText";
import { CellFillMenu, CellFills, TableOptionsMenu } from "../ui/TableMenus";
import type { BlockViewProps } from "./registry";
import { type Align, openBorders, type TableProps } from "./schemas";

type Pos = [number, number];
/** A rectangular cell range: anchor cell and focus cell. */
interface Range {
	a: Pos;
	b: Pos;
}

const box = (r: Range): CellBox => ({
	r0: Math.min(r.a[0], r.b[0]),
	r1: Math.max(r.a[0], r.b[0]),
	c0: Math.min(r.a[1], r.b[1]),
	c1: Math.max(r.a[1], r.b[1]),
});
const single = (r: Range | null) =>
	!r || (r.a[0] === r.b[0] && r.a[1] === r.b[1]);
const within = (b: CellBox | null, row: number, col: number) =>
	Boolean(b && row >= b.r0 && row <= b.r1 && col >= b.c0 && col <= b.c1);
const sameBox = (a: CellBox, b: CellBox) =>
	a.r0 === b.r0 && a.r1 === b.r1 && a.c0 === b.c0 && a.c1 === b.c1;
const cellAt = (el: EventTarget | null): Pos | null => {
	const td = (el as HTMLElement | null)?.closest?.<HTMLElement>("[data-cell]");
	if (!td?.dataset.cell) return null;
	const [r, c] = td.dataset.cell.split(":").map(Number);
	return [r, c];
};

/** Table actions on the active cell, for the keyboard toolbar. */
export interface TableCommands {
	addRow(above?: boolean): void;
	addCol(left?: boolean): void;
	/** Align the active column. */
	align(value: "left" | "center" | "right"): void;
	/** The active column's alignment. */
	current: "left" | "center" | "right" | null;
	removeRow(): void;
	removeCol(): void;
	removeTable(): void;
	/** How many cells show in what was chosen, and its rows and columns. */
	cells: number;
	rows: number;
	cols: number;
	copy(): void;
	clear(): void;
	/** One cell out of several that are chosen. */
	merge?(): void;
	/** The background of the active cell. */
	fill: string | undefined;
	setFill(color: string | undefined): void;
	/** One cell out of the active one and its neighbour; undefined at the edge. */
	mergeRight?(): void;
	mergeDown?(): void;
	/** Only in a merged cell. */
	split?(): void;
	look: TableProps;
	toggle(option: TableOption): void;
	setBorders(borders: TableBorders): void;
}
/** By the table's element. */
export const tableCommands = new WeakMap<Element, () => TableCommands>();
/** Tells that a table was drawn with other cells chosen or another look. */
export const tableChanges = (() => {
	const listeners = new Set<() => void>();
	let version = 0;
	return {
		subscribe: (listener: () => void) => {
			listeners.add(listener);
			return () => void listeners.delete(listener);
		},
		read: () => version,
		tell: () => {
			version++;
			for (const listener of listeners) listener();
		},
	};
})();

interface CellProps {
	runs: Run[];
	row: number;
	col: number;
	header: boolean;
	align: Align;
	rowSpan: number;
	colSpan: number;
	fill: string | undefined;
	shaded: boolean;
	selected: boolean;
	readOnly: boolean;
	register(row: number, col: number, h: RichTextHandle | null): void;
	onChange(row: number, col: number, runs: Run[], info: ChangeInfo): void;
	onKey(
		row: number,
		col: number,
		e: KeyboardEvent<HTMLDivElement>,
		api: RichApi,
	): void;
	onEnter(row: number, col: number): void;
	onPaste(row: number, col: number, payload: PastePayload): boolean;
	onFocus(row: number, col: number): void;
}

const Cell = memo(function Cell(p: CellProps) {
	const Tag = p.header ? "th" : "td";
	const { row, col, register } = p;
	const setHandle = useCallback(
		(h: RichTextHandle | null) => register(row, col, h),
		[register, row, col],
	);
	return (
		<Tag
			data-cell={`${row}:${col}`}
			className={p.selected ? "selected" : undefined}
			data-shaded={p.shaded ? "" : undefined}
			rowSpan={p.rowSpan}
			colSpan={p.colSpan}
			style={
				p.align || p.fill
					? { textAlign: p.align ?? undefined, backgroundColor: p.fill }
					: undefined
			}
		>
			<RichText
				handle={setHandle}
				value={p.runs}
				readOnly={p.readOnly}
				multiline
				onChange={(runs, info) => p.onChange(row, col, runs, info)}
				onKeyDown={(e, api) => p.onKey(row, col, e, api)}
				onEnter={() => p.onEnter(row, col)}
				onPaste={(payload) => p.onPaste(row, col, payload)}
				onFocus={() => p.onFocus(row, col)}
			/>
		</Tag>
	);
});

type CellFocus = "start" | "end" | { start: number; end: number };

function TableImpl({ block, readOnly }: BlockViewProps<TableProps>) {
	const store = useStore();
	const t = useT();
	const { mac, options, uploads } = useRuntime();
	const mod = mac ? "⌘" : "Ctrl+";
	const id = block.id;
	const { rows, align } = block.props;
	const wrap = useRef<HTMLDivElement>(null);
	const handles = useRef(new Map<string, RichTextHandle>());
	const [active, setActive] = useState<Pos | null>(null);
	const [range, setRange] = useState<Range | null>(null);
	const [menu, setMenu] = useState<Anchor | null>(null);
	const pending = useRef<[number, number, CellFocus] | null>(null);
	const drag = useRef<Pos | null>(null);
	const rangeRef = useRef(range);
	rangeRef.current = range;
	const layout = useMemo(() => tableLayout(block.props), [block.props]);
	const selected = range && !single(range) ? layout.grow(box(range)) : null;

	const register = useCallback(
		(r: number, c: number, h: RichTextHandle | null) => {
			if (h) handles.current.set(`${r}:${c}`, h);
			else handles.current.delete(`${r}:${c}`);
		},
		[],
	);

	const focusCell = useCallback(
		(row: number, col: number, pos: CellFocus = "end") => {
			const current = store.get(id)?.props as TableProps | undefined;
			if (!current) return;
			// Under a merged cell that one is meant.
			const [r, c] = tableLayout(current).at(row, col);
			const h = handles.current.get(`${r}:${c}`);
			if (h) h.focus(pos);
			else pending.current = [r, c, pos];
		},
		[store, id],
	);

	useLayoutEffect(() => {
		if (!pending.current) return;
		const [r, c, pos] = pending.current;
		pending.current = null;
		handles.current.get(`${r}:${c}`)?.focus(pos);
	});

	useLayoutEffect(
		() =>
			store.registerFocus(id, (position) => {
				const current = store.get(id)?.props as TableProps | undefined;
				if (!current) return false;
				const last =
					position === "end" ||
					(typeof position === "object" &&
						"edge" in position &&
						position.edge === "bottom");
				if (typeof position === "object" && "cell" in position) {
					const { cell, start, end } = position;
					focusCell(
						Math.min(cell[0], current.rows.length - 1),
						Math.min(cell[1], current.rows[0].length - 1),
						{ start, end },
					);
				} else if (last) focusCell(current.rows.length - 1, 0, "end");
				else focusCell(0, 0, "start");
				return true;
			}),
		[store, id, focusCell],
	);

	const props = () => store.get(id)?.props as TableProps;

	const setRows = (next: Run[][][], nextAlign = props().align) =>
		store.updateProps(id, { rows: next, align: nextAlign });

	const onChange = useCallback(
		(r: number, c: number, runs: Run[], info: ChangeInfo) => {
			const current = store.get(id)?.props as TableProps;
			const next = current.rows.map((row, ri) =>
				ri === r ? row.map((cell, ci) => (ci === c ? runs : cell)) : row,
			);
			store.updateProps(
				id,
				{ rows: next },
				{ coalesce: info.step ? undefined : `cell:${id}:${r}:${c}` },
			);
			store.caret = {
				blockId: id,
				position: { cell: [r, c], start: info.caret, end: info.caret },
			};
		},
		[store, id],
	);

	/** A pasted table fills the cells from here on; files go below the table. */
	const onPaste = useCallback(
		(r: number, c: number, payload: PastePayload) => {
			if (payload.kind === "files") {
				uploads.insertAfter(id, payload.files);
				return true;
			}
			if (payload.kind !== "blocks") return false;
			// Filling other cells takes more than a guess.
			const [pasted, ...others] = payload.plain ?? payload.blocks;
			if (others.length) return false;
			const current = store.get(id)?.props as TableProps | undefined;
			if (pasted.type !== "table" || !current) return false;
			store.updateProps(
				id,
				pasteCells(current, r, c, pasted.props as TableProps),
			);
			return true;
		},
		[store, id, uploads],
	);

	/* ----------------------------- range helpers ----------------------------- */

	/** The rows/cols the next command applies to: the range, else the active cell. */
	const targetBox = () => {
		const r = rangeRef.current ?? (active ? { a: active, b: active } : null);
		return r ? layout.grow(box(r)) : null;
	};

	const clearRange = useCallback(() => setRange(null), []);

	/** Show a multi-cell range: drop the caret so typing doesn't edit one cell. */
	const showRange = useCallback((next: Range) => {
		setRange(next);
		if (single(next)) return;
		window.getSelection()?.removeAllRanges();
		wrap.current?.focus({ preventScroll: true });
	}, []);

	/* ------------------------------- commands -------------------------------- */

	const addRow = (at: number) => {
		store.updateProps(id, insertRow(props(), at));
		clearRange();
		focusCell(at, active?.[1] ?? 0, "start");
	};

	const addCol = (at: number) => {
		store.updateProps(id, insertColumn(props(), at));
		clearRange();
		focusCell(active?.[0] ?? 0, at, "start");
	};

	const removeRows = (r0: number, r1: number) => {
		const p = props();
		clearRange();
		if (r1 - r0 + 1 >= p.rows.length) return removeTable();
		store.updateProps(id, withoutRows(p, r0, r1));
		focusCell(Math.max(0, r0 - 1), active?.[1] ?? 0);
	};

	const removeCols = (c0: number, c1: number) => {
		const p = props();
		clearRange();
		if (c1 - c0 + 1 >= p.align.length) return removeTable();
		store.updateProps(id, removeColumns(p, c0, c1));
		focusCell(active?.[0] ?? 0, Math.max(0, c0 - 1));
	};

	function removeTable() {
		const index = store.indexOf(id);
		const neighbour =
			store.state.blocks[index + 1] ?? store.state.blocks[index - 1];
		store.remove([id]);
		if (neighbour) store.focus(neighbour.id, "start");
	}

	const setAlign = (c0: number, c1: number, a: Align) => {
		const p = props();
		const allSame = p.align.slice(c0, c1 + 1).every((x) => x === a);
		setRows(
			p.rows,
			p.align.map((x, i) => (i >= c0 && i <= c1 ? (allSame ? null : a) : x)),
		);
	};

	/** After its cells were merged or split the caret is in the first. */
	const reshape = (b: CellBox, change: Partial<TableProps>) => {
		store.updateProps(id, change);
		clearRange();
		setActive([b.r0, b.c0]);
		// Once it has its new text, or the caret is behind the old one.
		pending.current = [b.r0, b.c0, "end"];
	};
	const merge = (b: CellBox) =>
		reshape(tableLayout(props()).grow(b), mergeCells(props(), b));
	const split = (b: CellBox) => reshape(b, splitCells(props(), b));
	const setFill = (b: CellBox, color: string | undefined) =>
		store.updateProps(id, fillCells(props(), b, color));
	const toggleOption = (name: TableOption) =>
		store.updateProps(id, toggleTableOption(props(), name));

	const setBorders = (borders: TableBorders) =>
		store.updateProps(id, withBorders(borders));

	const clearCells = (b = targetBox()) => {
		if (!b) return;
		const p = props();
		setRows(
			p.rows.map((row, r) =>
				row.map((cell, c) =>
					r >= b.r0 && r <= b.r1 && c >= b.c0 && c <= b.c1 ? [] : cell,
				),
			),
		);
	};

	const selectedRef = useRef(selected);
	selectedRef.current = selected;
	const clearRef = useRef(clearCells);
	clearRef.current = clearCells;
	// Phone keyboards may tell of what they do only here. Deleting empties the
	// chosen cells; anything else is typed where the caret is.
	useEffect(() => {
		const element = wrap.current;
		const onInput = (e: InputEvent) => {
			if (!selectedRef.current) return;
			if (!e.inputType.startsWith("delete")) return setRange(null);
			e.preventDefault();
			e.stopPropagation();
			clearRef.current(selectedRef.current);
		};
		element?.addEventListener("beforeinput", onInput, true);
		return () => element?.removeEventListener("beforeinput", onInput, true);
	}, []);

	/** Copy the range as tab-separated text (pastes into spreadsheets). */
	const copyCells = (b = targetBox()) => {
		if (!b) return;
		const text = props()
			.rows.slice(b.r0, b.r1 + 1)
			.map((row) =>
				row
					.slice(b.c0, b.c1 + 1)
					.map((cell) => textOf(cell).replace(/\s+/g, " "))
					.join("\t"),
			)
			.join("\n");
		void copyText(text);
	};

	/* --------------------------- pointer selection --------------------------- */

	const onMouseDown = (e: React.MouseEvent) => {
		const pos = cellAt(e.target);
		if (!pos) return;
		// Right-click inside the range keeps it (and the focus) for the menu.
		if (e.button === 2 && within(selected, pos[0], pos[1])) e.preventDefault();
		if (e.button !== 0) return;
		if (e.shiftKey && active) {
			e.preventDefault();
			showRange({ a: active, b: pos });
			return;
		}
		drag.current = pos;
		if (rangeRef.current) setRange(null);
	};

	const onMouseOver = (e: React.MouseEvent) => {
		const start = drag.current;
		if (!start || !(e.buttons & 1)) return;
		const pos = cellAt(e.target);
		if (!pos) return;
		if (pos[0] === start[0] && pos[1] === start[1]) {
			if (rangeRef.current) {
				setRange(null);
				focusCell(start[0], start[1]);
			}
			return;
		}
		e.preventDefault();
		showRange({ a: start, b: pos });
	};

	useEffect(() => {
		const up = () => {
			drag.current = null;
		};
		document.addEventListener("mouseup", up);
		return () => document.removeEventListener("mouseup", up);
	}, []);

	const onContextMenu = (e: React.MouseEvent) => {
		if (readOnly) return;
		// A long press selects a word and brings up the phone's own menu.
		if ((e.nativeEvent as PointerEvent).pointerType === "touch") return;
		const pos = cellAt(e.target);
		if (!pos) return;
		e.preventDefault();
		if (!within(selected, pos[0], pos[1])) {
			setRange(null);
			if (!active || active[0] !== pos[0] || active[1] !== pos[1]) {
				setActive(pos);
				focusCell(pos[0], pos[1]);
			}
		}
		setMenu({ left: e.clientX, top: e.clientY, bottom: e.clientY });
	};

	/** Keys while a multi-cell range is shown (the wrapper has focus). */
	const onRangeKey = (e: KeyboardEvent<HTMLDivElement>) => {
		const r = rangeRef.current;
		if (!r || single(r) || e.target !== wrap.current) return;
		const cmd = e.metaKey || e.ctrlKey;
		if (e.key === "Escape") {
			e.preventDefault();
			setRange(null);
			focusCell(r.b[0], r.b[1]);
		} else if ((e.key === "Backspace" || e.key === "Delete") && !readOnly) {
			e.preventDefault();
			e.stopPropagation();
			clearCells(box(r));
		} else if (cmd && e.key.toLowerCase() === "c") {
			e.preventDefault();
			copyCells(box(r));
		} else if (cmd && e.key.toLowerCase() === "a") {
			e.preventDefault();
			e.stopPropagation();
			const p = props();
			showRange({ a: [0, 0], b: [p.rows.length - 1, p.align.length - 1] });
		} else if (e.key.startsWith("Arrow") && e.shiftKey) {
			e.preventDefault();
			const p = props();
			const [dr, dc] = {
				ArrowUp: [-1, 0],
				ArrowDown: [1, 0],
				ArrowLeft: [0, -1],
				ArrowRight: [0, 1],
			}[e.key as "ArrowUp"] ?? [0, 0];
			const before = layout.grow(box(r));
			let [row, col] = r.b;
			// Out of a merged cell in one step.
			do {
				row += dr;
				col += dc;
				if (!p.rows[row] || col < 0 || col >= p.align.length) return;
			} while (sameBox(layout.grow(box({ a: r.a, b: [row, col] })), before));
			showRange({ a: r.a, b: [row, col] });
		} else if (e.key.startsWith("Arrow")) {
			e.preventDefault();
			setRange(null);
			focusCell(r.b[0], r.b[1]);
		}
		e.stopPropagation();
	};

	/* ------------------------------- keyboard -------------------------------- */

	// biome-ignore lint/correctness/useExhaustiveDependencies: exitBelow only reads the store, which is stable
	const onKey = useCallback(
		(r: number, c: number, e: KeyboardEvent<HTMLDivElement>, api: RichApi) => {
			// Chosen by a finger, with the caret still in one of them.
			if (selectedRef.current) {
				if (e.key === "Backspace" || e.key === "Delete") {
					e.preventDefault();
					clearRef.current(selectedRef.current);
					return;
				}
				if (e.key === "Escape") {
					e.preventDefault();
					setRange(null);
					return;
				}
			}
			const p = store.get(id)?.props as TableProps;
			const rowsN = p.rows.length;
			const colsN = p.align.length;
			const sel = api.offsets();
			const len = lengthOf(api.runs());
			const { covered, span } = tableLayout(p);
			// The next cell down and to the right is behind all of a merged one.
			const below = r + span(r, c).rows;
			const right = c + span(r, c).cols;
			// Shift+Arrow at the cell edge starts a cell range.
			if (e.shiftKey && e.key.startsWith("Arrow") && sel) {
				const atStart = sel.start === 0 && sel.end === 0;
				const atEnd = sel.start === len && sel.end === len;
				const whole = sel.start === 0 && sel.end === len;
				const step: Record<string, Pos> = {
					ArrowUp: [-1, 0],
					ArrowDown: [1, 0],
					ArrowLeft: [0, -1],
					ArrowRight: [0, 1],
				};
				const [dr, dc] = step[e.key];
				const edge =
					whole ||
					(dr < 0 && caretOnFirstLine(api.el) && atStart) ||
					(dr > 0 && caretOnLastLine(api.el) && atEnd) ||
					(dc < 0 && atStart) ||
					(dc > 0 && atEnd);
				const nr = dr > 0 ? below : r + dr;
				const nc = dc > 0 ? right : c + dc;
				if (edge && nr >= 0 && nr < rowsN && nc >= 0 && nc < colsN) {
					e.preventDefault();
					showRange({ a: [r, c], b: [nr, nc] });
					return;
				}
			}
			if (e.key === "Tab") {
				e.preventDefault();
				let nr = r;
				let nc = c;
				do {
					nc += e.shiftKey ? -1 : 1;
					if (nc >= colsN) {
						nc = 0;
						nr++;
					}
					if (nc < 0) {
						nc = colsN - 1;
						nr--;
					}
				} while (nr >= 0 && nr < rowsN && covered(nr, nc));
				if (nr < 0) return;
				if (nr >= rowsN) store.updateProps(id, insertRow(p, rowsN));
				focusCell(nr, nc, "end");
				return;
			}
			if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
				e.preventDefault();
				exitBelow();
				return;
			}
			if (e.key === "ArrowUp" && !e.shiftKey && caretOnFirstLine(api.el)) {
				e.preventDefault();
				if (r > 0) focusCell(r - 1, c, "end");
				else focusSibling(store, id, -1);
				return;
			}
			if (e.key === "ArrowDown" && !e.shiftKey && caretOnLastLine(api.el)) {
				e.preventDefault();
				if (below < rowsN) focusCell(below, c, "end");
				else exitBelow();
				return;
			}
			if (
				e.key === "ArrowLeft" &&
				!e.shiftKey &&
				sel &&
				sel.start === 0 &&
				sel.end === 0 &&
				c > 0
			) {
				e.preventDefault();
				focusCell(r, c - 1, "end");
				return;
			}
			if (
				e.key === "ArrowRight" &&
				!e.shiftKey &&
				sel &&
				sel.start === len &&
				sel.end === len &&
				right < colsN
			) {
				e.preventDefault();
				focusCell(r, right, "start");
				return;
			}
			// Select-all inside a cell, then again for the whole table.
			if (
				(e.metaKey || e.ctrlKey) &&
				e.key.toLowerCase() === "a" &&
				sel &&
				sel.start === 0 &&
				sel.end === len
			) {
				e.preventDefault();
				showRange({ a: [0, 0], b: [rowsN - 1, colsN - 1] });
				return;
			}
			if (e.key === "Escape") {
				e.preventDefault();
				api.el.blur();
				store.select([id]);
			}
		},
		[store, id, focusCell, showRange],
	);

	function exitBelow() {
		const index = store.indexOf(id);
		const next = store.state.blocks[index + 1];
		if (next) return store.focus(next.id, "start");
		const fresh = createBlock("paragraph");
		store.insertAfter(id, [fresh], {
			focus: { blockId: fresh.id, position: "start" },
		});
	}

	// biome-ignore lint/correctness/useExhaustiveDependencies: exitBelow only reads the store, which is stable
	const onEnter = useCallback(
		(r: number, c: number) => {
			const p = store.get(id)?.props as TableProps;
			const below = r + tableLayout(p).span(r, c).rows;
			if (below < p.rows.length) focusCell(below, c, "end");
			else exitBelow();
		},
		[store, id, focusCell],
	);

	const onCellFocus = useCallback(
		(r: number, c: number) => {
			setActive([r, c]);
			store.setActive(id);
			store.clearSelection();
		},
		[store, id],
	);

	const b = targetBox();
	const nRows = b ? b.r1 - b.r0 + 1 : 1;
	const nCols = b ? b.c1 - b.c0 + 1 : 1;
	const colAlign = b ? align[b.c0] : null;
	const fill = b ? commonFill(layout, b) : undefined;
	// One cell, merged or not, has nothing to be merged with.
	const spanned = b ? layout.span(b.r0, b.c0) : { rows: 1, cols: 1 };
	const canMerge = spanned.rows !== nRows || spanned.cols !== nCols;
	const canSplit =
		b !== null && layout.merges.some((area) => within(b, area.row, area.col));
	const showTools =
		!readOnly &&
		!options.keyboardToolbar &&
		(active || (range && !single(range)));
	useLayoutEffect(() => {
		const element = wrap.current;
		if (!element || !b) return;
		const at = box(
			range ?? { a: active ?? [b.r0, b.c0], b: active ?? [b.r0, b.c0] },
		);
		// The toolbar can ask before this has drawn the last change: from the
		// table as it is now, not as it was drawn.
		tableCommands.set(element, () => {
			const p = props();
			const now = tableLayout(p);
			const b = now.grow(at);
			return {
				addRow: (above) => addRow(above ? b.r0 : b.r1 + 1),
				addCol: (left) => addCol(left ? b.c0 : b.c1 + 1),
				align: (value) => setAlign(b.c0, b.c1, value),
				current: p.align[b.c0] ?? null,
				removeRow: () => removeRows(b.r0, b.r1),
				removeCol: () => removeCols(b.c0, b.c1),
				removeTable,
				cells: countCells(now, b),
				rows: b.r1 - b.r0 + 1,
				cols: b.c1 - b.c0 + 1,
				copy: () => copyCells(b),
				clear: () => clearCells(b),
				merge: countCells(now, b) > 1 ? () => merge(b) : undefined,
				fill: commonFill(now, b),
				setFill: (color) => setFill(b, color),
				mergeRight:
					b.c1 + 1 < p.align.length
						? () => merge({ ...b, c1: b.c1 + 1 })
						: undefined,
				mergeDown:
					b.r1 + 1 < p.rows.length
						? () => merge({ ...b, r1: b.r1 + 1 })
						: undefined,
				split: now.merges.some((area) => within(b, area.row, area.col))
					? () => split(b)
					: undefined,
				look: p,
				toggle: toggleOption,
				setBorders,
			};
		});
		return () => {
			tableCommands.delete(element);
		};
	});
	// biome-ignore lint/correctness/useExhaustiveDependencies: told after what the commands read has changed
	useLayoutEffect(() => tableChanges.tell(), [block.props, range, active]);

	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: keyboard is handled by the cell editors and onRangeKey
		// biome-ignore lint/a11y/useKeyWithMouseEvents: drag-selecting cells; Shift+Arrow is the keyboard path
		<div
			ref={wrap}
			data-guides={readOnly ? undefined : ""}
			className={`fo-table-block${range && !single(range) ? " ranging" : ""}`}
			tabIndex={-1}
			data-interactive=""
			onKeyDown={onRangeKey}
			onMouseDown={onMouseDown}
			onMouseOver={onMouseOver}
			onContextMenu={onContextMenu}
			onBlur={(e) => {
				if (e.currentTarget.contains(e.relatedTarget as Node)) return;
				if (menu) return;
				const leave = () => {
					setActive(null);
					setRange(null);
				};
				if (!options.keyboardToolbar) return leave();
				// Its panels take the keyboard away by giving the cell the focus
				// again: what is chosen stays.
				const element = e.currentTarget;
				window.setTimeout(() => {
					if (!element.contains(document.activeElement)) leave();
				});
			}}
		>
			{showTools && b ? (
				// biome-ignore lint/a11y/noStaticElementInteractions: toolbar keeps the cell focus
				<div
					className="fo-table-tools"
					contentEditable={false}
					onMouseDown={keepFocus}
				>
					<ToolBtn label={t("table.rowAbove")} onClick={() => addRow(b.r0)}>
						<Icons.RowAbove size={16} />
					</ToolBtn>
					<ToolBtn label={t("table.rowBelow")} onClick={() => addRow(b.r1 + 1)}>
						<Icons.RowBelow size={16} />
					</ToolBtn>
					<ToolBtn label={t("table.colLeft")} onClick={() => addCol(b.c0)}>
						<Icons.ColLeft size={16} />
					</ToolBtn>
					<ToolBtn label={t("table.colRight")} onClick={() => addCol(b.c1 + 1)}>
						<Icons.ColRight size={16} />
					</ToolBtn>
					<span className="fo-sep" />
					{(["left", "center", "right"] as const).map((a) => (
						<ToolBtn
							key={a}
							label={t(`table.align_${a}`)}
							on={colAlign === a}
							onClick={() => setAlign(b.c0, b.c1, a)}
						>
							{a === "left" ? (
								<Icons.AlignLeft size={16} />
							) : a === "center" ? (
								<Icons.AlignCenter size={16} />
							) : (
								<Icons.AlignRight size={16} />
							)}
						</ToolBtn>
					))}
					<span className="fo-sep" />
					<CellFillMenu current={fill} onPick={(color) => setFill(b, color)} />
					{canSplit && !canMerge ? (
						<ToolBtn label={t("table.split")} onClick={() => split(b)}>
							<Icons.SplitCells size={16} />
						</ToolBtn>
					) : (
						<ToolBtn
							label={t("table.merge")}
							disabled={!canMerge}
							onClick={() => merge(b)}
						>
							<Icons.MergeCells size={16} />
						</ToolBtn>
					)}
					<TableOptionsMenu
						look={block.props}
						onToggle={toggleOption}
						onBorders={setBorders}
					/>
					<span className="fo-sep" />
					<ToolBtn
						label={
							nRows > 1 ? t("table.delRows", { n: nRows }) : t("table.delRow")
						}
						onClick={() => removeRows(b.r0, b.r1)}
					>
						<Icons.RowDelete size={16} />
					</ToolBtn>
					<ToolBtn
						label={
							nCols > 1 ? t("table.delCols", { n: nCols }) : t("table.delCol")
						}
						onClick={() => removeCols(b.c0, b.c1)}
					>
						<Icons.ColDelete size={16} />
					</ToolBtn>
					<ToolBtn label={t("table.delTable")} danger onClick={removeTable}>
						<Icons.Trash size={16} />
					</ToolBtn>
				</div>
			) : null}
			{b && !readOnly ? (
				<CellGrips
					wrap={wrap}
					box={b}
					several={canMerge}
					cornerOf={layout.at}
					onDrag={(anchor, to) => {
						const now = rangeRef.current;
						if (
							now &&
							String(now.a) === String(anchor) &&
							String(now.b) === String(to)
						)
							return;
						setRange({ a: anchor, b: to });
					}}
					onEnd={() => {
						const now = rangeRef.current;
						if (!now) return;
						const chosen = layout.grow(box(now));
						// The caret is in one of the cells, where typing goes on.
						if (!active || !within(chosen, active[0], active[1]))
							focusCell(chosen.r0, chosen.c0);
						if (single(now)) setRange(null);
					}}
				/>
			) : null}
			<div className="fo-table-scroll">
				<table data-open={openBorders(block.props)}>
					<tbody>
						{rows.map((row, r) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: rows are positional
							<tr key={r} className={r === 0 ? "head" : undefined}>
								{row.map((cell, c) =>
									layout.covered(r, c) ? null : (
										<Cell
											// biome-ignore lint/suspicious/noArrayIndexKey: cells are positional
											key={c}
											runs={cell}
											row={r}
											col={c}
											header={r === 0}
											align={align[c] ?? null}
											rowSpan={layout.span(r, c).rows}
											colSpan={layout.span(r, c).cols}
											fill={layout.fill(r, c)}
											shaded={layout.shaded(r, c)}
											selected={within(selected, r, c)}
											readOnly={readOnly}
											register={register}
											onChange={onChange}
											onKey={onKey}
											onEnter={onEnter}
											onPaste={onPaste}
											onFocus={onCellFocus}
										/>
									),
								)}
							</tr>
						))}
					</tbody>
				</table>
			</div>
			{menu && b ? (
				<TableMenu
					anchor={menu}
					onClose={() => setMenu(null)}
					restore={() => {
						if (!rangeRef.current || single(rangeRef.current)) {
							if (active) focusCell(active[0], active[1]);
						} else wrap.current?.focus({ preventScroll: true });
					}}
				>
					{(close) => (
						<>
							<MenuItem
								icon={<Icons.Copy size={16} />}
								label={t("table.copyCells")}
								hint={<kbd>{mod}C</kbd>}
								onClick={close(() => copyCells(b))}
							/>
							<MenuItem
								icon={<Icons.Eraser size={16} />}
								label={t("table.clearCells")}
								onClick={close(() => clearCells(b))}
							/>
							{canMerge ? (
								<MenuItem
									icon={<Icons.MergeCells size={16} />}
									label={t("table.merge")}
									onClick={close(() => merge(b), false)}
								/>
							) : null}
							{canSplit ? (
								<MenuItem
									icon={<Icons.SplitCells size={16} />}
									label={t("table.split")}
									onClick={close(() => split(b), false)}
								/>
							) : null}
							<CellFills
								current={fill}
								onPick={(color) => close(() => setFill(b, color))()}
							/>
							<div className="fo-menu-sep" />
							<MenuItem
								icon={<Icons.RowAbove size={16} />}
								label={t("table.rowAbove")}
								onClick={close(() => addRow(b.r0))}
							/>
							<MenuItem
								icon={<Icons.RowBelow size={16} />}
								label={t("table.rowBelow")}
								onClick={close(() => addRow(b.r1 + 1))}
							/>
							<MenuItem
								icon={<Icons.ColLeft size={16} />}
								label={t("table.colLeft")}
								onClick={close(() => addCol(b.c0))}
							/>
							<MenuItem
								icon={<Icons.ColRight size={16} />}
								label={t("table.colRight")}
								onClick={close(() => addCol(b.c1 + 1))}
							/>
							<div className="fo-menu-sep" />
							<div className="fo-menu-row">
								<span className="fo-menu-row-label">{t("table.align")}</span>
								{(["left", "center", "right"] as const).map((a) => (
									<ToolBtn
										key={a}
										label={t(`table.align_${a}`)}
										on={colAlign === a}
										onClick={close(() => setAlign(b.c0, b.c1, a))}
									>
										{a === "left" ? (
											<Icons.AlignLeft size={16} />
										) : a === "center" ? (
											<Icons.AlignCenter size={16} />
										) : (
											<Icons.AlignRight size={16} />
										)}
									</ToolBtn>
								))}
							</div>
							<MenuItem
								icon={<Icons.Table size={16} />}
								label={t("table.selectAll")}
								hint={<kbd>{mod}A</kbd>}
								onClick={close(() => {
									const p = props();
									showRange({
										a: [0, 0],
										b: [p.rows.length - 1, p.align.length - 1],
									});
								}, false)}
							/>
							<div className="fo-menu-sep" />
							<MenuItem
								icon={<Icons.RowDelete size={16} />}
								label={
									nRows > 1
										? t("table.delRows", { n: nRows })
										: t("table.delRow")
								}
								danger
								onClick={close(() => removeRows(b.r0, b.r1), false)}
							/>
							<MenuItem
								icon={<Icons.ColDelete size={16} />}
								label={
									nCols > 1
										? t("table.delCols", { n: nCols })
										: t("table.delCol")
								}
								danger
								onClick={close(() => removeCols(b.c0, b.c1), false)}
							/>
							<MenuItem
								icon={<Icons.Trash size={16} />}
								label={t("table.delTable")}
								danger
								onClick={close(removeTable, false)}
							/>
						</>
					)}
				</TableMenu>
			) : null}
		</div>
	);
}

function ToolBtn(props: {
	label: string;
	on?: boolean;
	danger?: boolean;
	disabled?: boolean;
	onClick(): void;
	children: ReactNode;
}) {
	return (
		<button
			type="button"
			disabled={props.disabled}
			className={`fo-icon-btn sm${props.on ? " on" : ""}${props.danger ? " danger" : ""}`}
			title={props.label}
			aria-label={props.label}
			onMouseDown={keepFocus}
			onClick={props.onClick}
		>
			{props.children}
		</button>
	);
}

/** Right-click menu, rendered in the instance layer at the pointer. */
function TableMenu({
	anchor,
	onClose,
	restore,
	children,
}: {
	anchor: Anchor;
	onClose(): void;
	restore(): void;
	/** `close(fn, refocus = true)` wraps an action: closes the menu, runs it, optionally refocuses the table. */
	children(close: (fn: () => void, refocus?: boolean) => () => void): ReactNode;
}) {
	const { layer } = useRuntime();
	const panel = useRef<HTMLDivElement>(null);
	useDismiss(panel, onClose, true);
	const pos = useFloating(panel, anchor, { offset: 2 });
	const close =
		(fn: () => void, refocus = true) =>
		() => {
			onClose();
			fn();
			if (refocus) restore();
		};
	return floatingPortal(
		panel,
		<div
			ref={panel}
			className="fo-floating fo-menu fo-table-ctx"
			role="menu"
			style={pos ? { left: pos.left, top: pos.top } : { visibility: "hidden" }}
			onMouseDown={keepFocus}
			onContextMenu={(e) => e.preventDefault()}
		>
			{children(close)}
		</div>,
		layer,
	);
}

export const TableBlock = memo(TableImpl);
