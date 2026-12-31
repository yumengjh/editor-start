/**
 * What agents can do with a formula: `BlockSchema.tools` of the editor. The
 * assistant in the editor and servers for other agents offer it from there.
 */
import { bare, texOf } from "./format";

type Props = Record<string, unknown>;

export const mathTools = [
	{
		name: "set_formula",
		title: "Write a formula",
		about:
			"Writes a formula on a line of its own from LaTeX in `tex`, as a new block or in place of one. It is checked first: if it cannot be shown, nothing is changed and you are told what is wrong. It is the same as $$…$$ in Markdown; for one inside a sentence there is no tool: write $…$ in the Markdown of that text. What can be used is what KaTeX knows, with environments such as aligned, cases and pmatrix.",
		fields: {
			tex: {
				type: "string" as const,
				minLength: 1,
				maxLength: 10_000,
				description:
					"The LaTeX source, without $$ around it: \\frac{a}{b}, or \\begin{aligned} … \\end{aligned} for several lines.",
			},
		},
		required: ["tex"],
		said: "math.wasWritten",
		begins: true,
		change(props: Props | null, args: Props): Props | string {
			const tex = bare(String(args.tex ?? ""));
			if (!tex) return "`tex` is empty.";
			return props && texOf({ props }) === tex ? props : { ...props, tex };
		},
	},
];
