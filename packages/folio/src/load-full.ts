import type { FolioOptions } from "./options";

/** Load the original full, React-backed UI only when explicitly requested. */
export async function mountFullEditor(
	target: HTMLElement | string,
	options?: FolioOptions,
) {
	const { createEditor } = await import("./vanilla");
	return createEditor(target, options);
}
