import { Fragment, useCallback, useState, useSyncExternalStore } from "react";
import { BG_COLORS, TEXT_COLORS } from "../model/colors";
import { drawnStyle } from "../model/textStyles";
import { isWeight, TEXT_WEIGHTS } from "../model/weight";
import type { PluginTextStyle } from "../plugin";
import type { EditorStore } from "../store/store";
import { IconSlot } from "./CustomButton";
import { useRuntime } from "./context";
import { Dropdown, keepFocus, MenuItem } from "./Dropdown";
import {
	FontColorIcon,
	HighlightIcon,
	type IconComponent,
	Icons,
} from "./icons";

export { BG_COLORS, TEXT_COLORS };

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

/** Sizes to choose from in pixels: those that a plugin has a name for come first. */
export function useSizes() {
	const { api, extras } = useRuntime();
	const named = extras.sizes?.(api) ?? [];
	const sizes = named.map(({ size }) => size);
	return {
		sizes: [...sizes, ...FONT_SIZES.filter((size) => !sizes.includes(size))],
		nameOf: (size: number) =>
			named.find((each) => same(each.size, size))?.label,
	};
}

/** What a text has of a plugin's style, and how each of its choices looks. */
export function useChoices(of: PluginTextStyle, value: string | undefined) {
	const { t, api } = useRuntime();
	const choices = of.choices(api);
	const current = value ? (of.current?.(value) ?? [value]) : [];
	const labelOf = (own: string) => {
		const label = [
			...choices,
			...(of.palette?.rows.flatMap(({ values }) => values) ?? []),
		].find((each) => each.value === own)?.label;
		return label ? t(label) : own;
	};
	const show = (own: string, text = labelOf(own)) => (
		<span
			style={Object.fromEntries(
				Object.entries(drawnStyle(of, own)).map(([css, value]) => [
					css.startsWith("--")
						? css
						: css.replace(/-(\w)/g, (_, letter) => letter.toUpperCase()),
					value,
				]),
			)}
		>
			{text}
		</span>
	);
	return { choices, current, labelOf, show };
}

/** The menu for a style of a plugin, each choice shown in itself. */
export function ChoiceSelect({
	of,
	current: value,
	disabled,
	onPick,
}: {
	of: PluginTextStyle;
	current: string | undefined;
	disabled: boolean;
	onPick(value: string | undefined): void;
}) {
	const { t } = useRuntime();
	const { choices, current, labelOf, show } = useChoices(of, value);
	const shown = current.map(labelOf).join(" · ");
	return (
		<Dropdown
			className="fo-choice-menu"
			trigger={({ ref, open, toggle }) => (
				<button
					ref={ref}
					type="button"
					className={`fo-type-select fo-choice-select${open ? " open" : ""}`}
					disabled={disabled}
					aria-haspopup="menu"
					aria-expanded={open}
					title={`${t(of.title)}  ${shown}`.trim()}
					onMouseDown={keepFocus}
					onClick={toggle}
				>
					<span className="fo-type-text">{shown || t(of.title)}</span>
					<Icons.ChevronDown size={12} />
				</button>
			)}
		>
			{(close) => {
				const pick = (next: string | undefined) => {
					close();
					onPick(next);
				};
				return (
					<>
						<MenuItem label={t(of.reset)} onClick={() => pick(undefined)} />
						{choices.map(({ value: own, group, note }, i) => {
							const on = current.includes(own);
							return (
								<Fragment key={own}>
									{group && group !== choices[i - 1]?.group ? (
										<div className="fo-menu-label">{t(group)}</div>
									) : null}
									<MenuItem
										label={show(own)}
										on={on}
										hint={on ? <Icons.Check size={14} /> : note && t(note)}
										onClick={() => pick(own)}
									/>
								</Fragment>
							);
						})}
					</>
				);
			}}
		</Dropdown>
	);
}

/** What was chosen last, the same wherever the editor offers it. */
const chosen = new WeakMap<
	EditorStore,
	{ values: Map<string, string>; heard: Set<() => void> }
>();
function useChosen(key: string, usual: string) {
	const { store } = useRuntime();
	let box = chosen.get(store);
	if (!box) {
		box = { values: new Map(), heard: new Set() };
		chosen.set(store, box);
	}
	const { values, heard } = box;
	const listen = useCallback(
		(tell: () => void) => {
			heard.add(tell);
			return () => {
				heard.delete(tell);
			};
		},
		[heard],
	);
	const last = useSyncExternalStore(
		listen,
		() => values.get(key) ?? usual,
		() => usual,
	);
	const setLast = (value: string) => {
		values.set(key, value);
		for (const tell of heard) tell();
	};
	return [last, setLast] as const;
}

/**
 * The same as for a color, for a style of a plugin that has a `palette`: its
 * icon gives the last one again, the arrow opens all of them in rows.
 */
