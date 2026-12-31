import type { Editor } from "./editor";
import type { MermaidError } from "./engine";

/** What is wrong, for people: where, in their language, and the rest as Mermaid says it. */
export function say(editor: Editor, { kind, line, message }: MermaidError) {
	if (kind === "unknown") return editor.t("mermaid.error.unknown");
	return editor.t(`mermaid.error.${line ? "at" : "all"}`, { line, message });
}
