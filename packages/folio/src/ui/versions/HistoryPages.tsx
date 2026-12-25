import {
	type ReactNode,
	type RefObject,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import type { VersionController } from "../../versions/integration/controller";
import type { VersionInfo } from "../../versions/store/versionStore";
import { useRuntime } from "../context";
import { Dropdown, MenuItem } from "../Dropdown";
import { Leaving } from "../floating";
import { Icons } from "../icons";
import { type CompareState, CompareView } from "./CompareView";
import {
	dateFormats,
	type HistoryRow,
	historyRows,
	lengthChanges,
	type VersionFilter,
	versionKind,
} from "./format";
import {
	EditForm,
	FILTERS,
	moveFocus,
	useShownVersions,
	useVersionActions,
	type VersionActions,
	type VersionList,
} from "./HistoryPanel";
import type { VersionsHost, VersionsView } from "./host";
import { VersionIcons } from "./icons";

/** As long as the page moves; the stylesheet has the same. */
const MOVE_MS = 380;
/** With fewer versions than this all are seen at once: nothing to search. */
const SEARCH_FROM = 8;

type Sheet = "save" | "edit" | "compare";

/** The menu that is open. */
type Menu = { close(): void } | null;

/** A menu of a page: a step back closes it, and so does a tap beside it, only. */
function PageMenu({
	label,
	onMenu,
	children,
}: {
	label: string;
	onMenu(menu: Menu): void;
	children(close: () => void): ReactNode;
}) {
	return (
		<Dropdown
			className="fo-versions-menu"
			trigger={({ ref, open, toggle }) => (
				<>
					{open ? <span className="fo-versions-catch" /> : null}
					<button
						ref={ref}
						type="button"
						className={`fo-icon-btn${open ? " on" : ""}`}
						title={label}
						aria-label={label}
						aria-haspopup="menu"
						aria-expanded={open}
						onClick={toggle}
						onKeyDown={(e) => {
							// Escape closes the menu, not the page.
							if (open && e.key === "Escape") e.preventDefault();
						}}
					>
						<VersionIcons.More size={20} />
					</button>
				</>
			)}
		>
			{(close) => (
				<>
					<Tell onMenu={onMenu} close={close} />
					{children(close)}
				</>
			)}
		</Dropdown>
	);
}

function Tell({ onMenu, close }: { onMenu(menu: Menu): void; close(): void }) {
	// Before anything else can happen: the next step back is about what is open.
	useLayoutEffect(() => {
		onMenu({ close });
		return () => onMenu(null);
	}, [onMenu, close]);
	return null;
}

/** Something to fill in or choose from, over the page. */
function SheetPlace({
	label,
	side,
	root,
	onClose,
	children,
}: {
	label: string;
	/** Text is written at the top, where no keyboard covers it. */
	side: "top" | "bottom";
	root: RefObject<HTMLElement | null>;
	onClose(): void;
	children: ReactNode;
}) {
	const { t } = useRuntime();
	const place = useRef<HTMLDivElement>(null);
	// Read before the field inside takes the focus.
	const [before] = useState(() => document.activeElement);
	useEffect(
		() => () => {
			if (before instanceof HTMLElement && before.isConnected)
				before.focus({ preventScroll: true });
		},
		[before],
	);
	const sheet = (
		<div ref={place} className="fo-versions-sheet-place" data-side={side}>
			<button
				type="button"
				className="fo-versions-veil"
				tabIndex={-1}
				aria-label={t("versions.cancel")}
				onClick={onClose}
			/>
			<section className="fo-versions-sheet" aria-label={label}>
				<h3 className="fo-versions-sheet-title">{label}</h3>
				{children}
			</section>
		</div>
	);
	return root.current ? (
		<Leaving of={place} layer={root.current}>
			{sheet}
		</Leaving>
	) : (
		sheet
	);
}

/** One of a sheet's choices, or something to turn on. */
function Choice({
	role,
	checked,
	label,
	hint,
	onClick,
}: {
	role: "radio" | "switch";
	checked: boolean;
	label: string;
	hint?: string;
	onClick(): void;
}) {
	return (
		// biome-ignore lint/a11y/useAriaPropsSupportedByRole: both roles can be checked
		<button
			type="button"
			role={role}
			aria-checked={checked}
			className="fo-versions-choice"
			onClick={onClick}
		>
			<span className="fo-versions-choice-label">{label}</span>
			{hint ? <span className="fo-versions-choice-hint">{hint}</span> : null}
			{role === "switch" ? (
				<span className="fo-versions-toggle" />
			) : checked ? (
				<VersionIcons.Check size={18} />
			) : null}
		</button>
	);
}

/** Keeps `--fo-ver-keyboard` the height of what the keyboard covers. */
function useKeyboardRoom(root: RefObject<HTMLElement | null>) {
	useEffect(() => {
		const visible = window.visualViewport;
		if (!visible) return;
		const measure = () => {
			const element = root.current;
			if (!element) return;
			const field = document.activeElement?.matches("input, textarea");
			// Zoomed in with two fingers, less of the page is visible, too.
			const covered =
				field && visible.scale < 1.01
					? element.getBoundingClientRect().bottom -
						(visible.offsetTop + visible.height)
					: 0;
			element.style.setProperty(
				"--fo-ver-keyboard",
				`${Math.max(0, Math.round(covered))}px`,
			);
		};
		visible.addEventListener("resize", measure);
		visible.addEventListener("scroll", measure);
		return () => {
			visible.removeEventListener("resize", measure);
			visible.removeEventListener("scroll", measure);
		};
	}, [root]);
}

export interface HistoryPagesProps {
	/** The overlay. */
	root: RefObject<HTMLElement | null>;
	host: VersionsHost;
	controller: VersionController;
	view: VersionsView;
	list: VersionList;
	/** The version that is open. */
	info: VersionInfo | null;
	readOnly: boolean;
	/** Something to say for a moment. */
	notice: string | null;
	busy: boolean;
	onRestore(): void;
	onRestoreSome(): void;
	confirm(message: string): Promise<boolean>;
}

/**
 * The history where there is no room for two things side by side: a page with
 * all versions, and over it one with the version that was tapped.
 */
export function HistoryPages(props: HistoryPagesProps) {
	const { root, host, controller, view, list, info, readOnly, confirm } = props;
	const { t } = useRuntime();
	const actions = useVersionActions(controller, confirm);
	const [menu, setMenu] = useState<Menu>(null);
	const [sheet, setSheet] = useState<Sheet | null>(null);
	const [picking, setPicking] = useState(false);
	const [query, setQuery] = useState("");
	const { selected } = view;
	useKeyboardRoom(root);

	useLayoutEffect(() => {
		host.closeInner = () => {
			if (menu) menu.close();
			else if (sheet) setSheet(null);
			else if (picking) setPicking(false);
			else if (selected) host.showList();
			else if (query) setQuery("");
			else return false;
			return true;
		};
		return () => {
			host.closeInner = null;
		};
	}, [host, menu, sheet, picking, selected, query]);
	// Whether that takes the page away: then a host may let a finger move it.
	const leaves = !menu && !sheet && !picking && Boolean(selected || !query);

	// The page of a version stays as it was while it moves out.
	const open = selected && info ? { view: { ...view, selected }, info } : null;
	const last = useRef(open);
	if (open) last.current = open;
	const [gone, setGone] = useState(true);
	const page = open ?? (selected || gone ? null : last.current);
	const pageRef = useRef<HTMLElement>(null);
	const listRef = useRef<HTMLElement>(null);
	const shownId = open?.info.id;
	useLayoutEffect(() => {
		if (shownId) {
			setGone(false);
			pageRef.current
				?.querySelector<HTMLElement>(".fo-icon-btn")
				?.focus({ preventScroll: true });
			return;
		}
		const left = pageRef.current?.getBoundingClientRect().left;
		if (left === undefined) return;
		const all = listRef.current;
		const row = all?.querySelector<HTMLElement>(
			`[data-version-id="${CSS.escape(last.current?.info.id ?? "")}"] button`,
		);
		(row ?? all?.querySelector<HTMLElement>(".fo-icon-btn"))?.focus({
			preventScroll: true,
		});
		// The host may have moved it out already, along with a finger.
		const right = root.current?.getBoundingClientRect().right ?? 0;
		if (left >= right - 2) {
			setGone(true);
			return;
		}
		const timer = setTimeout(() => setGone(true), MOVE_MS);
		return () => clearTimeout(timer);
	}, [shownId, root]);

	// Opening the history is a page moving in as well.
	const [entering, setEntering] = useState(true);
	useEffect(() => {
		const timer = setTimeout(() => setEntering(false), MOVE_MS + 40);
		return () => clearTimeout(timer);
	}, []);

	const { save, edit } = actions;
	const notice =
		props.notice ??
		(actions.error && t("versions.error", { message: actions.error }));
	return (
		<>
			<ListPage
				ref={listRef}
				place={open ? "under" : "top"}
				entering={entering}
				host={host}
				list={list}
				readOnly={readOnly}
				persistent={view.persistent}
				error={actions.error}
				leaves={leaves}
				onMenu={setMenu}
				query={query}
				onQuery={setQuery}
				picking={picking}
				onPicking={setPicking}
				removeMany={actions.removeMany}
				onSave={() => setSheet("save")}
			/>
			{page ? (
				<VersionPage
					key={page.info.id}
					ref={pageRef}
					place={open ? "top" : "leaving"}
					{...page}
					host={host}
					controller={controller}
					list={list}
					readOnly={readOnly}
					actions={actions}
					leaves={leaves}
					onMenu={setMenu}
					notice={notice}
					busy={props.busy}
					onRestore={props.onRestore}
					onRestoreSome={props.onRestoreSome}
					onSheet={setSheet}
				/>
			) : null}
			{sheet === "save" ? (
				<SheetPlace
					label={t("versions.save")}
					side="top"
					root={root}
					onClose={() => setSheet(null)}
				>
					<EditForm
						initialName=""
						initialNote=""
						nameLabel={t("versions.save")}
						withNote={false}
						submitLabel={t("versions.saveConfirm")}
						onSubmit={(name) => {
							setSheet(null);
							save(name);
						}}
						onCancel={() => setSheet(null)}
					/>
				</SheetPlace>
			) : null}
			{sheet === "edit" && open ? (
				<SheetPlace
					label={t("versions.edit")}
					side="top"
					root={root}
					onClose={() => setSheet(null)}
				>
					<EditForm
						initialName={open.info.name ?? ""}
						initialNote={open.info.note ?? ""}
						nameLabel={t(
							open.info.name ? "versions.rename" : "versions.nameVersion",
						)}
						withNote
						submitLabel={t("versions.saveConfirm")}
						onSubmit={(name, note) => {
							setSheet(null);
							edit(open.info.id, name, note);
						}}
						onCancel={() => setSheet(null)}
					/>
				</SheetPlace>
			) : null}
			{sheet === "compare" && open ? (
				<SheetPlace
					label={t("versions.compareHow")}
					side="bottom"
					root={root}
					onClose={() => setSheet(null)}
				>
					<CompareChoices
						host={host}
						view={open.view}
						list={list}
						onDone={() => setSheet(null)}
					/>
				</SheetPlace>
			) : null}
		</>
	);
}

/** The name of a version, or when it was made. */
function useVersionLabel() {
	const { t } = useRuntime();
	const formats = useMemo(() => dateFormats(t), [t]);
	const when = (version: VersionInfo) =>
		`${formats.day(version.createdAt)} ${formats.time(version.createdAt)}`;
	return {
		formats,
		when,
		label: (version: VersionInfo) => version.name ?? when(version),
	};
}

/* ------------------------------ all versions ----------------------------- */

interface Day {
	key: string;
	time: number;
	rows: Exclude<HistoryRow, { kind: "day" }>[];
}

function ListPage({
	ref,
	place,
	entering,
	host,
	list,
	readOnly,
	persistent,
	error,
	leaves,
	onMenu,
	query,
	onQuery,
	picking,
	onPicking,
	removeMany,
	onSave,
}: {
	ref: RefObject<HTMLElement | null>;
	place: "top" | "under";
	entering: boolean;
	host: VersionsHost;
	list: VersionList;
	readOnly: boolean;
	persistent: boolean;
	error: string | null;
	leaves: boolean;
	onMenu(menu: Menu): void;
	query: string;
	onQuery(query: string): void;
	picking: boolean;
	onPicking(picking: boolean): void;
	removeMany: VersionActions["removeMany"];
	onSave(): void;
}) {
	const { t } = useRuntime();
	const { formats } = useVersionLabel();
	const [filter, setFilter] = useState<VersionFilter>("all");
	const [expanded, setExpanded] = useState<ReadonlySet<string>>(
		() => new Set(),
	);
	const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set());
	const { versions, hasMore, loading } = list;
	const { filtering, shown } = useShownVersions(list, filter, query);
	const locale = t("versions.locale");
	const lengths = useMemo(
		() => lengthChanges(versions, !hasMore && !loading),
		[versions, hasMore, loading],
	);
	const days = useMemo(() => {
		const days: Day[] = [];
		// Each one can be chosen: none hides in a run.
		for (const row of historyRows(
			shown,
			expanded,
			null,
			!filtering && !picking,
		))
			if (row.kind === "day")
				days.push({ key: row.key, time: row.time, rows: [] });
			else days[days.length - 1].rows.push(row);
		return days;
	}, [shown, expanded, filtering, picking]);
	const ids = shown.filter(({ id }) => picked.has(id)).map(({ id }) => id);

	const number = (count: number) => count.toLocaleString(locale);
	const length = (version: VersionInfo) => {
		const change = lengths.get(version.id);
		if (change === 0) return t("versions.sameLength");
		if (change === undefined || change === version.stats.chars)
			return t("versions.characters", { count: number(version.stats.chars) });
		return t(change > 0 ? "versions.longer" : "versions.shorter", {
			count: number(Math.abs(change)),
		});
	};
	const pick = (id: string) => {
		const next = new Set(picked);
		if (!next.delete(id)) next.add(id);
		setPicked(next);
	};
	const count = t("versions.count", { count: number(shown.length) });
	const searchable = versions.length >= SEARCH_FROM || hasMore || query !== "";

	return (
		<section
			ref={ref}
			className="fo-versions-page is-list"
			data-place={place}
			data-leaves={(place === "top" && leaves) || undefined}
			data-entering={entering || undefined}
			aria-label={t("versions.title")}
		>
			<header className="fo-versions-top">
				<button
					type="button"
					className="fo-icon-btn"
					data-autofocus=""
					title={t(picking ? "versions.cancel" : "versions.close")}
					aria-label={t(picking ? "versions.cancel" : "versions.close")}
					onClick={() => (picking ? onPicking(false) : host.close())}
				>
					{picking ? (
						<VersionIcons.Close size={20} />
					) : (
						<VersionIcons.Back size={20} />
					)}
				</button>
				<span className="fo-versions-grow" />
				{picking ? (
					<button
						type="button"
						className="fo-text-btn"
						onClick={() =>
							setPicked(
								new Set(
									ids.length === shown.length ? [] : shown.map(({ id }) => id),
								),
							)
						}
					>
						{t("versions.selectAll")}
					</button>
				) : (
					<PageMenu label={t("versions.more")} onMenu={onMenu}>
						{(close) => (
							<>
								<div className="fo-menu-group">{t("versions.filter")}</div>
								{FILTERS.map((value) => (
									<MenuItem
										key={value}
										icon={
											filter === value ? (
												<VersionIcons.Check size={16} />
											) : (
												<span />
											)
										}
										label={t(`versions.filters.${value}`)}
										checked={filter === value}
										onClick={() => {
											close();
											setFilter(value);
										}}
									/>
								))}
								{readOnly ? null : (
									<>
										<div className="fo-menu-sep" />
										<MenuItem
											icon={<Icons.SelectAll size={16} />}
											label={t("versions.selectMany")}
											disabled={!shown.length}
											onClick={() => {
												close();
												setPicked(new Set());
												onPicking(true);
											}}
										/>
									</>
								)}
							</>
						)}
					</PageMenu>
				)}
			</header>
			{/* biome-ignore lint/a11y/noStaticElementInteractions: arrow keys move between the buttons inside */}
			<div className="fo-versions-list" onKeyDown={moveFocus}>
				<h2 className="fo-versions-page-title">
					{picking
						? t("versions.picked", { count: ids.length })
						: t("versions.title")}
				</h2>
				{filter !== "all" ? (
					<button
						type="button"
						className="fo-versions-filtered"
						title={t("versions.clearFilter")}
						onClick={() => setFilter("all")}
					>
						{t("versions.filtered", {
							name: t(`versions.filters.${filter}`),
						})}
						{" · "}
						{count}
						<VersionIcons.Close size={14} aria-hidden="true" />
						<span className="fo-versions-sr">{t("versions.clearFilter")}</span>
					</button>
				) : shown.length && (!hasMore || filtering) ? (
					<p className="fo-versions-page-note">{count}</p>
				) : null}
				{error || list.error ? (
					<p className="fo-versions-error" role="alert">
						{t("versions.error", { message: error ?? list.error ?? "" })}
					</p>
				) : null}
				{days.map((day) => (
					<div key={day.key}>
						<h3 className="fo-versions-day">{formats.day(day.time)}</h3>
						<div className="fo-versions-card">
							{day.rows.map((row) => {
								if (row.kind === "run")
									return (
										<button
											key={row.key}
											type="button"
											className="fo-versions-run"
											data-nav=""
											aria-expanded={row.expanded}
											onClick={() => {
												const next = new Set(expanded);
												if (!next.delete(row.key)) next.add(row.key);
												setExpanded(next);
											}}
										>
											{t("versions.autoRun", { count: row.count })}
											<VersionIcons.ChevronDown
												size={16}
												className={
													row.expanded ? undefined : "fo-versions-closed"
												}
											/>
										</button>
									);
								const { version } = row;
								const { id, name, note, pinned } = version;
								const checked = picked.has(id);
								const time = formats.time(version.createdAt);
								return (
									<div
										key={row.key}
										className={`fo-versions-item${row.nested ? " nested" : ""}${name ? " manual" : ""}${picking && checked ? " picked" : ""}`}
										data-version-id={id}
									>
										<button
											type="button"
											className="fo-versions-pick"
											data-nav=""
											aria-pressed={picking ? checked : undefined}
											onClick={() => (picking ? pick(id) : host.select(id))}
										>
											{picking ? (
												<span
													className={`fo-versions-check${checked ? " on" : ""}`}
													aria-hidden="true"
												>
													{checked ? <VersionIcons.Check size={14} /> : null}
												</span>
											) : null}
											<span className="fo-versions-item-text">
												<span className="fo-versions-item-title">
													<span>{name ?? time}</span>
													{pinned ? (
														<VersionIcons.Pin
															size={14}
															className="fo-versions-pinned"
															aria-hidden={undefined}
															role="img"
															aria-label={t("versions.pinned")}
														/>
													) : null}
												</span>
												<span className="fo-versions-item-meta">
													{name ? `${time} · ` : ""}
													{versionKind(version, t)}
													{" · "}
													{length(version)}
													{note ? ` · ${note}` : ""}
												</span>
											</span>
										</button>
									</div>
								);
							})}
						</div>
					</div>
				))}
				{!versions.length && !list.error ? (
					<p className="fo-versions-blank">
						{t(loading ? "versions.loading" : "versions.emptyShort")}
					</p>
				) : null}
				{versions.length && !shown.length && !loading ? (
					<p className="fo-versions-blank">{t("versions.noMatch")}</p>
				) : null}
				{hasMore && !filtering ? (
					<button
						type="button"
						className="fo-text-btn fo-versions-more"
						data-nav=""
						disabled={loading}
						onClick={list.loadMore}
					>
						{t(loading ? "versions.loading" : "versions.loadMore")}
					</button>
				) : null}
				{persistent ? null : (
					<p className="fo-versions-page-note is-last">
						{t("versions.memoryNote")}
					</p>
				)}
			</div>
			{picking ? (
				<div className="fo-versions-bottom">
					<span className="fo-versions-grow" />
					<button
						type="button"
						className="fo-text-btn danger fo-versions-bulk-delete"
						disabled={!ids.length}
						onClick={() =>
							void removeMany(ids).then((removed) => {
								if (removed) onPicking(false);
							})
						}
					>
						<VersionIcons.Trash size={18} />
						{t("versions.deletePicked")}
					</button>
					<span className="fo-versions-grow" />
				</div>
			) : searchable || !readOnly ? (
				<div className="fo-versions-bottom">
					{searchable ? (
						<div className="fo-versions-search">
							<VersionIcons.Search size={18} />
							<input
								type="search"
								enterKeyHint="search"
								autoComplete="off"
								value={query}
								placeholder={t("versions.search")}
								aria-label={t("versions.search")}
								onChange={(e) => onQuery(e.target.value)}
								onKeyDown={(e) => {
									if (e.nativeEvent.isComposing) return;
									// What was found is there already: only the keyboard goes.
									if (e.key === "Enter") e.currentTarget.blur();
								}}
							/>
							{query ? (
								<button
									type="button"
									className="fo-icon-btn"
									aria-label={t("versions.clearFilter")}
									title={t("versions.clearFilter")}
									onClick={() => onQuery("")}
								>
									<VersionIcons.Close size={16} />
								</button>
							) : null}
						</div>
					) : (
						<span className="fo-versions-grow" />
					)}
					{readOnly ? null : (
						<button
							type="button"
							className="fo-text-btn primary fo-versions-save"
							title={t("versions.save")}
							aria-label={t("versions.save")}
							onClick={onSave}
						>
							<VersionIcons.Save size={20} />
						</button>
					)}
				</div>
			) : null}
		</section>
	);
}

