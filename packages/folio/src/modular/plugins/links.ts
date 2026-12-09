import type { ModularEditor } from "../../modular";
import { safeHref } from "../html";

export function runLink(
	editor: ModularEditor,
	command: string,
	value?: string,
) {
	if (command === "unlink") return editor.native("unlink");
	const href = value ? safeHref(value) : undefined;
	return href ? editor.native("createLink", href) : false;
}
