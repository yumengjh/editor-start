/**
 * How a code block is shown, and how that is written after ```: the words
 * `showLineNumbers` and `wrap`, each also with `=false`, as Expressive Code and
 * others have them. A block without them follows the host's `codeBlock` option.
 * Then `collapsed`, and the lines with a background (`marks.ts`).
 */
import { cleanMarks, type LineMark, readMark, writeMarks } from "./marks";

/** A type and not an interface, to pass for the props of any block. */
export type CodeBlockProps = {
	language: string;
	code: string;
	/** Long lines wrap; `false`: they scroll. */
	wrap?: boolean;
	lineNumbers?: boolean;
	/** Only the head is shown. */
	collapsed?: boolean;
	/** Lines with a background. */
	marks?: LineMark[];
	/** The rest of what stood after the language, kept for other tools. */
	meta?: string;
};

export interface CodeBlockOptions {
	/** Long lines wrap instead of scrolling sideways. Default false. */
	wrap?: boolean;
	/** Default false. */
	lineNumbers?: boolean;
}

const FLAG = /^(showLineNumbers|wrap|collapsed)(?:=(true|false))?$/;
const PROPS = {
	showLineNumbers: "lineNumbers",
	wrap: "wrap",
	collapsed: "collapsed",
} as const;
/** Words, where a part may hold spaces: `title="a b"`, `{1, 3}`. */
const WORDS = /(?:"[^"]*"|'[^']*'|\{[\d\s,-]*\}|\S)+/g;
/** Up to a space, or lines right behind it: `ts{1,3}`. */
const LANGUAGE = /^\S*?(?=\s|$|\{[\d\s,-]+\})/;

export type FenceInfo = Omit<CodeBlockProps, "code">;

/** Read what stands after the ``` of a fence. */
export function parseFenceInfo(info: string): FenceInfo {
	const text = info.trim();
	const first = text.match(WORDS)?.[0] ?? "";
	const language =
		FLAG.test(first) || readMark(first) ? "" : (LANGUAGE.exec(text)?.[0] ?? "");
	const out: FenceInfo = { language };
	const rest: string[] = [];
	const marks: LineMark[] = [];
	for (const word of text.slice(language.length).match(WORDS) ?? []) {
		const flag = FLAG.exec(word);
		const lines = readMark(word);
		if (flag) out[PROPS[flag[1] as keyof typeof PROPS]] = flag[2] !== "false";
		else if (lines) marks.push(...lines);
		else rest.push(word);
	}
	// Open is how a block is anyway.
	if (!out.collapsed) delete out.collapsed;
	const clean = cleanMarks(marks);
	if (clean) out.marks = clean;
	if (rest.length) out.meta = rest.join(" ");
	return out;
}

/** The same, written. */
export function fenceInfo(props: FenceInfo): string {
	const { wrap, lineNumbers } = props;
	const meta = (props.meta ?? "").replace(/[`\s]+/g, " ").trim();
	let language = /^\s*([^\s`]*)/.exec(props.language)?.[1] ?? "";
	// The first word would be read as the language.
	if (!language && meta) language = "text";
	const flag = (name: string, on: unknown) =>
		typeof on === "boolean" ? (on ? name : `${name}=false`) : "";
	return [
		language,
		flag("showLineNumbers", lineNumbers),
		flag("wrap", wrap),
		props.collapsed === true ? "collapsed" : "",
		writeMarks(props.marks),
		meta,
	]
		.filter(Boolean)
		.join(" ");
}
