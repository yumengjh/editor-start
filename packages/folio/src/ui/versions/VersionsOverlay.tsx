import {
	type KeyboardEvent as ReactKeyboardEvent,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import type { VersionController } from "../../versions/integration/controller";
import type { VersionInfo } from "../../versions/store/versionStore";
import { useRuntime } from "../context";
import { CompareView } from "./CompareView";
import { dateFormats, versionTitle } from "./format";
import { HistoryPanel, useVersionList } from "./HistoryPanel";
import type { VersionsHost, VersionsView } from "./host";
import { VersionIcons } from "./icons";

const message = (reason: unknown) =>
	reason instanceof Error ? reason.message : String(reason);

/** Keep Tab inside the overlay. */
function trapFocus(e: ReactKeyboardEvent<HTMLElement>) {
	const container = e.currentTarget;
	const items = Array.from(
		container.querySelectorAll<HTMLElement>(
			"button:not(:disabled), input:not(:disabled), textarea:not(:disabled), [href], [tabindex]:not([tabindex='-1'])",
		),
	).filter((element) => element.getClientRects().length > 0);
	if (!items.length) return;
	const first = items[0];
	const last = items[items.length - 1];
	const active = document.activeElement;
	if (e.shiftKey && (active === first || !container.contains(active))) {
		e.preventDefault();
		last.focus();
	} else if (!e.shiftKey && active === last) {
		e.preventDefault();
		first.focus();
	}
}

/** The open history overlay. Loaded on first open (see entry.tsx). */
export function OpenOverlay({
	host,
	controller,
	view,
	confirm,
}: {
	host: VersionsHost;
	controller: VersionController;
	view: VersionsView;
	confirm(message: string): Promise<boolean>;
}) {
	const { t, options, store } = useRuntime();
	const readOnly = options.readOnly;
	const list = useVersionList(controller);
	const ref = useRef<HTMLDivElement>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const formats = useMemo(() => dateFormats(t), [t]);
	const { selected } = view;

	// Move focus in, and give it back on close.
	useLayoutEffect(() => {
		const previous =
			document.activeElement instanceof HTMLElement
				? document.activeElement
				: null;
		ref.current
			?.querySelector<HTMLElement>("[data-autofocus]")
			?.focus({ preventScroll: true });
		return () => {
			if (previous?.isConnected) previous.focus({ preventScroll: true });
		};
	}, []);

	// Inputs of read-only blocks (code language, image caption) report a
	// selection change as rows mount while scrolling; keep those events from
	// the editor's document-level selection listeners (the format toolbar).
	useEffect(() => {
		const root = ref.current;
		if (!root) return;
		const stop = (e: Event) => e.stopPropagation();
		root.addEventListener("selectionchange", stop);
		return () => root.removeEventListener("selectionchange", stop);
	}, []);

	// Hash the document while the user picks a version.
	useEffect(() => {
		void controller.comparer.warm(store.state.blocks).catch(() => undefined);
	}, [controller, store]);

	// Start with the newest version; drop a selection that no longer exists.
	const listed = list.versions.find((v) => v.id === selected) ?? null;
	const [fetched, setFetched] = useState<VersionInfo | null>(null);
	useEffect(() => {
		if (list.loading) return;
		if (selected === null) {
			if (list.versions.length) host.select(list.versions[0].id);
			return;
		}
		if (listed) return;
		let active = true;
		controller.get(selected).then((version) => {
			if (!active) return;
			if (version) setFetched(version);
			else host.select(null);
		});
		return () => {
			active = false;
		};
	}, [host, controller, selected, listed, list.loading, list.versions]);
	const info = listed ?? (fetched?.id === selected ? fetched : null);

	const restore = async () => {
		if (!selected || busy) return;
		if (!(await confirm(t("versions.confirmRestore")))) return;
		setBusy(true);
		setNotice(null);
		try {
			if (await controller.restore(selected)) host.close();
			else setNotice(t("versions.alreadyCurrent"));
		} catch (reason) {
			setNotice(t("versions.error", { message: message(reason) }));
		} finally {
			setBusy(false);
		}
	};

	const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
		if (e.key === "Escape" && !e.defaultPrevented) {
			e.preventDefault();
			host.close();
		} else if (e.key === "Tab") trapFocus(e);
	};

	return (
		<div
			ref={ref}
			className="fo-versions"
			role="dialog"
			aria-modal="true"
			aria-label={t("versions.title")}
			onKeyDown={onKeyDown}
		>
			<div className="fo-versions-bar">
				<button
					type="button"
					className="fo-icon-btn"
					data-autofocus=""
					title={`${t("versions.close")}  Esc`}
					aria-label={t("versions.close")}
					onClick={() => host.close()}
				>
					<VersionIcons.Back size={18} />
				</button>
				<h2 className="fo-versions-title">{t("versions.title")}</h2>
				{info ? (
					<span className="fo-versions-current">
						<span className="fo-versions-current-name">
							{versionTitle(info, t)}
						</span>
						<span className="fo-versions-current-when">
							{formats.full(info.createdAt)}
						</span>
					</span>
				) : null}
				<span className="fo-versions-grow" />
				{notice ? (
					<output className="fo-versions-notice">{notice}</output>
				) : null}
				{selected && !readOnly ? (
					<button
						type="button"
						className="fo-text-btn primary fo-versions-restore"
						disabled={busy}
						onClick={() => void restore()}
					>
						<VersionIcons.Restore size={15} />
						{t("versions.restore")}
					</button>
				) : null}
			</div>
			<div className="fo-versions-body">
				<main className="fo-versions-main">
					{selected ? (
						<CompareView
							host={host}
							controller={controller}
							view={{ ...view, selected }}
							readOnly={readOnly}
						/>
					) : (
						<div className="fo-versions-empty">
							<VersionIcons.History size={28} />
							<p>
								{list.loading ? t("versions.loading") : t("versions.select")}
							</p>
						</div>
					)}
				</main>
				<HistoryPanel
					host={host}
					controller={controller}
					view={view}
					list={list}
					readOnly={readOnly}
					confirm={confirm}
				/>
			</div>
		</div>
	);
}
