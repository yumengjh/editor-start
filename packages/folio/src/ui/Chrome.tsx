import {
	type ReactNode,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import { blockIndexAtOffset } from "../dom/blockGeometry";
import { ANDROID_EMOJI, emojiFontName } from "../emojiFont";
import { getSchema } from "../model/schema";
import type { ViewMode } from "../model/types";
import type { Theme } from "../options";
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
import { type IconComponent, Icons } from "./icons";
import { keyLabel } from "./plugins/keys";
import { preloadSourceViews } from "./sourceViewLoader";
import { preloadVirtualPreview } from "./Views";
import { hasVersions } from "./versions/host";
import { getViewHandle } from "./viewHandles";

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

export function ModeSwitch({ modes }: { modes: ViewMode[] }) {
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
			{MODES.filter((m) => modes.includes(m.mode)).map(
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

export function SettingsPanel({
	toolbar = true,
	emojiFont,
	typography = true,
}: {
	toolbar?: boolean;
	emojiFont?: string;
	typography?: Typography;
}) {
	const store = useStore();
	const { options } = useRuntime();
	const settings = useEditor((s) => s.settings);
	const t = useT();
	const set = (patch: Partial<Settings>) => store.setSettings(patch);
	const font = emojiFontName(emojiFont);
	const choice = <K extends "width" | "font" | "emoji">(
		k: K,
		options: Settings[K][],
	) => (
		<div className="fo-choice">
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
			<div className="fo-setting">
				<span>{t("settings.font")}</span>
				{choice("font", ["sans", "serif"])}
			</div>
			{font ? (
				<div className="fo-setting">
					<span>{t("settings.emoji")}</span>
					{choice("emoji", ["font", "system"])}
				</div>
			) : null}
			{typographyAttributes(typography)["data-autospace"] || !canSpace()
				? null
				: toggle("spacing")}
			{toolbar ? toggle("toolbar") : null}
			{options.inlineToolbar ? toggle("inlineToolbar") : null}
			{toggle("outline")}
			{toggle("focusMode")}
			{toggle("typewriter")}
			{toggle("syncScroll")}
		</div>
	);
}

/* ------------------------------------------------------------------ */
/* Outline                                                             */
/* ------------------------------------------------------------------ */

const readOutline = (store: EditorStore) => store.getOutline();
const readStats = (store: EditorStore) => store.getStats();
const readLineCount = (store: EditorStore) => store.getLineCount();
const OUTLINE_GROUP_SIZE = 64;

export function Outline() {
	const { store, root } = useRuntime();
	const mode = useEditor((s) => s.mode);
	const t = useT();
	const [current, setCurrent] = useState<string | null>(null);
	// Updated in idle time; the array stays the same while no heading changes.
	const headings = useIdleValue(readOutline);
	let min = 6;
	for (const h of headings) if (h.level < min) min = h.level;

	useEffect(() => {
		if (mode !== "wysiwyg" || !headings.length) return;
		const scroller = root.current?.querySelector<HTMLElement>(
			".fo-editor-scroller",
		);
		if (!scroller) return;
		let list: HTMLElement | null = null;
		let frame: number | null = null;
		const updateCurrent = () => {
			frame = null;
			if (!list?.isConnected)
				list = scroller.querySelector<HTMLElement>(".fo-blocks");
			if (!list) return;
			const tree = store.blockTree;
			const offset =
				scroller.getBoundingClientRect().top +
				80 -
				list.getBoundingClientRect().top;
			const index = blockIndexAtOffset(list, tree, offset);
			const heading = tree.headingAt(
				Math.max(0, tree.headingsBefore(index + 1) - 1),
			);
			setCurrent(heading < 0 ? null : tree.idAt(heading));
		};
		const onScroll = () => {
			if (frame === null) frame = requestAnimationFrame(updateCurrent);
		};
		onScroll();
		scroller.addEventListener("scroll", onScroll, { passive: true });
		return () => {
			scroller.removeEventListener("scroll", onScroll);
			if (frame !== null) cancelAnimationFrame(frame);
		};
	}, [headings, mode, root, store]);

	const go = (id: string) => {
		const state = store.state;
		if (state.mode === "source") {
			const range = store.rangeOf(id);
			const source = getViewHandle(store, "source");
			if (source) {
				source.scrollToLine(range?.from ?? 0);
				return;
			}
			const scroller = root.current?.querySelector<HTMLElement>(
				".fo-source-scroller",
			);
			const line = scroller?.querySelectorAll<HTMLElement>(
				".fo-code-area-layer .fo-ln",
			)[range?.from ?? 0];
			if (scroller && line)
				scroller.scrollTo({ top: line.offsetTop - 24, behavior: "smooth" });
			return;
		}
		if (state.mode === "preview") {
			const preview = getViewHandle(store, "preview");
			if (preview) {
				preview.scrollToBlock(id);
				return;
			}
			const index = store.getOutline().findIndex((h) => h.id === id);
			const el = root.current?.querySelectorAll<HTMLElement>(
				".fo-preview :is(h1,h2,h3,h4,h5,h6)",
			)[index];
			el?.scrollIntoView({ behavior: "smooth", block: "start" });
			return;
		}
		store.focus(id, "end");
		store.scrollToBlock(id, "start");
	};

	function renderHeading(h: (typeof headings)[number]) {
		return (
			<li key={h.id} style={{ paddingLeft: `${(h.level - min) * 12}px` }}>
				<button
					type="button"
					className={current === h.id ? "on" : ""}
					onClick={() => go(h.id)}
				>
					{h.text || t("outline.untitled")}
				</button>
			</li>
		);
	}

	// Contain batches instead of individual rows so the browser can skip
	// entire offscreen subtrees while keeping all buttons in the tab order.
	const groups: ReactNode[] = [];
	if (headings.length > OUTLINE_GROUP_SIZE) {
		for (let start = 0; start < headings.length; start += OUTLINE_GROUP_SIZE) {
			const group = headings.slice(start, start + OUTLINE_GROUP_SIZE);
			groups.push(
				<ul
					key={group[0].id}
					style={{
						contentVisibility: "auto",
						containIntrinsicBlockSize: `auto ${group.length * 1.75}rem`,
					}}
				>
					{group.map(renderHeading)}
				</ul>,
			);
		}
	}

	return (
		<nav className="fo-outline" aria-label={t("outline.title")}>
			<div className="fo-outline-title">{t("outline.title")}</div>
			{headings.length === 0 ? (
				<p className="fo-outline-empty">{t("outline.empty")}</p>
			) : null}
			{groups.length ? groups : <ul>{headings.map(renderHeading)}</ul>}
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
	const { store, t } = useRuntime();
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
	const stats = useIdleValue(readStats);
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
			<span>{t("status.words", { count: stats.words })}</span>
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

export function ShortcutsDialog({ onClose }: { onClose(): void }) {
	const { t, layer, mac, store, extras } = useRuntime();
	const ref = useRef<HTMLDivElement>(null);
	useDismiss(ref, onClose);
	const mod = mac ? "⌘" : "Ctrl";
	const added = extras.shortcuts.flatMap(({ keys, label }) =>
		label ? [[keyLabel(keys, mac), label] as [string, string]] : [],
	);
	const alt = mac ? "⌥" : "Alt";
	const groups: Array<[string, Array<[string, string]>]> = [
		[
			"format",
			[
				[`${mod} B`, "format.bold"],
				[`${mod} I`, "format.italic"],
				[`${mod} U`, "format.underline"],
				[`${mod} ⇧ X`, "format.strike"],
				[`${mod} E`, "format.code"],
				[`${mod} K`, "format.link"],
			],
		],
		[
			"blocks",
			[
				["/", "help.slash"],
				[`${mod} ${alt} 1–3`, "help.heading"],
				[`${mod} ${alt} 0`, "blocks.paragraph"],
				[`${mod} ⇧ 7 / 8 / 9`, "help.lists"],
				[`${mod} ↵`, "help.toggleTodo"],
				["Tab / ⇧ Tab", "help.indent"],
				["⇧ ↵", "help.lineBreak"],
			],
		],
		[
			"select",
			[
				["Esc", "help.selectBlock"],
				["⇧ ↑ / ↓", "help.extend"],
				[`⇧ ${t("help.click")}`, "help.extendTo"],
				[`${mod} A`, "help.selectAll"],
				[`${alt} ⇧ ↑ / ↓`, "help.move"],
				[`${mod} D`, "menu.duplicate"],
				["⌫", "menu.delete"],
			],
		],
		[
			"general",
			[
				[`${mod} Z`, "help.undo"],
				[`${mod} ⇧ Z`, "help.redo"],
				[`${mod} ⇧ 1–4`, "help.modes"],
				[`${mod} S`, "help.save"],
				...(hasVersions(store)
					? [[`${mod} ${alt} ⇧ H`, "versions.title"] as [string, string]]
					: []),
				[`${mod} /`, "help.title"],
				...added,
			],
		],
	];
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
					{groups.map(([group, rows]) => (
						<section key={group}>
							<h3>{t(`help.groups.${group}`)}</h3>
							{rows.map(([keys, label]) => (
								<div key={label + keys} className="fo-shortcut-row">
									<span>{t(label)}</span>
									<kbd>{keys}</kbd>
								</div>
							))}
						</section>
					))}
					<section className="fo-md-hints">
						<h3>{t("help.groups.markdown")}</h3>
						{[
							"# ",
							"## ",
							"- ",
							"1. ",
							"[] ",
							"> ",
							"!> ",
							"```",
							"---",
							"**text**",
							"*text*",
							"`code`",
							"~~text~~",
						].map((h) => (
							<kbd key={h}>{h}</kbd>
						))}
					</section>
				</div>
			</div>
		</div>,
		layer,
	);
}
