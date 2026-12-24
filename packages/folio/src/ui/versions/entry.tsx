import {
	type KeyboardEvent as ReactKeyboardEvent,
	useEffect,
	useRef,
} from "react";
import { useRuntime } from "../context";
import { LazyBoundary, LoadNotice, lazyPart } from "../LazyPart";
import { retryableImport } from "../lazyImport";
import { useVersionsView, type VersionsHost, versionsHostOf } from "./host";
import { VersionIcons } from "./icons";

/*
 * The light part of version history, in the editor's main chunk: the header
 * button and the shortcut. The overlay (history list, comparison, diff view)
 * is a separate chunk, fetched the first time the history opens; hovering
 * or focusing the button fetches it ahead.
 */
const loadOverlay = retryableImport(() => import("./VersionsOverlay"));
const LazyOpenOverlay = lazyPart(() =>
	loadOverlay().then((module) => module.OpenOverlay),
);
const preload = () => {
	void loadOverlay().catch(() => undefined);
};

/** Whether a keydown is the history shortcut: Ctrl/⌘ + Alt/⌥ + Shift + H. */
export function isHistoryShortcut(e: KeyboardEvent | ReactKeyboardEvent) {
	return (
		(e.metaKey || e.ctrlKey) && e.altKey && e.shiftKey && e.code === "KeyH"
	);
}

interface OverlayProps {
	confirm(message: string): Promise<boolean>;
	shortcuts?: boolean;
	/** For the host page: see `VersionsOptions`. */
	onOpen?(close: () => boolean): void;
	onClose?(): void;
}

function Overlay({
	host,
	confirm,
	shortcuts = true,
	onOpen,
	onClose,
}: OverlayProps & { host: VersionsHost }) {
	const { root } = useRuntime();
	const view = useVersionsView(host);

	const tell = useRef({ onOpen, onClose });
	tell.current = { onOpen, onClose };
	useEffect(() => {
		if (!view.open) return;
		tell.current.onOpen?.(() => host.back());
		return () => tell.current.onClose?.();
	}, [host, view.open]);

	useEffect(() => {
		const element = root.current;
		if (!element || !shortcuts || !view.enabled) return;
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.defaultPrevented || !isHistoryShortcut(e)) return;
			e.preventDefault();
			host.toggle();
		};
		element.addEventListener("keydown", onKeyDown);
		return () => element.removeEventListener("keydown", onKeyDown);
	}, [root, host, shortcuts, view.enabled]);

	const controller = host.current;
	if (!view.open) return null;
	const close = () => host.close();
	// Opened before the controller code arrived (or after it failed to).
	if (!controller)
		return (
			<LoadNotice
				part="versions"
				kind="overlay"
				failed={view.failed}
				onRetry={() => host.retry()}
				onClose={close}
			/>
		);
	return (
		<LazyBoundary part="versions" kind="overlay" onClose={close}>
			<LazyOpenOverlay
				key={view.generation}
				host={host}
				controller={controller}
				view={view}
				confirm={confirm}
			/>
		</LazyBoundary>
	);
}

/**
 * Version history over the whole editor: the history list, the comparison
 * and restore. Renders nothing while closed (the editor underneath stays
 * mounted and untouched). Also handles the history shortcut.
 */
export function VersionsOverlay(props: OverlayProps) {
	const { store } = useRuntime();
	const host = versionsHostOf(store);
	return host ? <Overlay host={host} {...props} /> : null;
}

/** The header button that opens and closes version history. */
export function HistoryButton() {
	const { store } = useRuntime();
	const host = versionsHostOf(store);
	return host ? <HistoryToggle host={host} /> : null;
}

function HistoryToggle({ host }: { host: VersionsHost }) {
	const { t, mac } = useRuntime();
	const view = useVersionsView(host);
	if (!view.enabled) return null;
	const shortcut = mac ? "⌘⌥⇧H" : "Ctrl+Alt+Shift+H";
	return (
		<button
			type="button"
			className={`fo-icon-btn${view.open ? " on" : ""}`}
			title={`${t("versions.title")}  ${shortcut}`}
			aria-label={t("versions.title")}
			aria-pressed={view.open}
			onPointerEnter={preload}
			onFocus={preload}
			onClick={() => host.toggle()}
		>
			<VersionIcons.History size={17} />
		</button>
	);
}
