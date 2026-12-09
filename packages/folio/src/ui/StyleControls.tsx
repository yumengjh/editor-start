import { useState } from "react";
import { useRuntime } from "./context";
import { Dropdown, keepFocus, MenuItem } from "./Dropdown";
import {
	FontColorIcon,
	HighlightIcon,
	type IconComponent,
	Icons,
} from "./icons";

/** Text colors: neutrals, then saturated hues, then their lighter tints. */
export const TEXT_COLORS = [
	"#1f2329",
	"#646a73",
	"#8f959e",
	"#d83931",
	"#de7802",
	"#dc9b04",
	"#2ea121",
	"#245bdb",
	"#6425d0",
	"#c71585",
	"#bbbfc4",
	"#cacdd1",
	"#dee0e3",
	"#f76964",
	"#ffa53d",
	"#ffc60a",
	"#62d256",
	"#4e83fd",
	"#935af6",
	"#f14bad",
];

/** Backgrounds with alpha, so they read on light and dark themes alike. */
export const BG_COLORS = [
	"#8f959e33",
	"#f5444433",
	"#ff8c1a33",
	"#ffd00059",
	"#34c72433",
	"#14c0ff33",
	"#3370ff33",
	"#7f3bf533",
	"#f0429e33",
	"#00000000",
	"#8f959e66",
	"#f5444466",
	"#ff8c1a66",
	"#ffd00099",
	"#34c72466",
	"#14c0ff66",
	"#3370ff66",
	"#7f3bf566",
	"#f0429e66",
	"#00000000",
];

export const FONT_SIZES = [12, 13, 14, 15, 16, 19, 22, 24, 29, 32, 40, 48];
export const LINE_HEIGHTS = [1, 1.15, 1.5, 1.75, 2, 2.5, 3];
export type Align = "left" | "center" | "right" | "justify";
const ALIGN_ICONS: Record<Align, IconComponent> = {
	left: Icons.AlignLeft,
	center: Icons.AlignCenter,
	right: Icons.AlignRight,
	justify: Icons.AlignJustify,
};

/**
 * Split button: the main part re-applies the last color, the chevron opens
 * the palette. `kind` picks text color or highlight.
 */
export function ColorControl({
	kind,
	current,
	disabled,
	onPick,
}: {
	kind: "color" | "bg";
	current?: string;
	disabled: boolean;
	onPick(color: string | undefined): void;
}) {
	const { t } = useRuntime();
	const [last, setLast] = useState(kind === "color" ? "#d83931" : "#ffd00059");
	const colors = kind === "color" ? TEXT_COLORS : BG_COLORS;
	const label = t(kind === "color" ? "toolbar.color" : "toolbar.highlight");
	const icon =
		kind === "color" ? (
			<FontColorIcon color={last} size={20} />
		) : (
			<HighlightIcon color={last} size={20} />
		);
	return (
		<span className={`fo-split-btn${disabled ? " disabled" : ""}`}>
			<button
				type="button"
				className="fo-icon-btn"
				title={label}
				aria-label={label}
				disabled={disabled}
				onMouseDown={keepFocus}
				onClick={() => onPick(last)}
			>
				{icon}
			</button>
			<Dropdown
				className="fo-color-menu"
				trigger={({ ref, open, toggle }) => (
					<button
						ref={ref}
						type="button"
						className={`fo-chevron-btn${open ? " on" : ""}`}
						title={label}
						aria-label={`${label} ▾`}
						aria-haspopup="menu"
						aria-expanded={open}
						disabled={disabled}
						onMouseDown={keepFocus}
						onClick={toggle}
					>
						<Icons.ChevronDown size={12} />
					</button>
				)}
			>
				{(close) => (
					<>
						<button
							type="button"
							className="fo-color-reset"
							onMouseDown={keepFocus}
							onClick={() => {
								close();
								onPick(undefined);
							}}
						>
							<span className="fo-swatch none" />
							{t(
								kind === "color"
									? "toolbar.defaultColor"
									: "toolbar.noHighlight",
							)}
						</button>
						<div className="fo-swatches">
							{colors.map((c, i) =>
								c === "#00000000" ? (
									// biome-ignore lint/suspicious/noArrayIndexKey: fixed palette
									<span key={i} />
								) : (
									<button
										key={c}
										type="button"
										className={`fo-swatch${current?.toLowerCase() === c ? " on" : ""}`}
										style={kind === "color" ? { color: c } : { background: c }}
										title={c}
										aria-label={c}
										onMouseDown={keepFocus}
										onClick={() => {
											close();
											setLast(c);
											onPick(c);
										}}
									>
										{kind === "color" ? "A" : ""}
									</button>
								),
							)}
						</div>
					</>
				)}
			</Dropdown>
		</span>
	);
}

