/**
 * A diagram as HTML: the one place where that is made, for the editor, the
 * preview, and pages made by a server. No DOM, and no waiting: Mermaid itself
 * comes from `load.ts` in browsers, one kind of diagram after the other, and
 * from `all.ts` elsewhere.
 */
import { bare } from "./format";

/** What is used of Mermaid 13. */
export interface Engine {
	renderSync(
		text: string,
		options: { config: object; now: number },
	): { svg: string; width: number };
}

/** What is wrong with a diagram. */
export interface MermaidError {
	/** In English: Mermaid says it. */
	message: string;
	/** Counted from 1. 0: it is about all of it. */
	line: number;
	column: number;
	/** Where in the source, and how much of it. */
	at: number;
	length: number;
	/** It is no diagram at all. */
	kind: "syntax" | "unknown";
}

export type Drawn =
	| { html: string; error?: undefined }
	| { error: MermaidError; html?: undefined };

/**
 * One look for all: what is not said here goes through the variables
 * `--mermaid-…`, which `mermaid.css` gives the page's colors. These are for the
 * kinds that have their colors written into the drawing: they do on dark
 * pages, too.
 */
const branches = [
	["#4f7fd9", "#ffffff"],
	["#3f9f7a", "#ffffff"],
	["#c9812b", "#ffffff"],
	["#a35fc2", "#ffffff"],
	["#cc5a6b", "#ffffff"],
	["#3b93b0", "#ffffff"],
	["#7f8f2f", "#ffffff"],
	["#6f6fd0", "#ffffff"],
];
const themeVariables: Record<string, string> = {
	primaryColor: "#eaf1fd",
	primaryBorderColor: "#7ba3e0",
	primaryTextColor: "#1d1d1f",
};
for (let i = 0; i < 12; i++) {
	const [color, text] = branches[i % branches.length];
	themeVariables[`cScale${i}`] = color;
	themeVariables[`cScaleLabel${i}`] = text;
	if (i < 8) {
		themeVariables[`git${i}`] = color;
		themeVariables[`gitBranchLabel${i}`] = text;
	}
}
export const CONFIG = {
	theme: "base",
	themeVariables,
	// It may be of someone else, on a page that anyone opens.
	securityLevel: "strict",
	maxTextSize: 50_000,
	// It would be drawn for a wide screen, and be too small to read here.
	gantt: {
		useWidth: 760,
		fontSize: 14,
		sectionFontSize: 14,
		barHeight: 26,
		barGap: 6,
		leftPadding: 90,
	},
};

/** The longest that is drawn, in characters. */
export const LONGEST = CONFIG.maxTextSize;

let engine: Engine | null = null;
export function setEngine(next: Engine) {
	engine = next;
	cache.clear();
}

export const currentEngine = () => engine;

const cache = new Map<string, Drawn>();
/** More than a long document has. */
const KEPT = 200;

const escaped = (text: string) =>
	text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");

/** Whoever chose colors in the source has them, on a ground that they are for. */
function ownColors(code: string): "" | "light" | "dark" {
	const said = [
		/^\s*---\n[\s\S]*?\n\s*---/.exec(code)?.[0] ?? "",
		...(code.match(/%%\{[\s\S]*?\}%%/g) ?? []),
	].join("\n");
	if (!/\btheme(?:Variables)?\b/.test(said)) return "";
	return /\btheme["']?\s*:\s*["']?[\w-]*dark/.test(said) ? "dark" : "light";
}

interface Thrown {
	code?: string;
	message?: string;
	shortMessage?: string;
	line?: number;
	column?: number;
	offset?: number;
	length?: number;
}

function explain(thrown: unknown, code: string): MermaidError {
	const error = thrown as Thrown;
	const all = error.shortMessage ?? error.message ?? "";
	if (error.code === "UNSUPPORTED_DIAGRAM")
		return {
			kind: "unknown",
			message:
				"The first line has to say what it is, such as `flowchart TD` or `sequenceDiagram`.",
			line: 1,
			column: 1,
			at: 0,
			length: code.split("\n")[0].length,
		};
	return {
		kind: "syntax",
		message: all.split("\n")[0].slice(0, 300),
		line: error.line ?? 0,
		column: error.column ?? 0,
		at: Math.min(error.offset ?? 0, code.length),
		length: error.length ?? 0,
	};
}

/** Today, for the plans that have a line there: the same all day long. */
const today = () => new Date().setHours(12, 0, 0, 0);

/** The drawing, or what is wrong; null: Mermaid is not there yet. */
export function draw(source: string): Drawn | null {
	const code = bare(source);
	const now = today();
	const key = `${now} ${code}`;
	const known = cache.get(key);
	if (known) return known;
	if (!engine) return null;
	let drawn: Drawn;
	try {
		const { svg, width } = engine.renderSync(code, { config: CONFIG, now });
		const own = ownColors(code);
		drawn = {
			html: `<div class="fo-mermaid"${own && ` data-colors="${own}"`} style="--fo-mermaid-width:${Math.round(width)}px">${svg}</div>`,
		};
	} catch (thrown) {
		if ((thrown as Thrown).code === "NOT_LOADED") return null;
		drawn = { error: explain(thrown, code) };
	}
	if (cache.size >= KEPT) cache.clear();
	cache.set(key, drawn);
	return drawn;
}

/** What is wrong with it; null: nothing, or it cannot be said yet. */
export function mermaidError(source: string): MermaidError | null {
	return (bare(source) && draw(source)?.error) || null;
}

/** For a page with the stylesheet. What cannot be drawn shows its source. */
export function mermaidHtml(source: string): string {
	const code = bare(source);
	if (!code) return "<div></div>";
	const drawn = draw(code);
	if (drawn?.html) return drawn.html;
	const state = drawn ? "wrong" : "wait";
	return `<div class="fo-mermaid fo-mermaid-${state}"><pre>${escaped(code)}</pre></div>`;
}
