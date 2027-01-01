import {
	bordersOf,
	TABLE_BORDERS,
	TABLE_OPTION_NAMES,
	type TableBorders,
	type TableLook,
	type TableOption,
	tableOption,
} from "../model/table";
import { useRuntime } from "./context";
import { Dropdown, keepFocus, MenuItem } from "./Dropdown";
import { type IconComponent, Icons } from "./icons";
import { BG_COLORS } from "./StyleControls";

/** Backgrounds for cells: those of text, a light and a stronger row. */
export const CELL_FILLS = BG_COLORS.filter((color) => color !== "#00000000");

/** The colors to pick from; the one in use again takes it away. */
export function CellFills({
	current,
	onPick,
}: {
	current: string | undefined;
	onPick(color: string | undefined): void;
}) {
	const { t } = useRuntime();
	return (
		<div className="fo-cell-fills">
			<div className="fo-cell-fills-head">
				<span>{t("table.fill")}</span>
				<button
					type="button"
					disabled={!current}
					onMouseDown={keepFocus}
					onClick={() => onPick(undefined)}
				>
					{t("table.noFill")}
				</button>
			</div>
			<div className="fo-swatches">
				{CELL_FILLS.map((color) => (
					<button
						key={color}
						type="button"
						className={`fo-swatch${current === color ? " on" : ""}`}
						style={{ backgroundColor: color }}
						aria-pressed={current === color}
						aria-label={`${t("table.fill")} ${color}`}
						onMouseDown={keepFocus}
						onClick={() => onPick(current === color ? undefined : color)}
					/>
				))}
			</div>
		</div>
	);
}

function MenuButton({
	label,
	className,
	role,
	children,
	content,
}: {
	label: string;
	className: string;
	role?: string;
	children: React.ReactNode;
	content(close: () => void): React.ReactNode;
}) {
	return (
		<Dropdown
			className={className}
			role={role}
			trigger={({ ref, open, toggle }) => (
				<button
					ref={ref}
					type="button"
					className={`fo-icon-btn sm${open ? " on" : ""}`}
					aria-haspopup="menu"
					title={label}
					aria-label={label}
					onMouseDown={keepFocus}
					onClick={toggle}
				>
					{children}
				</button>
			)}
		>
			{content}
		</Dropdown>
	);
}

export function CellFillMenu(props: {
	current: string | undefined;
	onPick(color: string | undefined): void;
}) {
	const { t } = useRuntime();
	return (
		<MenuButton
			label={t("table.fill")}
			className="fo-cell-fill-menu"
			role="dialog"
			content={(close) => (
				<CellFills
					current={props.current}
					onPick={(color) => {
						close();
						props.onPick(color);
					}}
				/>
			)}
		>
			<Icons.CellFill size={16} />
		</MenuButton>
	);
}

const BORDER_ICONS: Record<TableBorders, IconComponent> = {
	all: Icons.BordersAll,
	inner: Icons.BordersInner,
	outer: Icons.BordersOuter,
	none: Icons.BordersNone,
};

/** What this one table shows. It stays open: there are several to set. */
export function TableOptionsMenu({
	look,
	onToggle,
	onBorders,
}: {
	look: TableLook;
	onToggle(name: TableOption): void;
	onBorders(borders: TableBorders): void;
}) {
	const { t } = useRuntime();
	return (
		<MenuButton
			label={t("table.options")}
			className="fo-table-options"
			content={() => (
				<>
					<div className="fo-menu-row">
						<span className="fo-menu-row-label">{t("table.borders")}</span>
						{TABLE_BORDERS.map((borders) => {
							const Icon = BORDER_ICONS[borders];
							const on = bordersOf(look) === borders;
							const name = t(`table.borders_${borders}`);
							return (
								<button
									key={borders}
									type="button"
									className={`fo-icon-btn sm${on ? " on" : ""}`}
									title={name}
									aria-label={name}
									aria-pressed={on}
									onMouseDown={keepFocus}
									onClick={() => onBorders(borders)}
								>
									<Icon size={16} />
								</button>
							);
						})}
					</div>
					<div className="fo-menu-sep" />
					{TABLE_OPTION_NAMES.map((name) => {
						const on = tableOption(look, name);
						return (
							<MenuItem
								key={name}
								label={t(`table.${name}`)}
								checked={on}
								hint={on ? <Icons.Check size={15} /> : undefined}
								onClick={() => onToggle(name)}
							/>
						);
					})}
				</>
			)}
		>
			<Icons.TableOptions size={16} />
		</MenuButton>
	);
}
