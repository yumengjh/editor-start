import { useSyncExternalStore } from "react";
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

/** The buttons to go through the changes, while there are some. */
export function ReviewControls() {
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
