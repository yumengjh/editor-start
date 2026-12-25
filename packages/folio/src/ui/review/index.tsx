import { useEffect, useRef, useState, useSyncExternalStore } from "react";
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
	if (!view?.bar || !view.groups.length) return null;
	if (mode !== "wysiwyg" && mode !== "split") return null;
	const { open, look, temporary, groups } = view;
	const now = !open || look === "before" ? "edit" : look;
	return (
		// biome-ignore lint/a11y/useSemanticElements: a switch, not fields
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
						<span className="fo-review-badge">{groups.length}</span>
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
	);
}

/** As long as it says that one just writes again. */
const OVER_MS = 2400;

/** The last one was decided. */
function ReviewOver() {
	const { t } = useRuntime();
	const apart = useReview()?.view.apart ?? false;
	const was = useRef(apart);
	const [over, setOver] = useState(false);
	useEffect(() => {
		const ended = was.current && !apart;
		was.current = apart;
		setOver(ended);
		if (!ended) return;
		const timer = setTimeout(() => setOver(false), OVER_MS);
		return () => clearTimeout(timer);
	}, [apart]);
	return over ? (
		<output className="fo-review-tip fo-review-over">{t("review.over")}</output>
	) : null;
}

/** The buttons to go through the changes, while there are some. */
export function ReviewControls() {
	const review = useReview();
	const mode = useEditor((s) => s.mode);
	const typing = useEditor((s) => s.activeId !== null);
	const shown =
		review?.view.bar &&
		review.view.groups.length &&
		(mode === "wysiwyg" || mode === "split");
	return (
		<>
			{shown ? (
				// On a phone the keyboard's toolbar has this place.
				<div
					className="fo-review-controls"
					data-typing={typing ? "" : undefined}
				>
					<review.layer.Bar view={review.view} />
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
