import {
	type KeyboardEvent,
	memo,
	type ReactNode,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import type { PastePayload } from "../dom/paste";
import { caretOnFirstLine, caretOnLastLine } from "../dom/selection";
import { lengthOf, textOf } from "../model/inline";
import { createBlock } from "../model/schema";
import type { Run } from "../model/types";
import { focusSibling } from "../store/commands";
import { useRuntime, useStore, useT } from "../ui/context";
import { keepFocus, MenuItem } from "../ui/Dropdown";
import { type Anchor, useDismiss, useFloating } from "../ui/floating";
import { Icons } from "../ui/icons";
import {
	type ChangeInfo,
	type RichApi,
	RichText,
	type RichTextHandle,
} from "../ui/RichText";
import type { BlockViewProps } from "./registry";
import type { Align, TableProps } from "./schemas";

type Pos = [number, number];
/** A rectangular cell range: anchor cell and focus cell. */
interface Range {
	a: Pos;
	b: Pos;
}

const box = (r: Range) => ({
	r0: Math.min(r.a[0], r.b[0]),
	r1: Math.max(r.a[0], r.b[0]),
	c0: Math.min(r.a[1], r.b[1]),
	c1: Math.max(r.a[1], r.b[1]),
});
const single = (r: Range | null) =>
	!r || (r.a[0] === r.b[0] && r.a[1] === r.b[1]);
const inBox = (r: Range | null, row: number, col: number) => {
	if (!r || single(r)) return false;
	const b = box(r);
	return row >= b.r0 && row <= b.r1 && col >= b.c0 && col <= b.c1;
};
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
}
/** By the table's element. */
export const tableCommands = new WeakMap<Element, () => TableCommands>();

interface CellProps {
	runs: Run[];
	row: number;
	col: number;
	header: boolean;
	align: Align;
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
			style={p.align ? { textAlign: p.align } : undefined}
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
	const pending = useRef<[number, number, "start" | "end"] | null>(null);
	const drag = useRef<Pos | null>(null);
	const rangeRef = useRef(range);
	rangeRef.current = range;

	const register = useCallback(
		(r: number, c: number, h: RichTextHandle | null) => {
			if (h) handles.current.set(`${r}:${c}`, h);
			else handles.current.delete(`${r}:${c}`);
		},
		[],
	);