/** "16px ▾": current size, from the size mark or the computed style. */
export function FontSizeSelect({
	current,
	disabled,
	onPick,
}: {
	current: number | null;
	disabled: boolean;
	onPick(size: number | undefined): void;
}) {
	const { t } = useRuntime();
	return (
		<Dropdown
			className="fo-size-menu"
			trigger={({ ref, open, toggle }) => (
				<button
					ref={ref}
					type="button"
					className={`fo-type-select fo-size-select${open ? " open" : ""}`}
					disabled={disabled}
					aria-haspopup="menu"
					aria-expanded={open}
					title={t("toolbar.fontSize")}
					onMouseDown={keepFocus}
					onClick={toggle}
				>
					{/* As wide as the longest label, like the block type select. */}
					<span className="fo-type-label">
						<span className="fo-type-sizer" aria-hidden="true">
							{t("toolbar.fontSize")}
						</span>
						<span className="fo-type-sizer" aria-hidden="true">
							{`${Math.max(...FONT_SIZES)}px`}
						</span>
						<span className="fo-type-current">
							<span className="fo-type-text">
								{current ? `${current}px` : t("toolbar.fontSize")}
							</span>
							<Icons.ChevronDown size={12} />
						</span>
					</span>
				</button>
			)}
		>
			{(close) => (
				<>
					<MenuItem
						label={t("toolbar.defaultSize")}
						onClick={() => {
							close();
							onPick(undefined);
						}}
					/>
					{FONT_SIZES.map((s) => (
						<MenuItem
							key={s}
							label={`${s}px`}
							on={s === current}
							hint={s === current ? <Icons.Check size={14} /> : undefined}
							onClick={() => {
								close();
								onPick(s);
							}}
						/>
					))}
				</>
			)}
		</Dropdown>
	);
}

/** Generic "icon ▾" dropdown used by alignment and line height. */
function IconSelect<V extends string | number>({
	label,
	icon,
	disabled,
	options,
	current,
	onPick,
}: {
	label: string;
	icon: React.ReactNode;
	disabled: boolean;
	options: Array<{ value: V; label: string; icon?: React.ReactNode }>;
	current: V;
	onPick(value: V): void;
}) {
	return (
		<Dropdown
			trigger={({ ref, open, toggle }) => (
				<button
					ref={ref}
					type="button"
					className={`fo-icon-btn fo-icon-select${open ? " on" : ""}`}
					title={label}
					aria-label={label}
					aria-haspopup="menu"
					aria-expanded={open}
					disabled={disabled}
					onMouseDown={keepFocus}
					onClick={toggle}
				>
					{icon}
					<Icons.ChevronDown size={12} className="fo-caret" />
				</button>
			)}
		>
			{(close) =>
				options.map((o) => (
					<MenuItem
						key={String(o.value)}
						icon={o.icon}
						label={o.label}
						on={o.value === current}
						hint={o.value === current ? <Icons.Check size={14} /> : undefined}
						onClick={() => {
							close();
							onPick(o.value);
						}}
					/>
				))
			}
		</Dropdown>
	);
}

export function AlignSelect({
	current,
	disabled,
	onPick,
}: {
	current: Align;
	disabled: boolean;
	onPick(a: Align): void;
}) {
	const { t } = useRuntime();
	const Icon = ALIGN_ICONS[current];
	return (
		<IconSelect
			label={t("toolbar.align")}
			icon={<Icon size={20} />}
			disabled={disabled}
			current={current}
			onPick={onPick}
			options={(Object.keys(ALIGN_ICONS) as Align[]).map((a) => {
				const I = ALIGN_ICONS[a];
				return {
					value: a,
					label: t(`toolbar.align_${a}`),
					icon: <I size={16} />,
				};
			})}
		/>
	);
}

export function LineHeightSelect({
	current,
	disabled,
	onPick,
}: {
	current: number;
	disabled: boolean;
	onPick(v: number): void;
}) {
	const { t } = useRuntime();
	return (
		<IconSelect
			label={t("toolbar.lineHeight")}
			icon={<Icons.LineHeight size={20} />}
			disabled={disabled}
			current={current}
			onPick={onPick}
			options={LINE_HEIGHTS.map((v) => ({
				value: v,
				label: v === 1.75 ? `${v}  ${t("toolbar.default")}` : String(v),
			}))}
		/>
	);
}