export function PaletteControl({
	of,
	current: value,
	disabled = false,
	above,
	onPick,
}: {
	of: PluginTextStyle;
	current: string | undefined;
	disabled?: boolean;
	above?: boolean;
	onPick(value: string | undefined): void;
}) {
	const { t } = useRuntime();
	const { current, labelOf, show } = useChoices(of, value);
	const [last, setLast] = useChosen(of.key, of.palette?.usual ?? "");
	if (!of.palette) return null;
	const { icon, rows, sample } = of.palette;
	const title = t(of.title);
	const label = `${title}  ${labelOf(last)}`;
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
				<span className="fo-icon-fit fo-palette-icon">
					<IconSlot icon={icon(last)} />
				</span>
			</button>
			<Dropdown
				className="fo-color-menu fo-palette-menu"
				above={above}
				trigger={({ ref, open, toggle }) => (
					<button
						ref={ref}
						type="button"
						className={`fo-chevron-btn${open ? " on" : ""}`}
						title={title}
						aria-label={`${title} ▾`}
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
							{t(of.reset)}
						</button>
						{rows.map((row) => (
							<div className="fo-palette-row" key={row.label}>
								<span>{t(row.label)}</span>
								{row.values.map(({ value: own }) => (
									<button
										key={own}
										type="button"
										className={current.includes(own) ? "on" : ""}
										title={labelOf(own)}
										aria-label={labelOf(own)}
										onMouseDown={keepFocus}
										onClick={() => {
											close();
											setLast(own);
											onPick(own);
										}}
									>
										{show(own, t(sample))}
									</button>
								))}
							</div>
						))}
					</>
				)}
			</Dropdown>
		</span>
	);
}

/** A size that a browser worked out is not quite the one that was set. */
export const same = (a: number, b: number | null) =>
	b !== null && Math.abs(a - b) < 0.1;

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
	const { sizes, nameOf } = useSizes();
	/** The unit by itself: a skin may leave it out. */
	const label = (size: number) =>
		nameOf(size) ?? (
			<>
				{Math.round(size)}
				<span className="fo-size-unit">px</span>
			</>
		);
	const now =
		t("toolbar.fontSize") +
		(current ? `  ${nameOf(current) ?? `${Math.round(current)}px`}` : "");
	return (
		<Dropdown
			className={`fo-size-menu${sizes.some(nameOf) ? " named" : ""}`}
			trigger={({ ref, open, toggle }) => (
				<button
					ref={ref}
					type="button"
					className={`fo-type-select fo-size-select${open ? " open" : ""}`}
					disabled={disabled}
					aria-haspopup="menu"
					aria-expanded={open}
					title={now}
					aria-label={now}
					data-empty={current ? undefined : ""}
					onMouseDown={keepFocus}
					onClick={toggle}
				>
					<span className="fo-type-icon" aria-hidden="true">
						<Icons.TextStyle size={20} />
					</span>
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
								{current ? label(current) : t("toolbar.fontSize")}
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
					{sizes.map((s) => (
						<MenuItem
							key={s}
							label={label(s)}
							on={same(s, current)}
							hint={same(s, current) ? <Icons.Check size={14} /> : undefined}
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
	className = "",
	icon,
	disabled,
	options,
	current,
	onPick,
}: {
	label: string;
	className?: string;
	icon: React.ReactNode;
	disabled: boolean;
	options: Array<{ value: V; label: React.ReactNode; icon?: React.ReactNode }>;
	current: V;
	onPick(value: V): void;
}) {
	return (
		<Dropdown
			trigger={({ ref, open, toggle }) => (
				<button
					ref={ref}
					type="button"
					className={`fo-icon-btn fo-icon-select ${className}${open ? " on" : ""}`}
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

/** Names, each as heavy as it says. */
export function useWeights() {
	const { t } = useRuntime();
	return (weight: number) => (
		<span style={{ fontWeight: weight }}>{t(`toolbar.weight_${weight}`)}</span>
	);
}

/** How heavy text is: of what is selected, or of the whole heading with the caret. */
export function WeightSelect({
	current,
	disabled,
	onPick,
}: {
	current: number | null;
	disabled: boolean;
	onPick(weight: number | undefined): void;
}) {
	const { t } = useRuntime();
	const show = useWeights();
	const known = isWeight(current);
	return (
		<IconSelect
			label={
				t("toolbar.fontWeight") +
				(known ? `  ${t(`toolbar.weight_${current}`)}` : "")
			}
			className="fo-weight-select"
			icon={<Icons.Weight size={20} />}
			disabled={disabled}
			current={known ? current : -1}
			onPick={(weight) => onPick(weight || undefined)}
			options={[
				{ value: 0, label: t("toolbar.defaultWeight") },
				...TEXT_WEIGHTS.map((value) => ({ value, label: show(value) })),
			]}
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
