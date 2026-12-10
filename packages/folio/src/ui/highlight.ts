/**
 * Tiny regex-based highlighters. They only need to be good enough to make
 * code and Markdown source pleasant to read; every byte of input is kept so
 * the highlighted layer lines up exactly with the textarea above it.
 */

function esc(text: string) {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;");
}

const span = (cls: string, text: string) =>
	`<span class="fo-tk-${cls}">${esc(text)}</span>`;

/* ------------------------------------------------------------------ */
/* Code                                                                */
/* ------------------------------------------------------------------ */

const KEYWORDS = new Set(
	`abstract as async await break case catch class const continue debugger def default defer del delete do elif else enum except export extends false final finally fn for from func function go goto if impl implements import in instanceof interface is lambda let loop match mod module mut new nil none not null of or and package pass private protected pub public raise return self static struct super switch this throw throws trait true try type typeof undefined union unsafe use var void where while with yield True False None`.split(
		" ",
	),
);

const HASH_COMMENT = new Set([
	"py",
	"python",
	"sh",
	"bash",
	"shell",
	"zsh",
	"yaml",
	"yml",
	"rb",
	"ruby",
	"toml",
	"r",
	"dockerfile",
	"makefile",
	"ini",
	"conf",
]);

export const LANGUAGES = [
	"plaintext",
	"javascript",
	"typescript",
	"jsx",
	"tsx",
	"json",
	"html",
	"css",
	"python",
	"go",
	"rust",
	"java",
	"c",
	"cpp",
	"csharp",
	"php",
	"ruby",
	"swift",
	"kotlin",
	"sql",
	"bash",
	"yaml",
	"toml",
	"markdown",
	"diff",
];

function codeRegex(lang: string) {
	const hash = HASH_COMMENT.has(lang.toLowerCase());
	const comment = hash
		? String.raw`#[^\n]*`
		: String.raw`\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|<!--[\s\S]*?(?:-->|$)`;
	const sqlComment = lang.toLowerCase() === "sql" ? String.raw`|--[^\n]*` : "";
	return new RegExp(
		[
			`(?<comment>${comment}${sqlComment})`,
			String.raw`(?<string>"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?|\x60(?:\\.|[^\x60\\])*\x60?)`,
			String.raw`(?<tag></?[A-Za-z][\w:-]*)`,
			String.raw`(?<number>\b(?:0x[\da-fA-F]+|\d+(?:\.\d+)?(?:e[+-]?\d+)?)\b)`,
			String.raw`(?<word>[A-Za-z_$][\w$]*)(?<call>\s*\()?`,
		].join("|"),
		"g",
	);
}

export function highlightCode(code: string, lang: string): string {
	const l = lang.toLowerCase();
	if (l === "diff") {
		return code
			.split("\n")
			.map((line) =>
				line.startsWith("+")
					? span("inserted", line)
					: line.startsWith("-")
						? span("deleted", line)
						: line.startsWith("@@")
							? span("keyword", line)
							: esc(line),
			)
			.join("\n");
	}
	if (!l || l === "plaintext" || l === "text" || l === "txt") return esc(code);
	if (l === "md" || l === "markdown") return highlightMarkdown(code).join("\n");
	const re = codeRegex(l);
	let out = "";
	let last = 0;
	for (const m of code.matchAll(re)) {
		const index = m.index ?? 0;
		out += esc(code.slice(last, index));
		const g = m.groups ?? {};
		if (g.comment) out += span("comment", m[0]);
		else if (g.string) out += span("string", m[0]);
		else if (g.tag) out += span("keyword", m[0]);
		else if (g.number) out += span("number", m[0]);
		else if (g.word) {
			if (KEYWORDS.has(g.word)) out += span("keyword", g.word);
			else if (g.call) out += span("fn", g.word);
			else if (/^[A-Z]/.test(g.word)) out += span("type", g.word);
			else out += esc(g.word);
			if (g.call) out += esc(g.call);
		} else out += esc(m[0]);
		last = index + m[0].length;
	}
	return out + esc(code.slice(last));
}

/* ------------------------------------------------------------------ */
/* Markdown source                                                     */
/* ------------------------------------------------------------------ */

