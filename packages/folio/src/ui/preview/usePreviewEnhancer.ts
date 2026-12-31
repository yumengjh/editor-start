import { type RefObject, useCallback, useEffect } from "react";
import { drawWaiting } from "../../markdown";
import { useRuntime } from "../context";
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
