import type { ToolbarItem } from "../../features/toolbar";
import type { ModularEditor } from "../../modular";

const glyphs: Readonly<Record<string, readonly [string, string]>> = {
	bold: ["bold", "M6 12h7a4 4 0 0 1 0 8H6V4h6a4 4 0 0 1 0 8"],
	italic: ["italic", "M12 4h8M4 20h8M15 4 9 20"],
	underline: ["underline", "M6 4v7a6 6 0 0 0 12 0V4M4 21h16"],
	strike: [
		"strikeThrough",
		"M17 6c-1-1.4-2.7-2-5-2-3 0-5 1.5-5 4 0 1.3.6 2.2 1.7 3M6 18c1.3 1.5 3 2 6 2 3 0 5-1.6 5-4 0-1.4-.7-2.5-2-3.2M3 12h18",
	],
	bulletList: [
		"insertUnorderedList",
		"M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01",
	],
	orderedList: [
		"insertOrderedList",
		"M10 6h10M10 12h10M10 18h10M4 5l1-1v4M4 11h2l-2 3h2M4 17h2l-1 1 1 1H4",
	],
};

export function mountToolbar(
	editor: ModularEditor,
	items: readonly ToolbarItem[],
) {
	const document = editor.surface.ownerDocument;
	const row = document.createElement("div");
	row.className = "fo-m-toolbar";
	row.setAttribute("role", "group");
	row.setAttribute("aria-label", "Formatting");
	const states: [HTMLButtonElement, string][] = [];
	for (const item of items) {
		const button = document.createElement("button");
		const glyph = Object.hasOwn(glyphs, item.command)
			? glyphs[item.command]
			: undefined;
		button.type = "button";
		button.title = item.label;
		button.setAttribute("aria-label", item.label);
		button.dataset.command = item.command;
		if (glyph) {
			button.setAttribute("aria-pressed", "false");
			states.push([button, glyph[0]]);
		}
		if (glyph && item.appearance !== "text") {
			const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
			svg.setAttribute("viewBox", "0 0 24 24");
			svg.setAttribute("aria-hidden", "true");
			svg.setAttribute("focusable", "false");
			const path = document.createElementNS(
				"http://www.w3.org/2000/svg",
				"path",
			);
			path.setAttribute("d", glyph[1]);
			svg.append(path);
			button.append(svg);
		} else {
			button.textContent = item.label;
		}
		button.addEventListener("mousedown", (event) => event.preventDefault());
		button.addEventListener("click", () => {
			void editor
				.run(item.command, item.value)
				.then(refresh)
				.catch((error: unknown) => {
					editor.element.dispatchEvent(
						new CustomEvent("folio:error", { detail: error, bubbles: true }),
					);
				});
		});
		row.append(button);
	}

	function refresh() {
		const selection = document.getSelection();
		const range = selection?.rangeCount ? selection.getRangeAt(0) : undefined;
		const inside =
			range && editor.surface.contains(range.commonAncestorContainer);
		// A keyboard user tabbing to the toolbar keeps the editor's saved selection.
		if (!inside && row.contains(document.activeElement)) return;
		for (const [button, command] of states) {
			let pressed = false;
			if (inside) {
				try {
					pressed = document.queryCommandState(command);
				} catch {
					/* unsupported command */
				}
			}
			button.setAttribute("aria-pressed", String(pressed));
		}
	}
	const unmount = editor.mount("before", row);
	document.addEventListener("selectionchange", refresh);
	editor.surface.addEventListener("input", refresh);
	return () => {
		document.removeEventListener("selectionchange", refresh);
		editor.surface.removeEventListener("input", refresh);
		unmount();
	};
}