const INLINE =
	/(`+)(?:(?!\1)[\s\S])+?\1|!?\[[^\]\n]*\]\([^)\n]*\)|\*\*(?!\s)[^*\n]+?\*\*|__(?!\s)[^_\n]+?__|~~[^~\n]+~~|<u\s*>[^\n]*?<\/u\s*>|(?<![*\w])\*(?![\s*])[^*\n]+?\*|(?<![_\w])_(?![\s_])[^_\n]+?_|<https?:[^>\s]+>|\\./g;

function inlineMd(text: string): string {
	let out = "";
	let last = 0;
	for (const m of text.matchAll(INLINE)) {
		const index = m.index ?? 0;
		out += esc(text.slice(last, index));
		const t = m[0];
		if (t.startsWith("\\")) out += span("punct", t);
		else if (t.startsWith("`")) out += span("code", t);
		else if (t.startsWith("![") || t.startsWith("[")) {
			const mid = t.indexOf("](");
			out += `<span class="fo-tk-link">${span("punct", t.startsWith("!") ? "![" : "[")}${esc(
				t.slice(t.startsWith("!") ? 2 : 1, mid),
			)}${span("punct", "](")}${span("url", t.slice(mid + 2, -1))}${span("punct", ")")}</span>`;
		} else if (t.startsWith("**") || t.startsWith("__")) {
			out += `<span class="fo-tk-bold">${span("punct", t.slice(0, 2))}${inlineMd(t.slice(2, -2))}${span("punct", t.slice(-2))}</span>`;
		} else if (t.startsWith("~~")) {
			out += `<span class="fo-tk-strike">${span("punct", "~~")}${inlineMd(t.slice(2, -2))}${span("punct", "~~")}</span>`;
		} else if (/^<u\s*>/i.test(t)) {
			const open = t.match(/^<u\s*>/i)?.[0] ?? "<u>";
			const close = t.match(/<\/u\s*>$/i)?.[0] ?? "</u>";
			out += `<span class="fo-tk-underline">${span("punct", open)}${inlineMd(t.slice(open.length, t.length - close.length))}${span("punct", close)}</span>`;
		} else if (t.startsWith("<")) {
			out += span("url", t);
		} else {
			out += `<span class="fo-tk-italic">${span("punct", t[0])}${inlineMd(t.slice(1, -1))}${span("punct", t[0])}</span>`;
		}
		last = index + t.length;
	}
	return out + esc(text.slice(last));
}

/** Highlight Markdown, returning one HTML string per source line. */
export function highlightMarkdown(source: string): string[] {
	const lines = source.split("\n");
	const out: string[] = [];
	let fence: string | null = null;
	let fenceLang = "";
	let fenceBuf: string[] = [];
	const flushFence = () => {
		const html = highlightCode(fenceBuf.join("\n"), fenceLang).split("\n");
		for (const line of html)
			out.push(`<span class="fo-tk-codeblock">${line}</span>`);
		fenceBuf = [];
	};
	for (const line of lines) {
		if (fence) {
			if (
				new RegExp(`^\\s{0,3}${fence[0]}{${fence.length},}\\s*$`).test(line)
			) {
				flushFence();
				out.push(span("fence", line));
				fence = null;
			} else fenceBuf.push(line);
			continue;
		}
		const open = line.match(/^(\s{0,3})(`{3,}|~{3,})(.*)$/);
		if (open) {
			fence = open[2];
			fenceLang = open[3].trim().split(/\s/)[0] ?? "";
			out.push(span("fence", line));
			continue;
		}
		let m = line.match(/^(\s{0,3}#{1,6})(\s.*|)$/);
		if (m) {
			out.push(
				`<span class="fo-tk-heading">${span("punct", m[1])}${inlineMd(m[2])}</span>`,
			);
			continue;
		}
		if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) {
			out.push(span("hr", line));
			continue;
		}
		m = line.match(/^(\s*(?:>\s?)+)(.*)$/);
		if (m) {
			const alert = m[2].match(/^(\[![A-Za-z]+\])(.*)$/);
			out.push(
				`${span("quote", m[1])}${alert ? span("keyword", alert[1]) + inlineMd(alert[2]) : inlineMd(m[2])}`,
			);
			continue;
		}
		m = line.match(/^(\s*)([-*+]|\d+[.)])(\s+)(\[[ xX]\]\s)?(.*)$/);
		if (m) {
			out.push(
				`${esc(m[1])}${span("list", m[2])}${esc(m[3])}${m[4] ? span("task", m[4]) : ""}${inlineMd(m[5])}`,
			);
			continue;
		}
		if (/^\s*\|.*\|\s*$/.test(line) || /^\s*\|?\s*:?-+:?\s*\|/.test(line)) {
			out.push(
				line.replace(/[^|]+|\|/g, (part) =>
					part === "|" ? span("punct", "|") : inlineMd(part),
				),
			);
			continue;
		}
		out.push(inlineMd(line));
	}
	if (fence) flushFence();
	return out;
}

/**
 * The pieces above, for `ui/source/tokens.ts`: the virtual source editor
 * highlights only the lines it renders and needs token ranges, not HTML.
 * Shared so both stay in step (tokens.test.ts compares their output).
 */
export const highlightRules = {
	keywords: KEYWORDS,
	hashComment: HASH_COMMENT,
	codeRegex,
	inline: INLINE,
} as const;
