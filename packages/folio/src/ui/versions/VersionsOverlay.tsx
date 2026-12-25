import {
	type KeyboardEvent as ReactKeyboardEvent,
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
import { Leaving } from "../floating";
import { CompareView } from "./CompareView";
import { dateFormats, versionTitle } from "./format";
import { HistoryPages } from "./HistoryPages";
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
	).filter(
		(element) =>
			element.getClientRects().length > 0 &&
			getComputedStyle(element).visibility !== "hidden",
	);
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

/** Narrower than this, the list and a version are pages of their own. */
const PAGES_BELOW = 720;
/** So does a phone on its side: wide, with little height to share. */
const LOW = 480;
const NOTICE_MS = 4000;

/** Whether there is only room for one thing at a time; null before measuring. */
function usePaged(ref: RefObject<HTMLElement | null>) {
	const [paged, setPaged] = useState<boolean | null>(null);
	useLayoutEffect(() => {
		const element = ref.current;
		if (!element) return;
		let width = -1;
		const measure = () => {
			// A keyboard takes from the height, and is no reason to change.
			if (element.clientWidth === width) return;
			width = element.clientWidth;
			setPaged(
				width <= PAGES_BELOW ||
					(element.clientHeight <= LOW &&
						window.matchMedia("(pointer: coarse)").matches),
			);
		};
		measure();
		if (typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(measure);
		observer.observe(element);
		return () => observer.disconnect();
	}, [ref]);
	return paged;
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
	const { t, options, store, root, review } = useRuntime();
	const readOnly = options.readOnly;
	const list = useVersionList(controller);
	const ref = useRef<HTMLDivElement>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const formats = useMemo(() => dateFormats(t), [t]);
	const { selected } = view;
	const paged = usePaged(ref);
	const ready = paged !== null;

	// Move focus in, and give it back on close.
	useLayoutEffect(() => {
		if (!ready) return;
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
	}, [ready]);

	// Inputs of read-only blocks (code, image caption) report a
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
		if (list.loading || !ready) return;
		if (selected === null) {
			if (list.versions.length && !paged) host.select(list.versions[0].id);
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
	}, [
		host,
		controller,
		selected,
		listed,
		list.loading,
		list.versions,
		ready,
		paged,
	]);
	const info = listed ?? (fetched?.id === selected ? fetched : null);

	// Over a page it goes by itself.
	useEffect(() => {
		if (!paged || !notice) return;
		const timer = setTimeout(() => setNotice(null), NOTICE_MS);
		return () => clearTimeout(timer);
	}, [paged, notice]);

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

	/** Back in the text, where each change is accepted or left. */
	const restoreSome = async () => {
		if (!selected || busy) return;
		setBusy(true);
		setNotice(null);
		try {
			const changes = await controller.changesTo(selected);
			if (!changes.length) return setNotice(t("versions.alreadyCurrent"));
			host.close();
			await review.show(
				[{ id: `version:${selected}`, by: t("versions.title"), changes }],
				{ temporary: true },
			);
		} catch (reason) {
			setNotice(t("versions.error", { message: message(reason) }));
		} finally {
			setBusy(false);
		}
	};

	const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
		if (e.key === "Escape" && !e.defaultPrevented) {
			e.preventDefault();
			if (paged) host.back();
			else host.close();
		} else if (e.key === "Tab") trapFocus(e);
	};

	const overlay = (
		<div
			ref={ref}
			className={`fo-versions${paged ? " is-paged" : ""}`}
			role="dialog"
			aria-modal="true"
			aria-label={t("versions.title")}
			onKeyDown={onKeyDown}
		>
			{paged ? (
				<HistoryPages
					root={ref}
					host={host}
					controller={controller}
					view={view}
					list={list}
					info={info}
					readOnly={readOnly}
					notice={notice}
					busy={busy}
					onRestore={() => void restore()}
					onRestoreSome={() => void restoreSome()}
					confirm={confirm}
				/>
			) : null}
			{paged === false ? (
				<>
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
								className="fo-text-btn fo-versions-some"
								title={t("versions.restoreSomeHint")}
								disabled={busy}
								onClick={() => void restoreSome()}
							>
								{t("versions.restoreSome")}
							</button>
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
										{list.loading
											? t("versions.loading")
											: t("versions.select")}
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
				</>
			) : null}
		</div>
	);
	return root.current ? (
		<Leaving of={ref} layer={root.current}>
			{overlay}
		</Leaving>
	) : (
		overlay
	);
}
