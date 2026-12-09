import type { ModularEditor } from "../../modular";

export function exportMarkdown(editor: ModularEditor) {
	const template = editor.surface.ownerDocument.createElement("template");
	template.innerHTML = editor.getHTML();
	const walk = (node: Node): string => {
		if (node.nodeType === 3)
			return (node.textContent ?? "").replace(/[\\`*_{}[\]<>~!#|]/g, "\\$&");
		const children = Array.from(node.childNodes, walk).join("");
		if (node.nodeType !== 1) return children;
		switch ((node as Element).tagName) {
			case "STRONG":
				return children ? `**${children}**` : "";
			case "EM":
				return children ? `*${children}*` : "";
			case "S":
				return children ? `~~${children}~~` : "";
			case "A":
				return `[${children}](<${(node as Element).getAttribute("href")?.replaceAll(">", "%3E")}>)`;
			case "BR":
				return "\n";
			case "P":
			case "DIV":
				return `${children}\n`;
			case "LI":
				return children;
			case "UL":
			case "OL": {
				const ordered = (node as Element).tagName === "OL";
				return `\n${Array.from((node as Element).children)
					.map((li, i) => `${ordered ? `${i + 1}.` : "-"} ${walk(li).trim()}`)
					.join("\n")}\n`;
			}
			default:
				return children;
		}
	};
	return walk(template.content).trimEnd();
}
