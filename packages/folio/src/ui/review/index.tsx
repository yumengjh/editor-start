import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useEditor, useRuntime } from "../context";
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

/** That what is written now is marked, or at least that changes are shown: said while one writes. */
export function ReviewSign() {
	const { t } = useRuntime();
	const view = useReview()?.view;
	if (!view?.reviewing) return null;
	return (
		<output className="fo-review-tip fo-review-sign">
			{t(view.marking ? "review.marking" : "review.reviewing")}
		</output>
	);
}

/** As long as it says that one just writes again. */
const OVER_MS = 2400;

/** The last one was decided, or they were put away. */
function ReviewOver() {
	const { t } = useRuntime();
	const marking = useReview()?.view.marking ?? false;
	const was = useRef(marking);
	const [over, setOver] = useState(false);
	useEffect(() => {
		const ended = was.current && !marking;
		was.current = marking;
		setOver(ended);
		if (!ended) return;
		const timer = setTimeout(() => setOver(false), OVER_MS);
		return () => clearTimeout(timer);
	}, [marking]);
	return over ? (
		<output className="fo-review-tip fo-review-over">{t("review.over")}</output>
	) : null;
}

/** The buttons to go through the changes, while there are some. */
export function ReviewControls() {
	return (
		<>
			<ReviewButtons />
			<ReviewOver />
		</>
	);
}

function ReviewButtons() {
	const review = useReview();
	const mode = useEditor((s) => s.mode);
	if (!review?.view.bar || !review.view.groups.length) return null;
	if (mode !== "wysiwyg" && mode !== "split") return null;
	const { Bar } = review.layer;
	return <Bar view={review.view} />;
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
