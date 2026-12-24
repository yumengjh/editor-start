/**
 * How a code block is shown, and how that is written after ```: the words
 * `showLineNumbers` and `wrap`, each also with `=false`, as Expressive Code and
 * others have them. A block without them follows the host's `codeBlock` option.
 */

/** A type and not an interface, to pass for the props of any block. */
export type CodeBlockProps = {
	language: string;
	code: string;
	/** Long lines wrap; `false`: they scroll. */
	wrap?: boolean;
	lineNumbers?: boolean;
	/** The rest of what stood after the language, kept for other tools. */
	meta?: string;
};

export interface CodeBlockOptions {
	/** Long lines wrap instead of scrolling sideways. Default false. */
	wrap?: boolean;
	/** Default false. */
	lineNumbers?: boolean;
}

const FLAG = /^(showLineNumbers|wrap)(?:=(true|false))?$/;
/** Words, where a quoted part may hold spaces: `title="a b"`. */
const WORDS = /(?:"[^"]*"|'[^']*'|\S)+/g;

export type FenceInfo = Omit<CodeBlockProps, "code">;

/** Read what stands after the ``` of a fence. */
export function parseFenceInfo(info: string): FenceInfo {
	const text = info.trim();
	const first = /^\S*/.exec(text)?.[0] ?? "";
	const language = FLAG.test(first) ? "" : first;
	const out: FenceInfo = { language };
	const rest: string[] = [];
	for (const word of text.slice(language.length).match(WORDS) ?? []) {
		const flag = FLAG.exec(word);
		if (!flag) rest.push(word);
		else out[flag[1] === "wrap" ? "wrap" : "lineNumbers"] = flag[2] !== "false";
	}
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
		meta,
	]
		.filter(Boolean)
		.join(" ");
}
