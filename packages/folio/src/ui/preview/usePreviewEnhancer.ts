import { type RefObject, useCallback, useEffect, useLayoutEffect } from "react";
import { drawWaiting } from "../../markdown";
import type { Block } from "../../model/types";
import { useRuntime } from "../context";
import { Follower } from "../follow";
import { viewRendered } from "../images";
import { markImages, onOpenImage } from "../images/rendered";
import { enhancePreview } from "./enhance";

/** `enhancePreview` with this editor's settings and language. */
export function usePreviewEnhancer(): (root: ParentNode) => void {
	const { t, options } = useRuntime();
	const { codeBlock } = options;
	return useCallback(
		function enhance(root) {
			drawWaiting(root, () => enhance(root));
			enhancePreview(root, codeBlock, {
				wrap: t("code.wrap"),
				copy: t("code.copy"),
				fold: t("code.fold"),
				unfold: (count) => t("code.unfold", { count }),
			});
			markImages(root, t("image.view"));
		},
		[t, codeBlock],
	);
}

/** Images of the preview open large. */
export function usePreviewImages(article: RefObject<HTMLElement | null>) {
	const runtime = useRuntime();
	useEffect(() => {
		const element = article.current;
		if (!element) return;
		return onOpenImage(element, (img) => viewRendered(runtime, element, img));
	}, [runtime, article]);
}

/** What lies over the text stays at its words; `html` is that of `blocks`. */
export function useFollower(
	article: RefObject<HTMLElement | null>,
	blocks: RefObject<readonly Block[]>,
	html: string,
) {
	// biome-ignore lint/correctness/useExhaustiveDependencies: anew with the HTML
	useLayoutEffect(() => {
		const element = article.current;
		if (!element) return;
		const follower = new Follower(element, () => [
			{ element, blocks: blocks.current },
		]);
		follower.update();
		return () => follower.destroy();
	}, [html]);
}