/* ------------------------------- one version ----------------------------- */

function VersionPage({
	ref,
	place,
	view,
	info,
	host,
	controller,
	list,
	readOnly,
	actions,
	leaves,
	onMenu,
	notice,
	busy,
	onRestore,
	onRestoreSome,
	onSheet,
}: {
	ref: RefObject<HTMLElement | null>;
	place: "top" | "leaving";
	view: VersionsView & { selected: string };
	info: VersionInfo;
	host: VersionsHost;
	controller: VersionController;
	list: VersionList;
	readOnly: boolean;
	actions: VersionActions;
	leaves: boolean;
	onMenu(menu: Menu): void;
	notice: string | null;
	busy: boolean;
	onRestore(): void;
	onRestoreSome(): void;
	onSheet(sheet: Sheet): void;
}) {
	const { t } = useRuntime();
	const { label, when, formats } = useVersionLabel();
	const { preview, against } = view;
	const base = list.versions.find(({ id }) => id === view.base);
	const other =
		against === "version"
			? base
				? label(base)
				: t("versions.baseVersion")
			: t(against === "previous" ? "versions.previous" : "versions.current");
	const chars = t("versions.characters", {
		count: info.stats.chars.toLocaleString(t("versions.locale")),
	});

	const top = ({ known, position, total }: CompareState) => (
		<header className="fo-versions-top">
			<button
				type="button"
				className="fo-icon-btn"
				title={t("versions.title")}
				aria-label={t("versions.title")}
				onClick={() => host.showList()}
			>
				<VersionIcons.Back size={20} />
			</button>
			<div className="fo-versions-heading">
				<h2>{label(info)}</h2>
				<p>
					<span>
						{preview
							? info.name
								? when(info)
								: versionKind(info, t)
							: t("versions.against", { name: other })}
					</span>
					{preview ? null : (
						<span className="fo-versions-position" aria-live="polite">
							{total > 1
								? t("versions.position", { current: position + 1, total })
								: total
									? t("versions.summary", { count: total })
									: known
										? t("versions.noChanges")
										: ""}
						</span>
					)}
				</p>
			</div>
			<PageMenu label={t("versions.more")} onMenu={onMenu}>
				{(close) => {
					const item = (run: () => void) => () => {
						close();
						run();
					};
					return (
						<>
							<div className="fo-menu-group fo-versions-about">
								{formats.full(info.createdAt)}
								{" · "}
								{chars}
								{info.note ? <p>{info.note}</p> : null}
							</div>
							<MenuItem
								icon={<VersionIcons.Compare size={16} />}
								label={t("versions.compareHow")}
								onClick={item(() => onSheet("compare"))}
							/>
							{readOnly ? null : (
								<>
									<MenuItem
										icon={<VersionIcons.Restore size={16} />}
										label={t("versions.restoreSome")}
										onClick={item(onRestoreSome)}
									/>
									<MenuItem
										icon={<VersionIcons.Pen size={16} />}
										label={t("versions.edit")}
										onClick={item(() => onSheet("edit"))}
									/>
									<MenuItem
										icon={<VersionIcons.Pin size={16} />}
										label={t(info.pinned ? "versions.unpin" : "versions.pin")}
										onClick={item(() => actions.pin(info))}
									/>
								</>
							)}
							<MenuItem
								icon={<VersionIcons.Download size={16} />}
								label={t("versions.export")}
								onClick={item(() => actions.exportVersion(info))}
							/>
							{readOnly ? null : (
								<>
									<div className="fo-menu-sep" />
									<MenuItem
										icon={<VersionIcons.Trash size={16} />}
										label={t("versions.delete")}
										danger
										onClick={item(() => void actions.remove(info))}
									/>
								</>
							)}
						</>
					);
				}}
			</PageMenu>
		</header>
	);

	const bottom = ({ position, total, go }: CompareState) => (
		<div className="fo-versions-bottom">
			{notice ? <output className="fo-versions-notice">{notice}</output> : null}
			<div className="fo-versions-switch">
				<div className="fo-segmented">
					{([true, false] as const).map((value) => (
						<button
							key={String(value)}
							type="button"
							aria-pressed={preview === value}
							className={preview === value ? "on" : ""}
							onClick={() => host.setPreview(value)}
						>
							{t(value ? "versions.preview" : "versions.changes")}
						</button>
					))}
				</div>
				{/* Round and round: the narrowest phones only have the second one. */}
				{!preview && total > 1 ? (
					<>
						<button
							type="button"
							className="fo-icon-btn"
							title={t("versions.prevChange")}
							aria-label={t("versions.prevChange")}
							onClick={() => go((position + total - 1) % total)}
						>
							<VersionIcons.ChevronUp size={20} />
						</button>
						<button
							type="button"
							className="fo-icon-btn"
							title={t("versions.nextChange")}
							aria-label={t("versions.nextChange")}
							onClick={() => go((position + 1) % total)}
						>
							<VersionIcons.ChevronDown size={20} />
						</button>
					</>
				) : null}
			</div>
			{readOnly ? null : (
				<button
					type="button"
					className="fo-text-btn primary fo-versions-restore"
					title={t("versions.restore")}
					disabled={busy}
					onClick={onRestore}
				>
					{t("versions.restoreShort")}
				</button>
			)}
		</div>
	);

	return (
		<section
			ref={ref}
			className="fo-versions-page is-version"
			data-place={place}
			data-leaves={(place === "top" && leaves) || undefined}
			aria-label={label(info)}
		>
			<CompareView
				host={host}
				controller={controller}
				view={view}
				readOnly={readOnly}
				frame={{ top, bottom }}
			/>
		</section>
	);
}

