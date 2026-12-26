import { type ReactNode, useSyncExternalStore } from "react";
import { useEditor, useRuntime } from "../context";
import type { ShownReview } from "../review/host";
import { ownersOf, type ShownAnnotations } from "./host";

export function useAnnotations(): ShownAnnotations | null {
	const { annotations } = useRuntime();
	return useSyncExternalStore(
		annotations.subscribe,
		annotations.getShown,
		annotations.getShown,
	);
}

/** What there is to decide on because of an annotation, for its card. */
export type JoinedReview = (
	key: string,
	where: "beside" | "below",
) => ReactNode;

function joinedIn(
	review: ShownReview | null,
	owners: ReadonlyMap<string, string>,
): JoinedReview {
	return (key, where) => {
		if (!review?.view.open || review.view.look !== "diff") return null;
		const blocks = [...owners].flatMap(([id, owner]) =>
			owner === key ? id : [],
		);
		if (!blocks.length) return null;
		const { Joined } = review.layer;
		return <Joined view={review.view} blocks={blocks} where={where} />;
	};
}

/**
 * The cards beside the text: of the review and of plugins, in one column. It
 * stays the same element when one of them comes or goes, for somebody may be
 * writing in the other.
 */
export function BesideText({ review }: { review: ShownReview | null }) {
	const runtime = useRuntime();
	const { options, review: host, annotations } = runtime;
	const shown = useAnnotations();
	const Column = (review ?? shown)?.layer.SideColumn;
	if (!Column) return null;
	const current = shown?.all.find(({ annotation }) => annotation.current)?.key;
	const owners = ownersOf(shown);
	return (
		<Column
			at={`${review?.view.current ?? ""}\u0000${current ?? ""}`}
			cards={() => [
				// First: what one writes in is not pushed away by the others.
				...(shown?.layer.annotationCards(
					shown,
					annotations.dragged,
					runtime,
					joinedIn(review, owners),
				) ?? []),
				...(review?.layer.reviewCards(
					review.view,
					options.reviewCards === "all",
					host,
					new Set(owners.keys()),
				) ?? []),
			]}
		>
			{review ? <review.layer.Together view={review.view} /> : null}
		</Column>
	);
}

/** In the text: the words, the numbers in the margin, and pointing at things. */
export function AnnotationMarks() {
	const shown = useAnnotations();
	return shown ? <shown.layer.Marks shown={shown} /> : null;
}

/** The card at the bottom, where there is no room beside the text. */
export function AnnotationControls() {
	const { review } = useRuntime();
	const shown = useAnnotations();
	const changes = useSyncExternalStore(
		review.subscribe,
		review.getShown,
		review.getShown,
	);
	const mode = useEditor((s) => s.mode);
	if (!shown || (mode !== "wysiwyg" && mode !== "split")) return null;
	return (
		<shown.layer.Low
			shown={shown}
			joined={joinedIn(changes, ownersOf(shown))}
		/>
	);
}
