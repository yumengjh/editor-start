import type { ToolbarItem } from "../../features/toolbar";
import type { ModularEditor } from "../../modular";
export function mountToolbar(
	editor: ModularEditor,
	items: readonly ToolbarItem[],
) {
	const document = editor.surface.ownerDocument;
	const row = document.createElement("div");
	row.className = "fo-m-toolbar";
	row.setAttribute("role", "group");
	row.setAttribute("aria-label", "Formatting");
	for (const item of items) {
		const button = document.createElement("button");
		button.type = "button";
		button.textContent = item.label;
		button.addEventListener("mousedown", (e) => e.preventDefault());
		button.addEventListener("click", () => {
			void editor.run(item.command, item.value).catch((error: unknown) => {
				editor.element.dispatchEvent(
					new CustomEvent("folio:error", { detail: error, bubbles: true }),
				);
			});
		});
		row.append(button);
	}
	return editor.mount("before", row);
}
