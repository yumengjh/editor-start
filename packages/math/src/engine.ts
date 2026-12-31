/**
 * A formula as HTML: the one place where that is made, for the editor, the
 * preview, and pages made by a server. No DOM.
 */
import katex from "katex";
import { bare } from "./format";

/** What is wrong with a formula. */
export interface MathError {
	/** A key among the messages under `math.error`, for the common ones. */
	kind:
		| "unknown"
		| "missing"
		| "expected"
		| "argument"
		| "scripts"
		| "pair"
		| "other";
	/** The command or sign that it is about. */
	name: string;
	/** Where, counted from 0; the length of the source for its end. */
	at: number;
}

const escaped = (text: string) =>
	text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");

const OPTIONS = {
	throwOnError: true,
	// Chinese in a formula is no mistake.
	strict: false,
	// It may be of someone else, on a page that anyone opens: no links, no pictures.
	trust: false,
	/** In em: one could cover the page otherwise. */
	maxSize: 20,
	maxExpand: 500,
} as const;

type Drawn = { html: string } | { error: MathError };

function explain(thrown: unknown, tex: string): MathError {
	const { message = "", position } = thrown as {
		message?: string;
		position?: number;
	};
	const said = message.replace(/^KaTeX parse error: /, "");
	const at = Math.min(position ?? tex.length, tex.length);
	const [, unknown] = /^Undefined control sequence: (\S+)/.exec(said) ?? [];
	if (unknown) return { kind: "unknown", name: unknown, at };
	const [, wanted, got] = /^Expected '(.+?)', got '(.+?)'/.exec(said) ?? [];
	if (got === "EOF" && wanted)
		return { kind: "missing", name: wanted, at: tex.length };
	if (got) return { kind: "expected", name: got, at };
	if (/^Unexpected end of input in a macro argument/.test(said)) {
		// All that was opened is closed: the last command has nothing yet.
		const last = [...tex.matchAll(/\\[a-zA-Z]+/g)].pop();
		const open = tex.replace(/\\[{}]/g, "").split(/[{}]/).length % 2 === 0;
		return open || !last
			? { kind: "missing", name: "}", at: tex.length }
			: { kind: "argument", name: last[0], at: last.index };
	}
	const [, before] =
		/^Expected (?:group|argument) (?:after|to) '(.+?)'/.exec(said) ?? [];
	if (before) return { kind: "argument", name: before, at };
	if (/^Double (super|sub)script/.test(said))
		return { kind: "scripts", name: "", at };
	if (/\\(left|right)|environment|\\end/.test(said))
		return { kind: "pair", name: "", at };
	return { kind: "other", name: "", at };
}

const cache = new Map<string, Drawn>();
/** More than a long document has on the screen. */
const KEPT = 3000;

function draw(
	tex: string,
	display: boolean,
	output: "htmlAndMathml" | "mathml",
): Drawn {
	const key = `${output[0]}${display ? 1 : 0}${tex}`;
	let drawn = cache.get(key);
	if (drawn) return drawn;
	try {
		drawn = {
			html: katex.renderToString(tex, {
				...OPTIONS,
				displayMode: display,
				output,
			}),
		};
	} catch (error) {
		drawn = { error: explain(error, tex) };
	}
	if (cache.size >= KEPT) cache.clear();
	cache.set(key, drawn);
	return drawn;
}

/** What is wrong with it; null: nothing. */
export function mathError(source: string, display = false): MathError | null {
	const tex = bare(source);
	if (!tex) return null;
	const drawn = draw(tex, display, "htmlAndMathml");
	return "error" in drawn ? drawn.error : null;
}

function wrapped(tex: string, display: boolean, drawn: Drawn) {
	const tag = display ? "div" : "span";
	const name = display ? "fo-math-block" : "fo-math";
	return "html" in drawn
		? `<${tag} class="${name}">${drawn.html}</${tag}>`
		: `<${tag} class="${name} fo-math-wrong">${escaped(tex)}</${tag}>`;
}

export interface MathOptions {
	/** On a line of its own, where sums and fractions have more room. */
	display?: boolean;
}

/** For a page with the stylesheet. One that cannot be drawn shows its source. */
export function mathHtml(
	source: string,
	{ display = false }: MathOptions = {},
) {
	const tex = bare(source);
	return wrapped(tex, display, draw(tex, display, "htmlAndMathml"));
}

/**
 * For other programs and files, which have no stylesheet of ours: MathML, with
 * the source in it, so that it can be read back.
 */
export function mathMarkup(
	source: string,
	{ display = false }: MathOptions = {},
) {
	const tex = bare(source);
	const drawn = draw(tex, display, "mathml");
	const tag = display ? "p" : "span";
	if ("html" in drawn) return `<${tag}>${drawn.html}</${tag}>`;
	const sign = display ? "$$" : "$";
	return `<${tag}><code>${escaped(sign + tex + sign)}</code></${tag}>`;
}
