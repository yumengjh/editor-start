import {
	type FormEvent,
	type KeyboardEvent,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import type { VersionController } from "../../versions/integration/controller";
import type { VersionInfo } from "../../versions/store/versionStore";
import { useRuntime } from "../context";
import { Dropdown, MenuItem } from "../Dropdown";
import {
	dateFormats,
	exportFileName,
	historyRows,
	matchesFilter,
	type VersionFilter,
	versionTitle,
} from "./format";
import type { VersionsHost, VersionsView } from "./host";
import { VersionIcons } from "./icons";

const PAGE = 50;

export interface VersionList {
	versions: VersionInfo[];
	hasMore: boolean;
	loading: boolean;
	error: string | null;
	loadMore(): void;
	/** Load every remaining page (for filtering and search). */
	loadAll(): void;
}

const message = (reason: unknown) =>
	reason instanceof Error ? reason.message : String(reason);

/** The newest versions, a page at a time, kept current with the controller. */
export function useVersionList(controller: VersionController): VersionList {
	const [state, setState] = useState<Omit<VersionList, "loadMore" | "loadAll">>(
		{
			versions: [],
			hasMore: false,
			loading: true,
			error: null,
		},
	);

	useEffect(() => {
		let active = true;
		setState((s) => ({ ...s, loading: true }));
		controller.list({ limit: PAGE + 1 }).then(
			(page) => {
				if (!active) return;
				setState({
					versions: page.slice(0, PAGE),
					hasMore: page.length > PAGE,
					loading: false,
					error: null,
				});
			},
			(reason: unknown) => {
				if (active)
					setState((s) => ({ ...s, loading: false, error: message(reason) }));
			},
		);
		const off = controller.subscribe((event) => {
			setState((s) => {
				if (event.type === "removed") {
					const versions = s.versions.filter((v) => v.id !== event.id);
					return versions.length === s.versions.length ? s : { ...s, versions };
				}
				const { version } = event;
				const at = s.versions.findIndex((v) => v.id === version.id);
				if (at >= 0) {
					const versions = s.versions.slice();
					versions[at] = version;
					return { ...s, versions };
				}
				if (event.type === "updated") return s;
				// Newest first; a version older than every loaded one is on a later page.
				const index = s.versions.findIndex(
					(v) => v.createdAt <= version.createdAt,
				);
				if (index < 0 && s.hasMore) return s;
				const versions = s.versions.slice();
				versions.splice(index < 0 ? versions.length : index, 0, version);
				return { ...s, versions };
			});
		});
		return () => {
			active = false;
			off();
		};
	}, [controller]);

	const load = (limit: number | undefined) => {
		const last = state.versions[state.versions.length - 1];
		if (!last || state.loading) return;
		setState((s) => ({ ...s, loading: true }));
		controller
			.list(
				limit === undefined
					? { before: last.id }
					: { before: last.id, limit: limit + 1 },
			)
			.then(
				(page) => {
					setState((s) => {
						const known = new Set(s.versions.map((v) => v.id));
						const taken = limit === undefined ? page : page.slice(0, limit);
						return {
							versions: [
								...s.versions,
								...taken.filter((v) => !known.has(v.id)),
							],
							hasMore: limit !== undefined && page.length > limit,
							loading: false,
							error: null,
						};
					});
				},
				(reason: unknown) => {
					setState((s) => ({ ...s, loading: false, error: message(reason) }));
				},
			);
	};

	return {
		...state,
		loadMore: () => load(PAGE),
		loadAll: () => load(undefined),
	};
}

/** Focus the next / previous item of the list with the arrow keys. */
export function moveFocus(e: KeyboardEvent<HTMLElement>) {
	const keys = ["ArrowDown", "ArrowUp", "Home", "End"];
	if (!keys.includes(e.key) || e.altKey || e.metaKey || e.ctrlKey) return;
	const items = Array.from(
		e.currentTarget.querySelectorAll<HTMLElement>("[data-nav]"),
	);
	if (!items.length) return;
	const at = items.indexOf(document.activeElement as HTMLElement);
	let next = 0;
	if (e.key === "End") next = items.length - 1;
	else if (e.key === "ArrowDown")
		next = at < 0 ? 0 : Math.min(at + 1, items.length - 1);
	else if (e.key === "ArrowUp") next = at < 0 ? 0 : Math.max(at - 1, 0);
	e.preventDefault();
	items[next].focus();
}

export function EditForm({
	initialName,
	initialNote,
	nameLabel,
	withNote,
	submitLabel,
	onSubmit,
	onCancel,
}: {
	initialName: string;
	initialNote: string;
	nameLabel: string;
	withNote: boolean;
	submitLabel: string;
	onSubmit(name: string, note: string): void;
	onCancel(): void;
}) {
	const { t } = useRuntime();
	const [name, setName] = useState(initialName);
	const [note, setNote] = useState(initialNote);
	const submit = (e: FormEvent) => {
		e.preventDefault();
		onSubmit(name, note);
	};
	const onEscape = (e: KeyboardEvent) => {
		if (e.key !== "Escape") return;
		e.preventDefault();
		e.stopPropagation();
		onCancel();
	};
	return (
		<form className="fo-versions-form" onSubmit={submit}>
			<input
				className="fo-versions-input"
				// biome-ignore lint/a11y/noAutofocus: the form opens on request, for typing the name
				autoFocus
				value={name}
				placeholder={t("versions.namePlaceholder")}
				aria-label={nameLabel}
				maxLength={120}
				onChange={(e) => setName(e.target.value)}
				onKeyDown={onEscape}
			/>
			{withNote ? (
				<textarea
					className="fo-versions-input fo-versions-note-input"
					value={note}
					rows={2}
					placeholder={t("versions.notePlaceholder")}
					aria-label={t("versions.note")}
					maxLength={1000}
					onChange={(e) => setNote(e.target.value)}
					onKeyDown={(e) => {
						if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit(e);
						else onEscape(e);
					}}
				/>
			) : null}
			<div className="fo-versions-form-actions">
				<button type="submit" className="fo-text-btn sm primary">
					{submitLabel}
				</button>
				<button type="button" className="fo-text-btn sm" onClick={onCancel}>
					{t("versions.cancel")}
				</button>
			</div>
		</form>
	);
}

/** Download text as a file. */
function download(name: string, text: string) {
	const url = URL.createObjectURL(
		new Blob([text], { type: "text/markdown;charset=utf-8" }),
	);
	const link = document.createElement("a");
	link.href = url;
	link.download = name;
	link.style.display = "none";
	document.body.append(link);
	link.click();
	link.remove();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export type VersionActions = ReturnType<typeof useVersionActions>;

/** What can be done with versions; `error` is what went wrong last. */
export function useVersionActions(
	controller: VersionController,
	confirm: (message: string) => Promise<boolean>,
) {
	const { t } = useRuntime();
	const [error, setError] = useState<string | null>(null);
	const run = (task: Promise<unknown>) => {
		setError(null);
		task.catch((reason: unknown) => setError(message(reason)));
	};
	return {
		error,
		save: (name: string) => run(controller.save(name)),
		edit: (id: string, name: string, note: string) =>
			run(controller.update(id, { name, note })),
		pin: (version: VersionInfo) =>
			run(controller.update(version.id, { pinned: !version.pinned })),
		async remove(version: VersionInfo) {
			if (await confirm(t("versions.confirmDelete")))
				run(controller.remove(version.id));
		},
		/** Returns whether they are gone. */
		async removeMany(ids: string[]) {
			if (!ids.length) return false;
			const count = ids.length;
			if (!(await confirm(t("versions.confirmDeleteMany", { count }))))
				return false;
			run(controller.remove(...ids));
			return true;
		},
		exportVersion: (version: VersionInfo) =>
			run(
				controller
					.exportMarkdown(version.id)
					.then((markdown) =>
						download(
							exportFileName(versionTitle(version, t), version.createdAt),
							markdown,
						),
					),
			),
	};
}

/** The versions that pass the filter and the search; `loadAll` as they need. */
export function useShownVersions(
	list: VersionList,
	filter: VersionFilter,
	query: string,
) {
	const { t } = useRuntime();
	const filtering = filter !== "all" || query.trim() !== "";
	// Filtering and search look at every version, not just the loaded pages.
	const { hasMore, loading, loadAll } = list;
	useEffect(() => {
		if (filtering && hasMore && !loading) loadAll();
	}, [filtering, hasMore, loading, loadAll]);
	const shown = useMemo(
		() =>
			filtering
				? list.versions.filter((version) =>
						matchesFilter(version, filter, query, versionTitle(version, t)),
					)
				: list.versions,
		[list.versions, filtering, filter, query, t],
	);
	return { filtering, shown };
}

export interface HistoryPanelProps {
	host: VersionsHost;
	controller: VersionController;
	view: VersionsView;
	list: VersionList;
	readOnly: boolean;
	confirm(message: string): Promise<boolean>;
}

export const FILTERS: readonly VersionFilter[] = [
	"all",
	"named",
	"auto",
	"pinned",
];

/**
 * The version list: newest first, by day, automatic runs folded; filter and
 * search; name, describe, pin, export, compare with and delete any version,
 * one or several at once.
 */
export function HistoryPanel({
	host,
	controller,
	view,
	list,
	readOnly,
	confirm,
}: HistoryPanelProps) {
	const { t } = useRuntime();
	const formats = useMemo(() => dateFormats(t), [t]);
	const [expanded, setExpanded] = useState<ReadonlySet<string>>(
		() => new Set(),
	);
	const [saving, setSaving] = useState(false);
	const [editing, setEditing] = useState<string | null>(null);
	const actions = useVersionActions(controller, confirm);
	const { error } = actions;
	const [filter, setFilter] = useState<VersionFilter>("all");
	const [query, setQuery] = useState("");
	const [picking, setPicking] = useState(false);
	const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set());
	const { filtering, shown } = useShownVersions(list, filter, query);
	/** The menu that is open. */
	const menu = useRef<{ id: string; close(): void } | null>(null);
	useEffect(() => {
		host.closeInner = () => {
			const { current } = menu;
			if (current) current.close();
			else if (editing || saving) {
				setEditing(null);
				setSaving(false);
			} else if (picking) setPicking(false);
			else return false;
			return true;
		};
		return () => {
			host.closeInner = null;
		};
	}, [host, editing, saving, picking]);

	const rows = useMemo(
		() => historyRows(shown, expanded, view.selected, !filtering),
		[shown, expanded, view.selected, filtering],
	);
	const locale = t("versions.locale");
	// Picked versions that still exist.
	const pickedIds = list.versions
		.filter((version) => picked.has(version.id))
		.map((version) => version.id);

	const save = (name: string) => {
		setSaving(false);
		actions.save(name);
	};
	const edit = (id: string, name: string, note: string) => {
		setEditing(null);
		actions.edit(id, name, note);
	};
	const removePicked = async () => {
		if (!(await actions.removeMany(pickedIds))) return;
		setPicking(false);
		setPicked(new Set());
	};
	const togglePick = (id: string) =>
		setPicked((previous) => {
			const next = new Set(previous);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});

	return (
		<aside className="fo-versions-side" aria-label={t("versions.title")}>
			{readOnly ? null : (
				<div className="fo-versions-side-head">
					{saving ? (
						<EditForm
							initialName=""
							initialNote=""
							nameLabel={t("versions.save")}
							withNote={false}
							submitLabel={t("versions.saveConfirm")}
							onSubmit={save}
							onCancel={() => setSaving(false)}
						/>
					) : (
						<button
							type="button"
							className="fo-text-btn fo-versions-save"
							onClick={() => setSaving(true)}
						>
							<VersionIcons.Save size={15} />
							{t("versions.save")}
						</button>
					)}
				</div>
			)}
			<div className="fo-versions-tools">
				<div className="fo-versions-search">
					<VersionIcons.Search size={14} />
					<input
						type="search"
						value={query}
						placeholder={t("versions.search")}
						aria-label={t("versions.search")}
						onChange={(e) => setQuery(e.target.value)}
						onKeyDown={(e) => {
							if (e.key === "Escape" && query) {
								e.preventDefault();
								e.stopPropagation();
								setQuery("");
							}
						}}
					/>
				</div>
				<div className="fo-versions-filter-row">
					<div className="fo-versions-filters">
						{FILTERS.map((value) => (
							<button
								key={value}
								type="button"
								aria-pressed={filter === value}
								className={filter === value ? "on" : ""}
								onClick={() => setFilter(value)}
							>
								{t(`versions.filters.${value}`)}
							</button>
						))}
					</div>
					{readOnly ? null : (
						<button
							type="button"
							className={`fo-text-btn sm fo-versions-pick-mode${picking ? " on" : ""}`}
							aria-pressed={picking}
							onClick={() => {
								setPicking(!picking);
								setPicked(new Set());
							}}
						>
							{picking ? t("versions.cancel") : t("versions.selectMany")}
						</button>
					)}
				</div>
			</div>
			{picking ? (
				<div className="fo-versions-bulk">
					<span>{t("versions.picked", { count: pickedIds.length })}</span>
					<button
						type="button"
						className="fo-text-btn sm danger fo-versions-bulk-delete"
						disabled={!pickedIds.length}
						onClick={() => void removePicked()}
					>
						<VersionIcons.Trash size={14} />
						{t("versions.deletePicked")}
					</button>
				</div>
			) : null}
			{error || list.error ? (
				<p className="fo-versions-error" role="alert">
					{t("versions.error", { message: error ?? list.error ?? "" })}
				</p>
			) : null}
			{/* biome-ignore lint/a11y/noStaticElementInteractions: arrow keys move between the buttons inside */}
			<div className="fo-versions-list" onKeyDown={moveFocus}>
				{rows.map((row) => {
					if (row.kind === "day")
						return (
							<h3 key={row.key} className="fo-versions-day">
								{formats.day(row.time)}
							</h3>
						);
					if (row.kind === "run")
						return (
							<button
								key={row.key}
								type="button"
								className="fo-versions-run"
								data-nav=""
								aria-expanded={row.expanded}
								onClick={() =>
									setExpanded((previous) => {
										const next = new Set(previous);
										if (row.expanded) next.delete(row.key);
										else next.add(row.key);
										return next;
									})
								}
							>
								<VersionIcons.ChevronDown
									size={14}
									className={row.expanded ? undefined : "fo-versions-closed"}
								/>
								{t("versions.autoRun", { count: row.count })}
							</button>
						);
					const { version } = row;
					const selected = version.id === view.selected;
					const isBase = version.id === view.base;
					const manual = version.kind === "manual";
					const named = Boolean(version.name);
					const checked = picked.has(version.id);
					return (
						<div
							key={row.key}
							className={`fo-versions-item${selected ? " on" : ""}${row.nested ? " nested" : ""}${manual || named ? " manual" : ""}${picking ? " picking" : ""}${checked ? " picked" : ""}`}
							data-version-id={version.id}
						>
							{editing === version.id ? (
								<EditForm
									initialName={version.name ?? ""}
									initialNote={version.note ?? ""}
									nameLabel={
										named ? t("versions.rename") : t("versions.nameVersion")
									}
									withNote
									submitLabel={t("versions.saveConfirm")}
									onSubmit={(name, note) => edit(version.id, name, note)}
									onCancel={() => setEditing(null)}
								/>
							) : (
								<>
									<button
										type="button"
										className="fo-versions-pick"
										data-nav=""
										aria-pressed={picking ? checked : selected}
										onClick={() =>
											picking ? togglePick(version.id) : host.select(version.id)
										}
										onKeyDown={(e) => {
											if (
												!readOnly &&
												!picking &&
												(e.key === "Delete" || e.key === "Backspace")
											) {
												e.preventDefault();
												void actions.remove(version);
											}
										}}
									>
										{picking ? (
											<span
												className={`fo-versions-check${checked ? " on" : ""}`}
												aria-hidden="true"
											>
												{checked ? <VersionIcons.Check size={12} /> : null}
											</span>
										) : null}
										<span className="fo-versions-item-text">
											<span className="fo-versions-item-title">
												{versionTitle(version, t)}
												{version.pinned ? (
													<VersionIcons.Pin
														size={12}
														className="fo-versions-pinned"
														aria-label={t("versions.pinned")}
													/>
												) : null}
												{isBase ? (
													<span className="fo-versions-tag">
														{t("versions.baseTag")}
													</span>
												) : null}
											</span>
											{version.note ? (
												<span className="fo-versions-item-note">
													{version.note}
												</span>
											) : null}
											<span className="fo-versions-item-meta">
												{formats.time(version.createdAt)}
												{" · "}
												{t("versions.characters", {
													count: version.stats.chars.toLocaleString(locale),
												})}
											</span>
										</span>
									</button>
									{picking ? null : (
										<div className="fo-versions-item-actions">
											{readOnly ? null : (
												<button
													type="button"
													className={`fo-icon-btn sm${version.pinned ? " on" : ""}`}
													title={
														version.pinned
															? t("versions.unpin")
															: t("versions.pin")
													}
													aria-label={
														version.pinned
															? t("versions.unpin")
															: t("versions.pin")
													}
													aria-pressed={Boolean(version.pinned)}
													onClick={() => actions.pin(version)}
												>
													<VersionIcons.Pin size={14} />
												</button>
											)}
											<Dropdown
												className="fo-versions-menu"
												trigger={({ ref, open, toggle }) => {
													const { id } = version;
													if (open) menu.current = { id, close: toggle };
													else if (menu.current?.id === id) menu.current = null;
													return (
														<button
															ref={ref}
															type="button"
															className={`fo-icon-btn sm${open ? " on" : ""}`}
															title={t("versions.more")}
															aria-label={t("versions.more")}
															aria-haspopup="menu"
															aria-expanded={open}
															onClick={toggle}
															onKeyDown={(e) => {
																// Escape closes the menu, not the history.
																if (open && e.key === "Escape")
																	e.preventDefault();
															}}
														>
															<VersionIcons.More size={14} />
														</button>
													);
												}}
											>
												{(close) => (
													<>
														{readOnly ? null : (
															<MenuItem
																icon={<VersionIcons.Pen size={15} />}
																label={t("versions.edit")}
																onClick={() => {
																	close();
																	setEditing(version.id);
																}}
															/>
														)}
														<MenuItem
															icon={<VersionIcons.Compare size={15} />}
															label={
																isBase
																	? t("versions.clearBase")
																	: t("versions.setBase")
															}
															disabled={!isBase && selected}
															onClick={() => {
																close();
																host.compareWith(isBase ? null : version.id);
															}}
														/>
														<MenuItem
															icon={<VersionIcons.Download size={15} />}
															label={t("versions.export")}
															onClick={() => {
																close();
																actions.exportVersion(version);
															}}
														/>
														{readOnly ? null : (
															<MenuItem
																icon={<VersionIcons.Trash size={15} />}
																label={t("versions.delete")}
																danger
																onClick={() => {
																	close();
																	void actions.remove(version);
																}}
															/>
														)}
													</>
												)}
											</Dropdown>
										</div>
									)}
								</>
							)}
						</div>
					);
				})}
				{list.loading && !list.versions.length ? (
					<p className="fo-versions-note">{t("versions.loading")}</p>
				) : null}
				{!list.loading && !list.versions.length && !list.error ? (
					<p className="fo-versions-note">{t("versions.empty")}</p>
				) : null}
				{filtering && list.versions.length && !shown.length && !list.loading ? (
					<p className="fo-versions-note">{t("versions.noMatch")}</p>
				) : null}
				{list.hasMore && !filtering ? (
					<button
						type="button"
						className="fo-text-btn sm fo-versions-more"
						data-nav=""
						disabled={list.loading}
						onClick={list.loadMore}
					>
						{list.loading ? t("versions.loading") : t("versions.loadMore")}
					</button>
				) : null}
			</div>
			{view.persistent ? null : (
				<p className="fo-versions-foot">{t("versions.memoryNote")}</p>
			)}
		</aside>
	);
}
