import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { OWN } from "../../review/types";
import { useEditor, useRuntime } from "../context";
import { keepCaret } from "../domView";
import { Icons } from "../icons";
import type { ShownRecords, ShownReview } from "./host";

/** The changes to show, for the block list. */
export function useReview(): ShownReview | null {
	const { review } = useRuntime();
	return useSyncExternalStore(
		review.subscribe,
		review.getShown,
		review.getShown,
	);
}

const VIEWS = ["edit", "diff", "after"] as const;

/**
 * One switch, always there while changes wait: just writing, the changes in
 * the text, or how it would be. Above the keyboard's toolbar while one writes.
 */
export function ReviewSwitch() {
	const { t, review } = useRuntime();
	const view = useReview()?.view;
	const mode = useEditor((s) => s.mode);
	const activeId = useEditor((s) => s.activeId);
	if (!view?.bar || !view.groups.length) return null;
	if (mode !== "wysiwyg" && mode !== "split") return null;
	const { open, look, temporary, count } = view;
	const now = !open || look === "before" ? "edit" : look;
	const writes =
		open &&
		look === "diff" &&
		activeId !== null &&
		view.rows.get(activeId)?.own?.set.id === OWN;
	return (
		<div className="fo-review-look">
			{/* biome-ignore lint/a11y/useSemanticElements: a switch, not fields */}
			<div
				className="fo-review-switch"
				role="group"
				aria-label={t("review.look.title")}
				onMouseDown={keepCaret}
				onKeyDown={(e) => {
					if (e.key === "Enter" || e.key === " ") e.stopPropagation();
				}}
			>
				{VIEWS.map((each) => (
					<button
						key={each}
						type="button"
						aria-pressed={now === each}
						onClick={() => now !== each && review.see(each)}
					>
						{t(`review.look.${each}`)}
						{each === "diff" && now !== "diff" ? (
							<span className="fo-review-badge">{count}</span>
						) : null}
					</button>
				))}
				{temporary ? (
					<button
						type="button"
						className="fo-review-end"
						title={t("review.end")}
						aria-label={t("review.end")}
						onClick={() => review.close()}
					>
						<Icons.Close size={16} />
					</button>
				) : null}
			</div>
			{writes ? (
				// No sign: a tick would be taken for accepting it.
				<button
					type="button"
					className="fo-review-done"
					title={`${t("review.done")}  Esc`}
					onMouseDown={keepCaret}
					onClick={() => review.stopWriting()}
				>
					{t("review.done")}
				</button>
			) : null}
		</div>
	);
}

/** On a phone, above the keyboard's toolbar: the switch, and what is said about what one writes in. */
export function ReviewDock() {
	const review = useReview();
	const reads = review?.view.open && review.view.look === "diff";
	return (
		<div className="fo-review-dock">
			{reads ? <review.layer.Below view={review.view} typing /> : null}
			<ReviewSwitch />
		</div>
	);
}

/** As long as it says that one just writes again; longer where that can be taken back. */
const OVER_MS = 2400;
const BACK_MS = 9000;

/** The last one was decided. */
function ReviewOver() {
	const { t, options } = useRuntime();
	const shown = useReview();
	const waits = Boolean(shown?.view.groups.length);
	const apart = shown?.view.apart ?? false;
	const back = Boolean(shown?.view.steps.length) && !options.readOnly;
	const was = useRef({ waits, apart });
	const blocks = useEditor((s) => s.blocks);
	const latest = useRef(blocks);
	latest.current = blocks;
	const [over, setOver] = useState<{ marked: boolean; blocks: unknown } | null>(
		null,
	);
	useEffect(() => {
		const before = was.current;
		was.current = { waits, apart };
		const ended = before.waits && !waits;
		setOver(
			ended && (before.apart || back)
				? { marked: before.apart, blocks: latest.current }
				: null,
		);
		if (!ended) return;
		const timer = setTimeout(() => setOver(null), back ? BACK_MS : OVER_MS);
		return () => clearTimeout(timer);
	}, [waits, apart, back]);
	// Whoever writes on has moved on.
	if (!over || !shown || over.blocks !== blocks) return null;
	const { BackButton } = shown.layer;
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: a press on it leaves the caret in the text
		<div
			className="fo-review-tip fo-review-over"
			style={{ animationDuration: `${back ? BACK_MS : OVER_MS}ms` }}
			onMouseDown={keepCaret}
		>
			<output>{t(over.marked ? "review.over" : "review.allDone")}</output>
			{back ? (
				<BackButton view={shown.view} label={t("review.takeBack")} />
			) : null}
		</div>
	);
}

/** The buttons to go through the changes, while there are some. */
export function ReviewControls() {
	const review = useReview();
	const mode = useEditor((s) => s.mode);
	const typing = useEditor((s) => s.activeId !== null);
	const there =
		review?.view.groups.length && (mode === "wysiwyg" || mode === "split")
			? review
			: null;
	const shown = there?.view.bar;
	const { guide } = there ?? {};
	return (
		<>
			{there && (shown || guide) ? (
				// On a phone the keyboard's toolbar has this place.
				<div
					className="fo-review-controls"
					data-typing={typing ? "" : undefined}
				>
					{guide ? (
						<there.layer.FollowOn view={there.view} guide={guide} />
					) : null}
					{shown ? <there.layer.Bar view={there.view} /> : null}
					<ReviewSwitch />
				</div>
			) : null}
			<ReviewOver />
		</>
	);
}

/** What was decided so far, while its page is open. */
export function RecordsOverlay() {
	const { review } = useRuntime();
	const shown = useSyncExternalStore<ShownRecords | null>(
		review.subscribe,
		review.getPage,
		review.getPage,
	);
	if (!shown) return null;
	const { Records } = shown.page;
	return <Records shown={shown} />;
}
