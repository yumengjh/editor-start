import { useState } from "react";
import { useRuntime } from "./context";

const MIN_COLS = 10;
const MIN_ROWS = 8;
const MAX = 20;

/** Hover a grid to choose the table size (rows include the header row); it grows as you go. */
export function TableSizePicker({
	onPick,
}: {
	onPick(rows: number, cols: number): void;
}) {
	const { t } = useRuntime();
	const [size, setSize] = useState<[number, number]>([0, 0]);
	const [rows, cols] = size;
	// The grid grows one step past the hovered cell, up to 20 × 20.
	const COLS = Math.min(MAX, Math.max(MIN_COLS, cols + 1));
	const ROWS = Math.min(MAX, Math.max(MIN_ROWS, rows + 1));
	return (
		<div className="fo-table-picker">
			<div className="fo-table-picker-label">
				{rows && cols
					? t("toolbar.tableSize", { rows, cols })
					: t("toolbar.insertTable")}
			</div>
			{/* biome-ignore lint/a11y/noStaticElementInteractions: pointer grid; the menu item below is the keyboard path */}
			<div
				className="fo-table-picker-grid"
				style={{ gridTemplateColumns: `repeat(${COLS}, 1fr)` }}
				onMouseLeave={() => setSize([0, 0])}
			>
				{Array.from({ length: ROWS * COLS }, (_, i) => {
					const r = Math.floor(i / COLS) + 1;
					const c = (i % COLS) + 1;
					return (
						<button
							key={`${r}-${c}`}
							type="button"
							tabIndex={-1}
							aria-label={t("toolbar.tableSize", { rows: r, cols: c })}
							className={r <= rows && c <= cols ? "on" : ""}
							onMouseEnter={() => setSize([r, c])}
							onMouseDown={(e) => e.preventDefault()}
							onClick={() => onPick(r < 2 ? 2 : r, c)}
						/>
					);
				})}
			</div>
		</div>
	);
}
