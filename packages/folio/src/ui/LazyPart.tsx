import {
	Component,
	type ComponentType,
	type ErrorInfo,
	lazy,
	type ReactNode,
	Suspense,
	useEffect,
	useState,
} from "react";
import { useRuntime } from "./context";

/*
 * Parts of the editor that are downloaded on first use (version history,
 * source view, find, windowing) show a notice while the download takes a
 * moment and a retry when it fails, instead of nothing or a crashed editor.
 */

/** Parts whose download failed, reset when the user retries. */
const failedParts = new Set<() => void>();

/** Start failed downloads over: React keeps a rejected lazy component rejected. */
function resetFailedParts() {
	for (const reset of failedParts) reset();
	failedParts.clear();
}

/** A lazily loaded component whose failed download can be retried. */
export function lazyPart<P extends object>(
	load: () => Promise<ComponentType<P>>,
): ComponentType<P> {
	const make = () =>
		lazy(() =>
			load().then(
				(component) => ({ default: component }),
				(error: unknown) => {
					// Keep this one rejected so the error reaches the boundary;
					// a retry swaps in a fresh one.
					failedParts.add(reset);
					throw error;
				},
			),
		);
	let current = make();
	function reset() {
		current = make();
	}
	return function LazyPart(props: P) {
		const Loaded = current;
		return <Loaded {...props} />;
	};
}

export type LazyPartName = "versions" | "source" | "find" | "longDoc";
/** Where the notice sits: over the editor, filling the view, in the block list, or as a small floating panel. */
export type NoticeKind = "overlay" | "fill" | "inline" | "floating";

/** Show nothing for a quick download; say it is loading after this long. */
const SHOW_AFTER_MS = 300;
/** Say the connection seems slow after this long. */
const SLOW_AFTER_MS = 6000;

export function LoadNotice({
	part,
	kind,
	failed = false,
	onRetry,
	onClose,
}: {
	part: LazyPartName;
	kind: NoticeKind;
	failed?: boolean;
	onRetry?(): void;
	onClose?(): void;
}) {
	const { t } = useRuntime();
	const [stage, setStage] = useState<"hidden" | "loading" | "slow">("hidden");
	useEffect(() => {
		if (failed) return;
		const show = setTimeout(() => setStage("loading"), SHOW_AFTER_MS);
		const slow = setTimeout(() => setStage("slow"), SLOW_AFTER_MS);
		return () => {
			clearTimeout(show);
			clearTimeout(slow);
		};
	}, [failed]);
	const name = t(`lazy.parts.${part}`);
	if (failed) {
		return (
			<div
				className={`fo-load-notice ${kind}`}
				data-state="failed"
				role="alert"
			>
				<div className="fo-load-card">
					<p>{t("lazy.failed", { part: name })}</p>
					<div className="fo-load-actions">
						{onRetry ? (
							<button
								type="button"
								className="fo-text-btn sm primary"
								onClick={onRetry}
							>
								{t("lazy.retry")}
							</button>
						) : null}
						{onClose ? (
							<button
								type="button"
								className="fo-text-btn sm"
								onClick={onClose}
							>
								{t("lazy.close")}
							</button>
						) : null}
					</div>
				</div>
			</div>
		);
	}
	return (
		<output
			className={`fo-load-notice ${kind}`}
			data-state={stage}
			aria-live="polite"
			aria-busy="true"
		>
			{stage === "hidden" ? null : (
				<div className="fo-load-card">
					<span className="fo-load-spinner" aria-hidden="true" />
					<p>
						{t(stage === "slow" ? "lazy.slow" : "lazy.loading", { part: name })}
					</p>
					{stage === "slow" && onClose ? (
						<div className="fo-load-actions">
							<button
								type="button"
								className="fo-text-btn sm"
								onClick={onClose}
							>
								{t("lazy.close")}
							</button>
						</div>
					) : null}
				</div>
			)}
		</output>
	);
}

class Catch extends Component<
	{ children: ReactNode; fallback(retry: () => void): ReactNode },
	{ failed: boolean }
> {
	state = { failed: false };
	constructor(props: {
		children: ReactNode;
		fallback(retry: () => void): ReactNode;
	}) {
		super(props);
		// Showing a part again (reopening history, switching back to source)
		// is a new attempt: start a failed download over.
		resetFailedParts();
	}
	static getDerivedStateFromError() {
		return { failed: true };
	}
	componentDidCatch(error: unknown, info: ErrorInfo) {
		// Keep the cause visible to developers; the user sees the notice.
		console.error("Folio: a part of the editor failed to load", error, info);
	}
	render() {
		return this.state.failed
			? this.props.fallback(() => {
					resetFailedParts();
					this.setState({ failed: false });
				})
			: this.props.children;
	}
}

/** Loading notice while a lazy part downloads; a retry if the download fails. */
export function LazyBoundary({
	part,
	kind,
	onClose,
	children,
}: {
	part: LazyPartName;
	kind: NoticeKind;
	onClose?(): void;
	children: ReactNode;
}) {
	return (
		<Catch
			fallback={(retry) => (
				<LoadNotice
					part={part}
					kind={kind}
					failed
					onRetry={retry}
					onClose={onClose}
				/>
			)}
		>
			<Suspense
				fallback={<LoadNotice part={part} kind={kind} onClose={onClose} />}
			>
				{children}
			</Suspense>
		</Catch>
	);
}
