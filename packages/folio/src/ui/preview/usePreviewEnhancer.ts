import { useCallback } from "react";
import { useRuntime } from "../context";
import { enhancePreview } from "./enhance";

/** `enhancePreview` with this editor's settings and language. */
export function usePreviewEnhancer(): (root: ParentNode) => void {
	const { t, options } = useRuntime();
	const { codeBlock } = options;
	return useCallback(
		(root) =>
			enhancePreview(root, codeBlock, {
				wrap: t("code.wrap"),
				copy: t("code.copy"),
			}),
		[t, codeBlock],
	);
}
