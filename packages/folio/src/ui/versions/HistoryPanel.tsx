import {
	type FormEvent,
	type KeyboardEvent,
	useEffect,
	useMemo,
	useState,
} from "react";
import type { VersionController } from "../../versions/integration/controller";
import type { VersionInfo } from "../../versions/store/versionStore";
import { useRuntime } from "../context";
import { dateFormats, historyRows, versionTitle } from "./format";
import type { VersionsHost, VersionsView } from "./host";
import { VersionIcons } from "./icons";

const PAGE = 50;

export interface VersionList {
	versions: VersionInfo[];
	hasMore: boolean;
	loading: boolean;
	error: string | null;
	loadMore(): void;
}

const message = (reason: unknown) =>
	reason instanceof Error ? reason.message : String(reason);

/** The newest versions, a page at a time, kept current with the controller. */
export function useVersionList(controller: VersionController): VersionList {
	const [state, setState] = useState<Omit<VersionList, "loadMore">>({
		versions: [],
		hasMore: false,
		loading: true,
		error: null,
	});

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
				if (event.type === "renamed") return s;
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

	const loadMore = () => {
		const last = state.versions[state.versions.length - 1];
		if (!last || state.loading) return;
		setState((s) => ({ ...s, loading: true }));
		controller.list({ before: last.id, limit: PAGE + 1 }).then(
			(page) => {
				setState((s) => {
					const known = new Set(s.versions.map((v) => v.id));
					return {
						versions: [
							...s.versions,
							...page.slice(0, PAGE).filter((v) => !known.has(v.id)),
						],
						hasMore: page.length > PAGE,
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

	return { ...state, loadMore };
}

/** Focus the next / previous item of the list with the arrow keys. */
function moveFocus(e: KeyboardEvent<HTMLElement>) {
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

function NameForm({
	initial,
	label,
	submitLabel,
	onSubmit,
	onCancel,
}: {
	initial: string;
	label: string;
	submitLabel: string;
	onSubmit(name: string): void;
	onCancel(): void;
}) {
	const { t } = useRuntime();
	const [name, setName] = useState(initial);
	const submit = (e: FormEvent) => {
		e.preventDefault();
		onSubmit(name);
	};
	return (
		<form className="fo-versions-form" onSubmit={submit}>
			<input
				className="fo-versions-input"
				// biome-ignore lint/a11y/noAutofocus: the form opens on request, for typing the name
				autoFocus
				value={name}
				placeholder={t("versions.namePlaceholder")}
				aria-label={label}
				maxLength={120}
				onChange={(e) => setName(e.target.value)}
				onKeyDown={(e) => {
					if (e.key !== "Escape") return;
					e.preventDefault();
					e.stopPropagation();
					onCancel();
				}}
			/>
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

export interface HistoryPanelProps {
	host: VersionsHost;
	controller: VersionController;
	view: VersionsView;
	list: VersionList;
	readOnly: boolean;
	confirm(message: string): Promise<boolean>;
}

/** The version list: newest first, by day, automatic runs folded. */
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
	const [error, setError] = useState<string | null>(null);
	const rows = useMemo(
		() => historyRows(list.versions, expanded, view.selected),
		[list.versions, expanded, view.selected],
	);
	const locale = t("versions.locale");

	const run = (task: Promise<unknown>) => {
		setError(null);
		task.catch((reason: unknown) => setError(message(reason)));
	};
	const save = (name: string) => {
		setSaving(false);
		run(controller.save(name));
	};
	const rename = (id: string, name: string) => {
		setEditing(null);
		run(controller.rename(id, name));
	};
	const remove = async (version: VersionInfo) => {
		if (!(await confirm(t("versions.confirmDelete")))) return;
		if (view.selected === version.id) host.select(null);
		run(controller.remove(version.id));
	};

	return (
		<aside className="fo-versions-side" aria-label={t("versions.title")}>
			{readOnly ? null : (
				<div className="fo-versions-side-head">
					{saving ? (
						<NameForm
							initial=""
							label={t("versions.save")}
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
					const manual = version.kind === "manual";
					return (
						<div
							key={row.key}
							className={`fo-versions-item${selected ? " on" : ""}${row.nested ? " nested" : ""}${manual ? " manual" : ""}`}
							data-version-id={version.id}
						>
							{editing === version.id ? (
								<NameForm
									initial={version.name ?? ""}
									label={
										manual ? t("versions.rename") : t("versions.nameVersion")
									}
									submitLabel={t("versions.saveConfirm")}
									onSubmit={(name) => rename(version.id, name)}
									onCancel={() => setEditing(null)}
								/>
							) : (
								<>
									<button
										type="button"
										className="fo-versions-pick"
										data-nav=""
										aria-pressed={selected}
										onClick={() => host.select(version.id)}
										onKeyDown={(e) => {
											if (
												!readOnly &&
												manual &&
												(e.key === "Delete" || e.key === "Backspace")
											) {
												e.preventDefault();
												void remove(version);
											}
										}}
									>
										<span className="fo-versions-item-title">
											{versionTitle(version, t)}
										</span>
										<span className="fo-versions-item-meta">
											{formats.time(version.createdAt)}
											{" · "}
											{t("versions.characters", {
												count: version.stats.chars.toLocaleString(locale),
											})}
										</span>
									</button>
									{readOnly ? null : (
										<div className="fo-versions-item-actions">
											<button
												type="button"
												className="fo-icon-btn sm"
												title={
													manual
														? t("versions.rename")
														: t("versions.nameVersion")
												}
												aria-label={
													manual
														? t("versions.rename")
														: t("versions.nameVersion")
												}
												onClick={() => setEditing(version.id)}
											>
												<VersionIcons.Pen size={14} />
											</button>
											{manual ? (
												<button
													type="button"
													className="fo-icon-btn sm"
													title={t("versions.delete")}
													aria-label={t("versions.delete")}
													onClick={() => void remove(version)}
												>
													<VersionIcons.Trash size={14} />
												</button>
											) : null}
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
				{list.hasMore ? (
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