/** What the version is compared with, and how. */
function CompareChoices({
	host,
	view,
	list,
	onDone,
}: {
	host: VersionsHost;
	view: VersionsView & { selected: string };
	list: VersionList;
	onDone(): void;
}) {
	const { t } = useRuntime();
	const { label, when } = useVersionLabel();
	const others = list.versions.filter(({ id }) => id !== view.selected);
	const choose = (run: () => void) => () => {
		run();
		host.setPreview(false);
		onDone();
	};
	return (
		<div className="fo-versions-choices">
			<div className="fo-versions-card">
				<Choice
					role="switch"
					checked={view.onlyChanges}
					label={t("versions.onlyChanges")}
					onClick={() => host.setOnlyChanges(!view.onlyChanges)}
				/>
				<Choice
					role="switch"
					checked={view.swapped}
					label={t("versions.reversed")}
					onClick={() => host.swap()}
				/>
			</div>
			<div role="radiogroup" aria-label={t("versions.compareWith")}>
				<div className="fo-versions-card">
					{(["current", "previous"] as const).map((value) => (
						<Choice
							key={value}
							role="radio"
							checked={view.against === value}
							label={t(`versions.${value}`)}
							onClick={choose(() => host.compareAgainst(value))}
						/>
					))}
				</div>
				{others.length ? (
					<>
						<h4 className="fo-versions-day">{t("versions.otherVersions")}</h4>
						<div className="fo-versions-card">
							{others.map((version) => (
								<Choice
									key={version.id}
									role="radio"
									checked={
										view.against === "version" && view.base === version.id
									}
									label={label(version)}
									hint={version.name ? when(version) : undefined}
									onClick={choose(() => host.compareWith(version.id))}
								/>
							))}
						</div>
					</>
				) : null}
			</div>
			{list.hasMore ? (
				<button
					type="button"
					className="fo-text-btn fo-versions-more"
					disabled={list.loading}
					onClick={list.loadMore}
				>
					{t(list.loading ? "versions.loading" : "versions.loadMore")}
				</button>
			) : null}
		</div>
	);
}
