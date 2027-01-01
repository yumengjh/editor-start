import {
	memo,
	type ReactNode,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { BUILT_IN_FONTS, sampleFamily } from "../bodyFont";
import { ANDROID_EMOJI, emojiFontName } from "../emojiFont";
import { getSchema } from "../model/schema";
import { TABLE_BORDERS } from "../model/table";
import type { ViewMode } from "../model/types";
import { TEXT_WEIGHTS } from "../model/weight";
import type { Theme } from "../options";
import {
	type DocumentOutline,
	foldsOf,
	markedRow,
	type OutlineRow,
	outlineRows,
	watchOutline,
} from "../outline";
import { type TextStats, watchStats } from "../stats";
import type { EditorStore, Settings } from "../store/store";
import type { SyncStatus } from "../sync/http";
import { type Typography, typographyAttributes } from "../typography";
import { preloadsOnHover } from "../virtualConfig";
import { useEditor, useIdleValue, useRuntime, useStore, useT } from "./context";
import {
	type Anchor,
	buttonAnchor,
	floatingPortal,
	useDismiss,
	useFloating,
} from "./floating";
import { goToBlock } from "./goTo";
import { type IconComponent, Icons } from "./icons";
import { useWeights } from "./StyleControls";
import type { ShortcutGroup } from "./shortcuts";
import { preloadSourceViews } from "./sourceViewLoader";
import { preloadVirtualPreview } from "./Views";

/* ------------------------------------------------------------------ */
/* Popover                                                             */
/* ------------------------------------------------------------------ */

export function Popover({
	button,
	title,
	children,
	className,
}: {
	button: ReactNode;
	title: string;
	children: (close: () => void) => ReactNode;
	className?: string;
}) {
	const [anchor, setAnchor] = useState<Anchor | null>(null);
	const btn = useRef<HTMLButtonElement>(null);
	const panel = useRef<HTMLDivElement>(null);
	const close = useCallback(() => setAnchor(null), []);
	useDismiss(panel, close, Boolean(anchor), btn);
	const pos = useFloating(panel, anchor, { offset: 8 });
	const { layer } = useRuntime();
	return (
		<>
			<button
				ref={btn}
				type="button"
				className={`fo-icon-btn${anchor ? " on" : ""}`}
				title={title}
				aria-label={title}
				aria-expanded={Boolean(anchor)}
				onClick={() => {
					if (anchor) return close();
					if (!btn.current) return;
					const under = buttonAnchor(btn.current);
					const { right } = btn.current.getBoundingClientRect();
					setAnchor({ ...under, left: right - 240 });
				}}
			>
				{button}
			</button>
			{anchor
				? floatingPortal(
						panel,
						<div
							ref={panel}
							className={`fo-floating fo-panel ${className ?? ""}`}
							style={
								pos
									? { left: pos.left, top: pos.top }
									: { visibility: "hidden" }
							}
						>
							{children(close)}
						</div>,
						layer,
					)
				: null}
		</>
	);
}

/* ------------------------------------------------------------------ */
/* Theme                                                               */
/* ------------------------------------------------------------------ */

const THEME_ORDER: Theme[] = ["light", "dark", "auto"];

export function ThemeButton({
	theme,
	onChange,
}: {
	theme: Theme;
	onChange(theme: Theme): void;
}) {
	const t = useT();
	const next =
		THEME_ORDER[(THEME_ORDER.indexOf(theme) + 1) % THEME_ORDER.length];
	const Icon =
		theme === "light"
			? Icons.Sun
			: theme === "dark"
				? Icons.Moon
				: Icons.Monitor;
	const label = t("theme.label", { mode: t(`theme.${theme}`) });
	return (
		<button
			type="button"
			className="fo-icon-btn"
			title={label}
			aria-label={label}
			onClick={() => onChange(next)}
		>
			<Icon size={17} />
		</button>
	);
}

/* ------------------------------------------------------------------ */
/* Mode switch                                                         */
/* ------------------------------------------------------------------ */

export const MODES: Array<{
	mode: ViewMode;
	Icon: IconComponent;
	key: string;
}> = [
	{ mode: "wysiwyg", Icon: Icons.Pen, key: "1" },
	{ mode: "split", Icon: Icons.Split, key: "2" },
	{ mode: "source", Icon: Icons.Markdown, key: "3" },
	{ mode: "preview", Icon: Icons.Eye, key: "4" },
];

/** The views to choose from; without `modes`, all of them. */
export function ModeSwitch({ modes }: { modes?: readonly ViewMode[] }) {
	const { store, options } = useRuntime();
	const mode = useEditor((s) => s.mode);
	const t = useT();
	const preload = (m: ViewMode) => {
		const blocks = store.state.blocks.length;
		if (m === "source" || m === "split") {
			const config = options.virtualSource;
			const codeMirror = preloadsOnHover(config, blocks);
			// The default hover also downloads the source view for the textarea.
			if (config.preload === "hover" || codeMirror)
				preloadSourceViews(codeMirror);
		} else if (
			m === "preview" &&
			preloadsOnHover(options.virtualPreview, blocks)
		) {
			preloadVirtualPreview();
		}
	};
	return (
		<div className="fo-segmented" role="tablist" aria-label={t("modes.label")}>
			{MODES.filter((m) => modes?.includes(m.mode) ?? true).map(
				({ mode: m, Icon, key }) => (
					<button
						key={m}
						type="button"
						role="tab"
						aria-selected={mode === m}
						className={mode === m ? "on" : ""}
						title={`${t(`modes.${m}`)}  Ctrl/⌘+⇧+${key}`}
						onClick={() => store.setMode(m)}
						onPointerEnter={() => preload(m)}
						onFocus={() => preload(m)}
					>
						<Icon size={16} />
						<span className="fo-seg-label">{t(`modes.${m}`)}</span>
					</button>
				),
			)}
		</div>
	);
}

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

/** Whether the browser can put a gap between Chinese and Latin text. */
const canSpace = () =>
	typeof CSS !== "undefined" && CSS.supports("text-autospace", "normal");

/** How the text is shown: the header's own panel, also for one of a plugin. */
export function SettingsPanel({
	toolbar = true,
	emojiFont,
	typography = true,
	onLeave,
}: {
	toolbar?: boolean;
	emojiFont?: string;
	typography?: Typography;
	/** A row of a plugin leads elsewhere: to close what this is in. */
	onLeave?(): void;
}) {
	const store = useStore();
	const { options, extras, api } = useRuntime();
	const settings = useEditor((s) => s.settings);
	// A plugin's row may be about the document.
	useEditor((s) => (extras.plugins.some((p) => p.settings) ? s.revision : 0));
	const t = useT();
	const set = (patch: Partial<Settings>) => store.setSettings(patch);
	const font = emojiFontName(emojiFont);
	const showWeight = useWeights();
	const choice = <
		K extends "width" | "emoji" | "paragraphIndent" | "tableBorders",
	>(
		k: K,
		options: Settings[K][],
	) => (
		// biome-ignore lint/a11y/useSemanticElements: a fieldset cannot be laid out as this row is
		<div className="fo-choice" role="group" aria-label={t(`settings.${k}`)}>
			{options.map((o) => (
				<button
					key={String(o)}
					type="button"
					className={settings[k] === o ? "on" : ""}
					aria-pressed={settings[k] === o}
					onClick={() => set({ [k]: o } as Partial<Settings>)}
				>
					{o === "font" && font !== ANDROID_EMOJI
						? font
						: t(`settings.${k}_${o}`)}
				</button>
			))}
		</div>
	);
	const toggle = (
		k:
			| "focusMode"
			| "typewriter"
			| "outline"
			| "syncScroll"
			| "toolbar"
			| "inlineToolbar"
			| "spacing",
	) => (
		<label className="fo-toggle-row">
			<span>{t(`settings.${k}`)}</span>
			<input
				type="checkbox"
				checked={settings[k]}
				onChange={(e) => set({ [k]: e.target.checked })}
			/>
			<span className="fo-switch" aria-hidden="true" />
		</label>
	);
	return (
		<div className="fo-settings">
			<div className="fo-panel-title">{t("settings.title")}</div>
			<div className="fo-setting">
				<span>{t("settings.width")}</span>
				{choice("width", ["narrow", "wide"])}
			</div>
			<div className="fo-setting fo-setting-many">
				<span>{t("settings.font")}</span>
				{/* biome-ignore lint/a11y/useSemanticElements: a fieldset cannot be laid out as this row is */}
				<div className="fo-choice" role="group" aria-label={t("settings.font")}>
					{(options.fonts ?? BUILT_IN_FONTS).map((each) => {
						const id = typeof each === "string" ? each : each.id;
						return (
							<button
								key={id}
								type="button"
								className={settings.font === id ? "on" : ""}
								aria-pressed={settings.font === id}
								style={{ fontFamily: sampleFamily(each) }}
								onClick={() => set({ font: id })}
							>
								{typeof each === "string"
									? t(`settings.font_${each}`)
									: each.label}
							</button>
						);
					})}
				</div>
			</div>
			{font ? (
				<div className="fo-setting">
					<span>{t("settings.emoji")}</span>
					{choice("emoji", ["font", "system"])}
				</div>
			) : null}
			<div className="fo-setting">
				<span>{t("settings.paragraphIndent")}</span>
				{choice("paragraphIndent", ["first", "all"])}
			</div>
			<div className="fo-setting fo-setting-many">
				<span>{t("settings.headingWeight")}</span>
				{/* biome-ignore lint/a11y/useSemanticElements: a fieldset cannot be laid out as this row is */}
				<div
					className="fo-choice"
					role="group"
					aria-label={t("settings.headingWeight")}
				>
					{TEXT_WEIGHTS.map((weight) => (
						<button
							key={weight}
							type="button"
							className={settings.headingWeight === weight ? "on" : ""}
							aria-pressed={settings.headingWeight === weight}
							onClick={() => set({ headingWeight: weight })}
						>
							{showWeight(weight)}
						</button>
					))}
				</div>
			</div>
			<div className="fo-setting fo-setting-many">
				<span>{t("settings.tableBorders")}</span>
				{choice("tableBorders", [...TABLE_BORDERS])}
			</div>
			{typographyAttributes(typography)["data-autospace"] || !canSpace()
				? null
				: toggle("spacing")}
			{toolbar ? toggle("toolbar") : null}
			{options.inlineToolbar ? toggle("inlineToolbar") : null}
			{extras.outline ? null : toggle("outline")}
			{toggle("focusMode")}
			{toggle("typewriter")}
			{toggle("syncScroll")}
			{extras.plugins
				.flatMap(({ settings = [] }) => settings)
				.filter(({ visible }) => visible?.(api) ?? true)
				.map((row) => {
					const label = t(row.label);
					if (!("choices" in row))
						return (
							<button
								key={row.label}
								type="button"
								className="fo-toggle-row fo-setting-leads"
								onClick={() => {
									onLeave?.();
									row.open(api);
								}}
							>
								<span>{label}</span>
								<span className="fo-setting-value">{row.value?.(api)}</span>
								<Icons.ChevronRight size={16} />
							</button>
						);
					const now = row.value(api);
					return (
						<div
							key={row.label}
							className={`fo-setting${row.choices.length > 2 ? " fo-setting-many" : ""}`}
						>
							<span>{label}</span>
							{/* biome-ignore lint/a11y/useSemanticElements: a fieldset cannot be laid out as this row is */}
							<div className="fo-choice" role="group" aria-label={label}>
								{row.choices.map(({ value, label }) => (
									<button
										key={value}
										type="button"
										className={now === value ? "on" : ""}
										aria-pressed={now === value}
										onClick={() => row.choose(api, value)}
									>
										{t(label)}
									</button>
								))}
							</div>
						</div>
					);
				})}
		</div>
	);
}

/* ------------------------------------------------------------------ */
/* Outline                                                             */
/* ------------------------------------------------------------------ */

const readLineCount = (store: EditorStore) => store.getLineCount();
const OUTLINE_GROUP_SIZE = 64;

/** Scrolls the list, and nothing around it, as far as the row needs. */
function showRow(row: HTMLElement | null | undefined) {
	let box = row?.parentElement;
	while (box && !/auto|scroll/.test(getComputedStyle(box).overflowY))
		box = box.parentElement;
	if (!row || !box) return;
	const { top, bottom } = row.getBoundingClientRect();
	const edge = box.getBoundingClientRect();
	if (top < edge.top) box.scrollTop -= edge.top - top + 8;
	else if (bottom > edge.bottom) box.scrollTop += bottom - edge.bottom + 8;
}

/**
 * The headings, to go to one or fold what is beneath it: what the outline
 * beside the text shows, also for a panel of a plugin where there is no room
 * for that. `onGo` is called first, to close the panel. What is folded is the
 * same in every list of one editor.
 */
export function OutlineList({ onGo }: { onGo?(): void }) {
	const { store, root } = useRuntime();
	const mode = useEditor((s) => s.mode);
	const t = useT();
	const [outline, setOutline] = useState<DocumentOutline>(() => ({
		headings: store.getOutline(),
		current: null,
	}));
	const folds = foldsOf(store);
	const folded = useSyncExternalStore(folds.subscribe, folds.get, folds.get);
	const { headings } = outline;
	const groups = useMemo(() => {
		const rows = outlineRows(headings, folded);
		const groups: OutlineRow[][] = [];
		for (let start = 0; start < rows.length; start += OUTLINE_GROUP_SIZE)
			groups.push(rows.slice(start, start + OUTLINE_GROUP_SIZE));
		return groups;
	}, [headings, folded]);
	const list = useRef<HTMLDivElement>(null);
	const min = useMemo(
		() => headings.reduce((min, { level }) => Math.min(min, level), 6),
		[headings],
	);

	// biome-ignore lint/correctness/useExhaustiveDependencies: another mode has another scroller
	useEffect(
		() => watchOutline(store, root.current, setOutline),
		[store, root, mode],
	);

	// In a long outline, the one that is read stays in view.
	const marked = useMemo(
		() => markedRow(outline, groups.flat()),
		[outline, groups],
	);
	useEffect(() => {
		if (marked)
			showRow(list.current?.querySelector<HTMLElement>("[aria-current]"));
	}, [marked]);

	const latest = useRef(onGo);
	latest.current = onGo;
	const go = useCallback(
		(id: string) => {
			latest.current?.();
			const { mode } = store.state;
			// On a touch screen the caret would bring the keyboard over the text.
			if (
				mode !== "source" &&
				mode !== "preview" &&
				!window.matchMedia("(pointer: coarse)").matches
			)
				store.focus(id, "end");
			goToBlock(store, root.current, id, "start");
		},
		[store, root],
	);

	return (
		<div ref={list} className="fo-headings">
			{groups.length === 0 ? (
				<p className="fo-outline-empty">{t("outline.empty")}</p>
			) : null}
			{groups.map((rows) => (
				<OutlineGroup
					key={rows[0].id}
					rows={rows}
					min={min}
					marked={rows.some(({ id }) => id === marked) ? marked : undefined}
					many={groups.length > 1}
					go={go}
					toggle={folds.toggle}
				/>
			))}
		</div>
	);
}

/**
 * Some of the rows. While somebody scrolls only the group is drawn again where
 * the mark comes or goes, and the browser skips those that are out of sight;
 * all the buttons stay in the tab order.
 */
const OutlineGroup = memo(function OutlineGroup({
	rows,
	min,
	marked,
	many,
	go,
	toggle,
}: {
	rows: readonly OutlineRow[];
	min: number;
	/** The one the text in view belongs to, if it is among these. */
	marked: string | undefined;
	many: boolean;
	go(id: string): void;
	toggle(id: string): void;
}) {
	const t = useT();
	return (
		<ul
			style={
				many
					? {
							contentVisibility: "auto",
							containIntrinsicBlockSize: `auto ${rows.length * 1.75}rem`,
						}
					: undefined
			}
		>
			{rows.map(({ id, level, text, open }) => {
				const fold = t(open ? "outline.fold" : "outline.unfold");
				const on = id === marked;
				return (
					<li
						key={id}
						className="fo-heading-row"
						style={{ paddingLeft: `${(level - min) * 12}px` }}
					>
						<button
							type="button"
							className={`fo-heading${on ? " on" : ""}`}
							aria-current={on || undefined}
							title={text || undefined}
							onClick={() => go(id)}
						>
							{text || t("outline.untitled")}
						</button>
						{open === undefined ? null : (
							<button
								type="button"
								className="fo-heading-fold"
								aria-expanded={open}
								aria-label={`${fold}: ${text || t("outline.untitled")}`}
								title={fold}
								onClick={() => toggle(id)}
							>
								<Icons.ChevronRight size={14} />
							</button>
						)}
					</li>
				);
			})}
		</ul>
	);
});

export function Outline() {
	const t = useT();
	return (
		<nav className="fo-outline" aria-label={t("outline.title")}>
			<div className="fo-outline-title">{t("outline.title")}</div>
			<OutlineList />
		</nav>
	);
}

/* ------------------------------------------------------------------ */
/* Status bar                                                          */
/* ------------------------------------------------------------------ */

const SYNC_DOT = {
	connecting: "saving",
	syncing: "saving",
	synced: "saved",
	offline: "error",
	error: "error",
} as const;

export function StatusBar({
	saved,
	sync = null,
}: {
	saved: "saved" | "saving" | "error" | null;
	sync?: SyncStatus | null;
}) {
	const { store, t, root } = useRuntime();
	const [stats, setStats] = useState<TextStats>(() => ({
		...store.getStats(),
		selected: null,
	}));
	useEffect(() => watchStats(store, root.current, setStats), [store, root]);
	const selected = useEditor((s) =>
		// Reads blocks too: blocks inserted inside the range change the count.
		s.selection?.kind === "blocks" && s.blocks ? store.selectedCount() : 0,
	);
	// A string: typing in the active block re-renders only if its type changes.
	const typeLabel = useEditor((s) => {
		const active = s.activeId ? s.blocks[store.indexOf(s.activeId)] : undefined;
		if (!active) return null;
		if (active.type === "heading")
			return t(`blocks.h${Math.min(Number(active.props.level) || 1, 3)}`);
		return getSchema(active.type) ? t(`blocks.${active.type}`) : active.type;
	});
	// Counting is cached per block and runs in idle time, at most twice a second.
	const lines = useIdleValue(readLineCount);
	return (
		<footer className="fo-statusbar">
			{sync ? (
				<output className={`fo-save-state ${SYNC_DOT[sync]}`}>
					<span className="fo-dot" />
					{t(`status.sync.${sync}`)}
				</output>
			) : saved ? (
				<span className={`fo-save-state ${saved}`}>
					<span className="fo-dot" />
					{t(`status.${saved}`)}
				</span>
			) : null}
			{selected ? (
				<span>{t("status.selected", { count: selected })}</span>
			) : typeLabel ? (
				<span>{typeLabel}</span>
			) : null}
			<span className="fo-grow" />
			<span>
				{stats.selected?.words
					? t("status.selectedWords", {
							count: stats.selected.words,
							all: stats.words,
						})
					: t("status.words", { count: stats.words })}
			</span>
			<span>{t("status.chars", { count: stats.chars })}</span>
			<span className="fo-hide-sm">{t("status.lines", { count: lines })}</span>
			<span className="fo-hide-sm">
				{t("status.reading", { count: stats.minutes })}
			</span>
		</footer>
	);
}

/* ------------------------------------------------------------------ */
/* Shortcut help                                                       */
/* ------------------------------------------------------------------ */

export function ShortcutsDialog({
	groups,
	onClose,
}: {
	groups: ShortcutGroup[];
	onClose(): void;
}) {
	const { t, layer } = useRuntime();
	const ref = useRef<HTMLDivElement>(null);
	useDismiss(ref, onClose);
	return floatingPortal(
		ref,
		<div className="fo-dialog-backdrop">
			<div
				ref={ref}
				className="fo-dialog"
				role="dialog"
				aria-modal="true"
				aria-label={t("help.title")}
			>
				<div className="fo-dialog-head">
					<h2>{t("help.title")}</h2>
					<button
						type="button"
						className="fo-icon-btn"
						onClick={onClose}
						aria-label={t("help.close")}
					>
						<Icons.Close size={16} />
					</button>
				</div>
				<div className="fo-shortcut-grid">
					{groups.map(({ id, title, items }) =>
						id === "markdown" ? (
							<section key={id} className="fo-md-hints">
								<h3>{title}</h3>
								{items.map(({ keys, label }) => (
									<kbd key={keys} title={label}>
										{keys}
									</kbd>
								))}
							</section>
						) : (
							<section key={id}>
								<h3>{title}</h3>
								{items.map(({ keys, label }) => (
									<div key={label + keys} className="fo-shortcut-row">
										<span>{label}</span>
										<kbd>{keys}</kbd>
									</div>
								))}
							</section>
						),
					)}
				</div>
			</div>
		</div>,
		layer,
	);
}
