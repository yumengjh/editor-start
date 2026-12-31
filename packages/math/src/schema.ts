/** Formulas as the page's documents have them, with how they are shown. */
import { mathError, mathHtml, mathMarkup } from "./engine";
import { mathFormat, pieceFormat, texOf } from "./format";
import { texFrom } from "./paste";
import { mathTools } from "./tools";

type Block = Parameters<typeof mathFormat.toMarkdown>[0];

/** For whoever writes without looking at it, in English. */
function wrong(tex: string, display: boolean): string | undefined {
	const error = mathError(tex, display);
	if (!error) return undefined;
	const { kind, name, at } = error;
	const what = {
		unknown: `${name} is not known to KaTeX`,
		missing: `${name} is missing at the end`,
		expected: `${name} is not expected there`,
		argument: `something is missing after ${name}`,
		scripts: "two superscripts or two subscripts in a row need { }",
		pair: "\\begin and \\end, or \\left and \\right, do not match",
		other: "it cannot be read",
	}[kind];
	const source = tex.length > 200 ? `${tex.slice(0, 200)}…` : tex;
	return `The formula ${source} cannot be shown: ${what} (character ${at + 1}). If it is not meant to be a formula, write \\$ for each dollar sign.`;
}

export const mathSchema = {
	...mathFormat,
	toHtml: (block: Block) => {
		const tex = texOf(block);
		return tex ? mathMarkup(tex, { display: true }) : "";
	},
	toView: (block: Block) => {
		const tex = texOf(block);
		return tex ? mathHtml(tex, { display: true }) : "<div></div>";
	},
	wrong: (block: Block) => wrong(texOf(block), true),
	tools: mathTools,
};

export const mathPiece = {
	...pieceFormat,
	view: (text: string) => mathHtml(text),
	html: (text: string) => mathMarkup(text),
	wrong: (text: string) => wrong(text, false),
	fromHtml: texFrom,
};
