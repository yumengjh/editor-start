/**
 * What agents can do with a diagram: `BlockSchema.tools` of the editor. The
 * assistant in the editor and servers for other agents offer it from there.
 */
import { LONGEST } from "./engine";
import { bare, codeOf } from "./format";

type Props = Record<string, unknown>;

export const mermaidTools = [
	{
		name: "set_diagram",
		title: "Draw a diagram",
		about:
			"Draws a diagram from Mermaid source in `code` (flowchart, sequenceDiagram, gantt, classDiagram, stateDiagram-v2, erDiagram, mindmap, timeline, pie, gitGraph and more), as a new block or in place of the source of one. It is checked first: if it cannot be drawn, nothing is changed and you are told the line and what was expected there. A ```mermaid block in Markdown is the same diagram, and reading the document gives its source.",
		fields: {
			code: {
				type: "string" as const,
				minLength: 1,
				maxLength: LONGEST,
				description:
					'All of the source, one statement on each line, without a fence. Put labels with brackets or other signs in quotes: A["f(x)"]. Leave out themes and colors unless they were asked for.',
			},
		},
		required: ["code"],
		said: "mermaid.wasDrawn",
		begins: true,
		change(props: Props | null, args: Props): Props | string {
			const code = bare(String(args.code ?? ""));
			if (!code) return "`code` is empty.";
			return props && codeOf({ props }) === code ? props : { ...props, code };
		},
	},
];
