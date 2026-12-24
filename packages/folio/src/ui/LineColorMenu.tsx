import type { RefObject } from "react";
import { LINE_COLORS, type LineColor, type LineMark } from "../code/marks";
import { useRuntime } from "./context";
import { Dropdown, keepFocus } from "./Dropdown";
import { Icons } from "./icons";

/** The lines the selection in a field is on, counted from 1. */
function selectedLines(field: HTMLTextAreaElement | null): [number, number] {
	if (!field) return [1, 1];
	const { value, selectionStart: start, selectionEnd: end } = field;
	const lineAt = (offset: number) => value.slice(0, offset).split("\n").length;
	// A selection that ends before the first letter of a line is not on it.
	const last = end > start && value[end - 1] === "\n" ? end - 1 : end;
	return [lineAt(start), lineAt(last)];
}

/** Gives the lines with the selection or the caret a background. */
export function LineColorMenu({
	field,
	marks,
	onPick,
	bar = false,
	disabled,
}: {
	field: RefObject<HTMLTextAreaElement | null>;
	marks: readonly LineMark[];
	onPick(from: number, to: number, color?: LineColor): void;
	/** In the keyboard toolbar, over which it opens; the keyboard stays. */
	bar?: boolean;
	disabled?: boolean;
}) {
	const { t } = useRuntime();
	const label = t("code.highlight");
	return (
		<Dropdown
			className="fo-line-colors"
			role="dialog"
			trigger={({ ref, open, toggle }) => (
				<button
					ref={ref}
					type="button"
					className={`fo-icon-btn${bar ? "" : " sm"}${open ? " on" : ""}`}
					aria-haspopup="dialog"
					aria-expanded={open}
					title={label}
					aria-label={label}
					disabled={disabled}
					onMouseDown={keepFocus}
					onClick={toggle}
				>
					<Icons.Highlight size={bar ? 22 : 16} />
				</button>
			)}
		>
			{(close) => {
				const [from, to] = selectedLines(field.current);
				const current = marks.find(
					(mark) => mark.from <= from && mark.to >= to,
				)?.color;
				const pick = (color?: LineColor) => {
					close();
					onPick(from, to, color);
				};
				return (
					<>
						<div className="fo-line-colors-title">
							{from === to
								? t("code.highlightLine", { line: from })
								: t("code.highlightLines", { from, to })}
						</div>
						<div className="fo-swatches">
							{LINE_COLORS.map((color) => (
								<button
									key={color}
									type="button"
									className={`fo-swatch${current === color ? " on" : ""}`}
									data-line-color={color}
									aria-pressed={current === color}
									title={t(`code.${color}`)}
									aria-label={t(`code.${color}`)}
									onMouseDown={keepFocus}
									// The same color again takes it away.
									onClick={() => pick(current === color ? undefined : color)}
								/>
							))}
						</div>
						<button
							type="button"
							className="fo-color-reset"
							onMouseDown={keepFocus}
							onClick={() => pick()}
						>
							<span className="fo-swatch none" />
							{t("toolbar.noHighlight")}
						</button>
					</>
				);
			}}
		</Dropdown>
	);
}