	const focusCell = useCallback(
		(r: number, c: number, pos: "start" | "end" = "end") => {
			const h = handles.current.get(`${r}:${c}`);
			if (h) h.focus(pos);
			else pending.current = [r, c, pos];
		},
		[],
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
				if (last) focusCell(current.rows.length - 1, 0, "end");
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
				{ coalesce: `cell:${id}:${r}:${c}` },
			);
			store.caret = { blockId: id, position: info.caret };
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
			if (payload.kind !== "blocks" || payload.blocks.length !== 1)
				return false;
			const [pasted] = payload.blocks;
			const current = store.get(id)?.props as TableProps | undefined;
			if (pasted.type !== "table" || !current) return false;
			const cells = pasted.props.rows as Run[][][];
			const height = Math.max(current.rows.length, r + cells.length);
			const width = Math.max(
				current.align.length,
				c + Math.max(...cells.map((row) => row.length)),
			);
			store.updateProps(id, {
				rows: Array.from({ length: height }, (_, y) =>
					Array.from(
						{ length: width },
						(_, x) => cells[y - r]?.[x - c] ?? current.rows[y]?.[x] ?? [],
					),
				),
				align: Array.from(
					{ length: width },
					(_, x) => current.align[x] ?? null,
				),
			});
			return true;
		},
		[store, id, uploads],
	);

	/* ----------------------------- range helpers ----------------------------- */

	/** The rows/cols the next command applies to: the range, else the active cell. */
	const targetBox = () => {
		const r = rangeRef.current ?? (active ? { a: active, b: active } : null);
		return r ? box(r) : null;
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
		const p = props();
		const next = [...p.rows];
		next.splice(
			at,
			0,
			Array.from({ length: p.align.length }, () => []),
		);
		setRows(next);
		clearRange();
		focusCell(at, active?.[1] ?? 0, "start");
	};

	const addCol = (at: number) => {
		const p = props();
		const next = p.rows.map((row) => {
			const copy = [...row];
			copy.splice(at, 0, []);
			return copy;
		});
		const nextAlign = [...p.align];
		nextAlign.splice(at, 0, null);
		setRows(next, nextAlign);
		clearRange();
		focusCell(active?.[0] ?? 0, at, "start");
	};

	const removeRows = (r0: number, r1: number) => {
		const p = props();
		clearRange();
		if (r1 - r0 + 1 >= p.rows.length) return removeTable();
		setRows(p.rows.filter((_, i) => i < r0 || i > r1));
		focusCell(Math.max(0, r0 - 1), active?.[1] ?? 0);
	};

	const removeCols = (c0: number, c1: number) => {
		const p = props();
		clearRange();
		if (c1 - c0 + 1 >= p.align.length) return removeTable();
		const keep = (_: unknown, i: number) => i < c0 || i > c1;
		setRows(
			p.rows.map((row) => row.filter(keep)),
			p.align.filter(keep),
		);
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
		navigator.clipboard?.writeText(text).catch(() => {});
	};

	/* --------------------------- pointer selection --------------------------- */

	const onMouseDown = (e: React.MouseEvent) => {
		const pos = cellAt(e.target);
		if (!pos) return;
		// Right-click inside the range keeps it (and the focus) for the menu.
		if (e.button === 2 && inBox(rangeRef.current, pos[0], pos[1]))
			e.preventDefault();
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
		if (!inBox(rangeRef.current, pos[0], pos[1])) {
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
			const b: Pos = [
				Math.max(0, Math.min(p.rows.length - 1, r.b[0] + dr)),
				Math.max(0, Math.min(p.align.length - 1, r.b[1] + dc)),
			];
			showRange({ a: r.a, b });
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
			const p = store.get(id)?.props as TableProps;
			const rowsN = p.rows.length;
			const colsN = p.align.length;
			const sel = api.offsets();
			const len = lengthOf(api.runs());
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
				const nr = r + dr;
				const nc = c + dc;
				if (edge && nr >= 0 && nr < rowsN && nc >= 0 && nc < colsN) {
					e.preventDefault();
					showRange({ a: [r, c], b: [nr, nc] });
					return;
				}
			}
			if (e.key === "Tab") {
				e.preventDefault();
				let nr = r;
				let nc = c + (e.shiftKey ? -1 : 1);
				if (nc >= colsN) {
					nc = 0;
					nr++;
				}
				if (nc < 0) {
					nc = colsN - 1;
					nr--;
				}
				if (nr < 0) return;
				if (nr >= rowsN) {
					const next = [
						...p.rows,
						Array.from({ length: colsN }, () => [] as Run[]),
					];
					store.updateProps(id, { rows: next });
				}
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
				if (r + 1 < rowsN) focusCell(r + 1, c, "end");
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
				c + 1 < colsN
			) {
				e.preventDefault();
				focusCell(r, c + 1, "start");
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
			const { rows } = store.get(id)?.props as TableProps;
			if (r + 1 < rows.length) focusCell(r + 1, c, "end");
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
	const showTools =
		!readOnly &&
		!options.keyboardToolbar &&
		(active || (range && !single(range)));
	useLayoutEffect(() => {
		const element = wrap.current;
		if (!element || !b) return;
		tableCommands.set(element, () => ({
			addRow: (above) => addRow(above ? b.r0 : b.r1 + 1),
			addCol: (left) => addCol(left ? b.c0 : b.c1 + 1),
			align: (value) => setAlign(b.c0, b.c1, value),
			current: props().align[b.c0] ?? null,
			removeRow: () => removeRows(b.r0, b.r1),
			removeCol: () => removeCols(b.c0, b.c1),
			removeTable,
		}));
		return () => {
			tableCommands.delete(element);
		};
	});

	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: keyboard is handled by the cell editors and onRangeKey
		// biome-ignore lint/a11y/useKeyWithMouseEvents: drag-selecting cells; Shift+Arrow is the keyboard path
		<div
			ref={wrap}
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
				setActive(null);
				setRange(null);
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
			<div className="fo-table-scroll">
				<table>
					<tbody>
						{rows.map((row, r) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: rows are positional
							<tr key={r} className={r === 0 ? "head" : undefined}>
								{row.map((cell, c) => (
									<Cell
										// biome-ignore lint/suspicious/noArrayIndexKey: cells are positional
										key={c}
										runs={cell}
										row={r}
										col={c}
										header={r === 0}
										align={align[c] ?? null}
										selected={inBox(range, r, c)}
										readOnly={readOnly}
										register={register}
										onChange={onChange}
										onKey={onKey}
										onEnter={onEnter}
										onPaste={onPaste}
										onFocus={onCellFocus}
									/>
								))}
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
	onClick(): void;
	children: ReactNode;
}) {
	return (
		<button
			type="button"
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
	return createPortal(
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
