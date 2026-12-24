/**
 * Splits code into colored pieces. Not a parser: a list of patterns for each
 * language, tried in order, plus what cannot be told from the word alone
 * (a call, a key, a regular expression or a division). HTML, CSS and JSX nest,
 * and have a scanner of their own.
 *
 * Tokens come in order, never overlap and never contain a line break, so any
 * line can be drawn without the ones before it.
 */
import { findLanguage, isPlainText } from "./languages";

export type CodeTokenClass =
	| "comment"
	| "string"
	| "number"
	| "keyword"
	| "constant"
	| "fn"
	| "type"
	| "tag"
	| "attr"
	| "prop"
	| "variable"
	| "regexp"
	| "meta"
	| "inserted"
	| "deleted";

export type EmitToken = (from: number, to: number, cls: CodeTokenClass) => void;

const words = (text: string) => new Set(text.split(" ").filter(Boolean));

/* ------------------------------------------------------------------ */
/* Patterns shared by many languages                                   */
/* ------------------------------------------------------------------ */

const LINE = String.raw`\/\/[^\n]*`;
const BLOCK = String.raw`\/\*[\s\S]*?(?:\*\/|$(?![\s\S]))`;
const HASH = String.raw`#[^\n]*`;
/** `#` inside a word, as in a URL or `$#`, begins no comment. */
const SPACED_HASH = String.raw`(?<![^\s;(])#[^\n]*`;
const DOUBLE = String.raw`"(?:\\[\s\S]|[^"\\\n])*"?`;
const SINGLE = String.raw`'(?:\\[\s\S]|[^'\\\n])*'?`;
const TRIPLE = String.raw`"""[\s\S]*?(?:"""|$(?![\s\S]))`;
const CHAR = String.raw`'(?:\\[^\n][^'\n]*|[^'\\\n])'`;
const NUMBER = String.raw`\b(?:0[xX][\da-fA-F_]+|0[bBoO][\d_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?)[a-zA-Z\d]*\b`;
const WORD = String.raw`[A-Za-z_$\u00a1-\uffff][\w$\u00a1-\uffff]*`;
/** A comment to the end of the line, and one between marks. */
const C_COMMENT = `${LINE}|${BLOCK}`;
const C_STRING = `${DOUBLE}|${SINGLE}`;
const DOLLAR = String.raw`\$(?:\w+|\{[^}\n]*\}?|[@#?$!*-])`;

/* ------------------------------------------------------------------ */
/* Languages                                                           */
/* ------------------------------------------------------------------ */

/** What a match is: a color, or something to look at more closely. */
type Rule = CodeTokenClass | "template" | "slash" | "jsx";

interface Spec {
	rules: [Rule, string][];
	keywords: string;
	/** Keywords only where a name would make no sense: `type`, `of`, `get`. */
	soft?: string;
	constants?: string;
	flags?: string;
	/** Keys, members and generic calls as JavaScript has them. */
	js?: boolean;
	word?: string;
}

interface Grammar {
	pattern: RegExp;
	rules: Rule[];
	keywords: Set<string>;
	soft: Set<string>;
	constants: Set<string>;
	fold: boolean;
	js: boolean;
}

const C_LIKE: [Rule, string][] = [
	["comment", C_COMMENT],
	["string", C_STRING],
];
const JVM: [Rule, string][] = [
	["comment", C_COMMENT],
	["string", `${TRIPLE}|${DOUBLE}|${CHAR}`],
	["fn", String.raw`@(?!interface\b)[A-Za-z_][\w.]*`],
];
const PREPROCESSOR = String.raw`(?<=^[ \t]*)#[ \t]*[a-z]+\b`;
const INCLUDED = String.raw`(?<=^[ \t]*#[ \t]*(?:include|import)[ \t]*)<[^>\n]*>`;

const C_WORDS =
	"auto break case char const continue default do double else enum extern float for goto if inline int long register return short signed sizeof static struct switch typedef union unsigned void volatile while bool";
const JS_WORDS =
	"async await break case catch class const continue debugger default delete do else export extends finally for function if import in instanceof let new return static super switch throw try typeof var void while with yield";
const JS_SOFT = "from of get set as";
const JS_CONSTANTS =
	"true false null undefined NaN Infinity this globalThis arguments";
const TS_WORDS = `${JS_WORDS} abstract as enum implements interface keyof infer private protected public readonly override satisfies asserts unique`;
const TS_SOFT = "from of get set type namespace module declare is accessor";
const TS_CONSTANTS = `${JS_CONSTANTS} string number boolean any unknown never object symbol bigint`;
const REGEXP = String.raw`\/(?![*/])(?:\\[^\n]|\[(?:\\[^\n]|[^\]\\\n])*\]|[^/\\\n[])+\/[a-z]*`;

const script = (
	typed: boolean,
	jsx: boolean,
): Omit<Spec, "flags" | "word"> => ({
	rules: [
		["comment", C_COMMENT],
		["string", C_STRING],
		["template", "`"],
		["slash", REGEXP],
		...(jsx
			? ([
					[
						"jsx",
						String.raw`<(?:>|[A-Za-z][\w.:-]*(?=[\s/>])(?!\s+extends\b))`,
					],
				] as [Rule, string][])
			: []),
		["fn", String.raw`@[A-Za-z_][\w.]*`],
	],
	keywords: typed ? TS_WORDS : JS_WORDS,
	soft: typed ? TS_SOFT : JS_SOFT,
	constants: typed ? TS_CONSTANTS : JS_CONSTANTS,
	js: true,
});

/** Any other language: comments, strings and the words most of them share. */
const OTHER: Spec = {
	rules: C_LIKE,
	keywords:
		"abstract as async await break case catch class const continue def default defer do elif else end enum except export extends final finally fn for foreach from func function goto if impl implements import in interface is lambda let loop match mod module mut namespace new not or and package pass private protected public pub raise ref return self static struct super switch then this throw throws trait try type typedef union unless unsafe until use using val var void when where while with yield",
	constants: "true false null nil none undefined True False None",
};

const SPECS: Record<string, Spec> = {
	javascript: script(false, true),
	jsx: script(false, true),
	typescript: script(true, false),
	tsx: script(true, true),
	json: {
		rules: [
			["comment", C_COMMENT],
			["tag", String.raw`"(?:\\.|[^"\\\n])*"(?=\s*:)`],
			["string", C_STRING],
			["number", String.raw`-\d[\d.eE+-]*`],
		],
		keywords: "",
		constants: "true false null",
	},
	c: {
		rules: [
			["comment", C_COMMENT],
			["string", INCLUDED],
			["keyword", PREPROCESSOR],
			["string", C_STRING],
		],
		keywords: `${C_WORDS} restrict _Atomic _Bool _Static_assert size_t`,
		constants: "NULL true false",
	},
	cpp: {
		rules: [
			["comment", C_COMMENT],
			["string", INCLUDED],
			["keyword", PREPROCESSOR],
			["string", String.raw`\bR"\([\s\S]*?\)"|${DOUBLE}|${CHAR}`],
		],
		keywords: `${C_WORDS} alignas alignof and catch class co_await co_return co_yield concept const_cast consteval constexpr constinit decltype delete dynamic_cast explicit export final friend mutable namespace new noexcept not operator or override private protected public reinterpret_cast requires static_assert static_cast template throw try typeid typename using virtual size_t wchar_t`,
		constants: "NULL nullptr true false this",
	},
	objectivec: {
		rules: [
			["comment", C_COMMENT],
			["string", INCLUDED],
			["keyword", PREPROCESSOR],
			["string", `@?${DOUBLE}|${SINGLE}`],
			["keyword", String.raw`@[a-z]+\b`],
		],
		keywords: `${C_WORDS} id instancetype in self super nonatomic strong weak copy assign`,
		constants: "NULL nil Nil YES NO true false",
	},
	csharp: {
		rules: [
			["comment", C_COMMENT],
			["keyword", PREPROCESSOR],
			[
				"string",
				String.raw`${TRIPLE}|\$?@\$?"(?:""|[^"])*"?|\$?${DOUBLE}|${CHAR}`,
			],
		],
		keywords:
			"abstract as async await base bool break byte case catch char checked class const continue decimal default delegate do double else enum event explicit extern finally fixed float for foreach goto if implicit in init int interface internal is lock long namespace new not object operator or and out override params partial private protected public readonly record ref required return sbyte sealed short sizeof stackalloc static string struct switch throw try typeof uint ulong unchecked unsafe ushort using var virtual void volatile when where while with yield",
		soft: "get set value from select orderby group into join",
		constants: "true false null this",
	},
	java: {
		rules: JVM,
		keywords:
			"abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if implements import instanceof int interface long native new non-sealed package permits private protected public return sealed short static strictfp super switch synchronized throw throws transient try var void volatile while yield",
		soft: "record",
		constants: "true false null this",
	},
	kotlin: {
		rules: JVM,
		keywords:
			"abstract actual annotation as break by catch class companion const constructor continue crossinline data do else enum expect external final finally for fun if import in infix init inline inner interface internal is lateinit noinline object open operator out override package private protected public reified return sealed super suspend tailrec throw try typealias val var vararg when where while",
		soft: "get set",
		constants: "true false null this it",
	},
	scala: {
		rules: JVM,
		keywords:
			"abstract case catch class def derives do else end enum export extends extension final finally for given if implicit import inline lazy match new object opaque open override package private protected return sealed super then throw trait transparent try type using val var while with yield",
		constants: "true false null this",
	},
	dart: {
		rules: [
			["comment", C_COMMENT],
			[
				"string",
				String.raw`r?${TRIPLE}|r?'''[\s\S]*?(?:'''|$(?![\s\S]))|r?${DOUBLE}|r?${SINGLE}`,
			],
			["fn", String.raw`@[A-Za-z_][\w.]*`],
		],
		keywords:
			"abstract as assert async await base bool break case catch class const continue covariant default deferred do double dynamic else enum export extends extension external factory final finally for if implements import in int interface is late library mixin new num on operator part required rethrow return sealed static super switch sync throw try typedef var void when while with yield",
		soft: "get set show hide of",
		constants: "true false null this",
	},
	swift: {
		rules: [
			["comment", C_COMMENT],
			["string", `${TRIPLE}|${DOUBLE}`],
			["keyword", String.raw`[@#][A-Za-z]+\b`],
		],
		keywords:
			"actor any as associatedtype async await borrowing break case catch class consuming continue convenience default defer deinit do dynamic else enum extension fallthrough fileprivate final for func guard if import in indirect infix init inout internal is isolated lazy let macro mutating nonisolated nonmutating open operator optional override postfix precedencegroup prefix private protocol public repeat required rethrows return sending some static struct subscript super switch throw throws try typealias unowned var weak where while",
		soft: "get set willSet didSet",
		constants: "true false nil self Self",
	},
	go: {
		rules: [
			["comment", C_COMMENT],
			["string", `${DOUBLE}|\`[^\`]*\`?|${CHAR}`],
		],
		keywords:
			"break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var bool byte complex64 complex128 error float32 float64 int int8 int16 int32 int64 rune string uint uint8 uint16 uint32 uint64 uintptr any comparable",
		constants: "true false nil iota",
	},
	rust: {
		rules: [
			["comment", C_COMMENT],
			["meta", String.raw`#!?\[[^\]\n]*\]?`],
			[
				"string",
				String.raw`\bb?r"[^"]*"?|\bb?r#"[\s\S]*?"#|\bb?r##"[\s\S]*?"##|\bb?"(?:\\[\s\S]|[^"\\])*"?|\bb?${CHAR}|"(?:\\[\s\S]|[^"\\])*"?|${CHAR}`,
			],
			["keyword", String.raw`'[a-z_]\w*\b`],
			["fn", String.raw`\b[a-z_]\w*!(?=\s*[([{])`],
		],
		keywords:
			"as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref return static struct super trait type unsafe use where while bool char f32 f64 i8 i16 i32 i64 i128 isize str u8 u16 u32 u64 u128 usize",
		soft: "union",
		constants: "true false self Self",
	},
	zig: {
		rules: [
			["comment", LINE],
			["string", String.raw`\\\\[^\n]*|${DOUBLE}|${CHAR}`],
			["fn", String.raw`@[A-Za-z_]\w*`],
		],
		keywords:
			"addrspace align allowzero and anyframe anytype asm break callconv catch comptime const continue defer else enum errdefer error export extern fn for if inline linksection noalias noinline nosuspend opaque or orelse packed pub resume return struct suspend switch test threadlocal try union unreachable usingnamespace var volatile while bool f16 f32 f64 i8 i16 i32 i64 isize type u8 u16 u32 u64 usize void anyerror anyopaque noreturn",
		constants: "true false null undefined",
	},
	php: {
		rules: [
			["meta", String.raw`<\?(?:php|=)?|\?>`],
			["meta", String.raw`#\[[^\]\n]*\]?`],
			["comment", `${C_COMMENT}|${HASH}`],
			["string", String.raw`"(?:\\[\s\S]|[^"\\])*"?|'(?:\\[\s\S]|[^'\\])*'?`],
			["variable", String.raw`\$\w+`],
		],
		keywords:
			"abstract and array as bool break callable case catch class clone const continue declare default do echo else elseif empty enddeclare endfor endforeach endif endswitch endwhile enum extends final finally float fn for foreach function global goto if implements include include_once instanceof insteadof int interface isset iterable list match mixed namespace never new object or print private protected public readonly require require_once return static string switch throw trait try unset use var void while xor yield",
		constants: "true false null self parent TRUE FALSE NULL",
	},
	python: {
		rules: [
			["comment", HASH],
			[
				"string",
				String.raw`(?:\b[rRbBuUfF]{1,2})?(?:"""[\s\S]*?(?:"""|$(?![\s\S]))|'''[\s\S]*?(?:'''|$(?![\s\S]))|${DOUBLE}|${SINGLE})`,
			],
			["fn", String.raw`(?<=^[ \t]*)@[A-Za-z_][\w.]*`],
		],
		keywords:
			"and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield",
		soft: "match case type",
		constants:
			"True False None self cls int str float bool list dict set tuple bytes object",
	},
	ruby: {
		rules: [
			["comment", String.raw`^=begin[\s\S]*?(?:^=end|$(?![\s\S]))|${HASH}`],
			["string", String.raw`${C_STRING}|${"`"}[^${"`"}\n]*${"`"}?`],
			[
				"constant",
				String.raw`(?<![:\w]):[A-Za-z_]\w*[?!]?|\b[a-z_]\w*:(?![:\w])`,
			],
			["variable", String.raw`@{1,2}\w+|\$\w+`],
		],
		keywords:
			"alias and begin break case class def defined? do else elsif end ensure for if in module next not or redo rescue retry return super then undef unless until when while yield require require_relative include extend attr_accessor attr_reader attr_writer private protected public raise",
		constants: "true false nil self __FILE__ __method__",
		word: String.raw`[A-Za-z_]\w*[?!]?`,
	},
	elixir: {
		rules: [
			["comment", HASH],
			["string", `${TRIPLE}|${C_STRING}`],
			["constant", String.raw`(?<![:\w]):[A-Za-z_]\w*[?!]?|\b[a-z_]\w*:(?=\s)`],
			["variable", String.raw`@\w+`],
		],
		keywords:
			"after alias and case catch cond def defexception defguard defimpl defmacro defmodule defp defprotocol defstruct do else end fn for if import in not or quote raise receive require rescue super try unless unquote use when with",
		constants: "true false nil __MODULE__",
		word: String.raw`[A-Za-z_]\w*[?!]?`,
	},
	lua: {
		rules: [
			["comment", String.raw`--\[\[[\s\S]*?(?:\]\]|$(?![\s\S]))|--[^\n]*`],
			["string", String.raw`\[\[[\s\S]*?(?:\]\]|$(?![\s\S]))|${C_STRING}`],
		],
		keywords:
			"and break do else elseif end for function goto if in local not or repeat return then until while",
		constants: "true false nil self",
	},
	r: {
		rules: [
			["comment", HASH],
			["string", C_STRING],
		],
		keywords: "break else for function if in next repeat return while library",
		constants: "TRUE FALSE NULL NA NaN Inf",
		word: String.raw`[A-Za-z.][\w.]*`,
	},
	bash: {
		rules: [
			["comment", SPACED_HASH],
			["string", String.raw`\$?"(?:\\[\s\S]|[^"\\])*"?|\$?'[^']*'?`],
			["variable", DOLLAR],
		],
		keywords:
			"case do done elif else esac fi for function if in select then until while time",
		constants:
			"alias bg cd declare echo eval exec exit export fg getopts kill local printf pwd read readonly return set shift source test trap type ulimit umask unalias unset wait sudo",
		word: String.raw`[A-Za-z_][\w-]*`,
	},
	powershell: {
		rules: [
			["comment", String.raw`<#[\s\S]*?(?:#>|$(?![\s\S]))|${HASH}`],
			["string", String.raw`"(?:${"`"}[\s\S]|[^"${"`"}])*"?|'[^']*'?`],
			["constant", String.raw`\$(?:true|false|null)\b`],
			["variable", String.raw`\$(?:\w+(?::\w+)?|\{[^}\n]*\}?)`],
			["keyword", String.raw`(?<=\s)-[a-z]+\b`],
			["fn", String.raw`\b[a-z]+-[a-z]\w*`],
		],
		keywords:
			"begin break catch class continue data do dynamicparam else elseif end enum exit filter finally for foreach from function if in param process return switch throw trap try until using while",
		flags: "i",
	},
	dockerfile: {
		rules: [
			["comment", SPACED_HASH],
			[
				"keyword",
				String.raw`(?<=^[ \t]*)(?:FROM|RUN|CMD|LABEL|MAINTAINER|EXPOSE|ENV|ADD|COPY|ENTRYPOINT|VOLUME|USER|WORKDIR|ARG|ONBUILD|STOPSIGNAL|HEALTHCHECK|SHELL)\b|(?<=^[ \t]*FROM[^\n]*\s)AS\b`,
			],
			["string", C_STRING],
			["variable", DOLLAR],
			["attr", String.raw`(?<=\s)--[a-z][\w-]*`],
		],
		keywords: "",
		flags: "i",
		word: String.raw`[A-Za-z_][\w-]*`,
	},
	makefile: {
		rules: [
			["comment", SPACED_HASH],
			["fn", String.raw`^[\w./%$(){}-][^\n:=#]*(?=:(?!=))`],
			["variable", String.raw`^[\w.-]+(?=[ \t]*[:?+!]?=)`],
			["string", C_STRING],
			["variable", String.raw`\$(?:\([\w.-]+\)|\{[\w.-]+\}|[@<^+?*%$])`],
			[
				"keyword",
				String.raw`(?<=^[ \t]*)-?(?:include|ifeq|ifneq|ifdef|ifndef|else|endif|define|endef|export|override|vpath)\b`,
			],
		],
		keywords: "",
		word: String.raw`[A-Za-z_][\w-]*`,
	},
	sql: {
		rules: [
			["comment", String.raw`--[^\n]*|${BLOCK}|(?<=^[ \t]*)#[^\n]*`],
			[
				"string",
				String.raw`'(?:''|\\[\s\S]|[^'\\])*'?|\$\$[\s\S]*?(?:\$\$|$(?![\s\S]))`,
			],
		],
		keywords:
			"add all alter analyze and any as asc auto_increment begin between bigint binary blob bool boolean by cascade case cast char check collate column comment commit constraint create cross current_date current_timestamp database date datetime decimal declare default delete desc describe distinct double drop each else end engine exists explain extract float for foreign from full function grant group having if ilike in index inner insert int integer interval into is join json jsonb key language lateral left like limit materialized natural not nothing numeric of offset on or order outer over partition primary procedure real recursive references replace restrict returning returns revoke right rollback row rows schema select serial set smallint table temporary text then time timestamp timestamptz tinyint to transaction trigger truncate union unique unsigned update using uuid values varchar view when where window with without",
		constants: "true false null",
		flags: "i",
	},
	graphql: {
		rules: [
			["comment", HASH],
			["string", `${TRIPLE}|${DOUBLE}`],
			["variable", String.raw`\$\w+`],
			["fn", String.raw`@\w+`],
			["prop", String.raw`\b[a-z_]\w*(?=\s*(?:\([^)]*\)\s*)?:)`],
		],
		keywords:
			"directive enum extend fragment implements input interface mutation on query scalar schema subscription type union",
		constants: "true false null",
	},
	yaml: {
		rules: [
			["comment", SPACED_HASH],
			["meta", String.raw`^(?:---|\.\.\.)(?=\s|$)|^%[^\n]*`],
			[
				"tag",
				String.raw`(?:"[^"\n]*"|'[^'\n]*'|[^\s#:"'&*!|>{}[\],%@-][^\n:#{}[\],]*|(?<=\s)-(?=\w)[^\n:#]*)(?=:(?:\s|$))`,
			],
			["string", String.raw`"(?:\\[\s\S]|[^"\\])*"?|'(?:''|[^'])*'?`],
			["variable", String.raw`(?<=\s)[&*][\w-]+`],
			["type", String.raw`(?<=\s)!{1,2}[\w/.-]*`],
			["keyword", String.raw`(?<=\s)[|>][+-]?\d?(?=\s*$)`],
			[
				"constant",
				String.raw`(?<=[\s[{,])(?:true|false|null|yes|no|on|off|~|-?\d[\d_]*(?:\.\d+)?(?:e[+-]?\d+)?)(?=\s*(?:[,}\]]|\s#|$))`,
			],
			[
				"string",
				String.raw`[^\s#"'&*!|>{}[\],:-](?:[^\n#,{}[\]:]|(?<=\S)[#]|:(?=\S))*`,
			],
		],
		keywords: "",
		flags: "i",
		word: String.raw`[^\s\S]`,
	},
	toml: {
		rules: [
			["comment", HASH],
			["fn", String.raw`(?<=^[ \t]*)\[\[?[^\]\n]*\]\]?`],
			[
				"prop",
				String.raw`(?<=^[ \t]*|[{,][ \t]*)(?:[\w-]+|"[^"\n]*"|'[^'\n]*')(?:[ \t]*\.[ \t]*(?:[\w-]+|"[^"\n]*"))*(?=[ \t]*=)`,
			],
			[
				"string",
				String.raw`${TRIPLE}|'''[\s\S]*?(?:'''|$(?![\s\S]))|${DOUBLE}|'[^'\n]*'?`,
			],
			[
				"number",
				String.raw`\b\d{4}-\d\d-\d\d(?:[T ][\d:.]+(?:Z|[+-][\d:]+)?)?`,
			],
		],
		keywords: "",
		constants: "true false inf nan",
	},
	ini: {
		rules: [
			["comment", String.raw`(?<=^[ \t]*)[#;][^\n]*`],
			["fn", String.raw`(?<=^[ \t]*)\[[^\]\n]*\]?`],
			[
				"prop",
				String.raw`(?<=^[ \t]*(?:export[ \t]+)?)[\w.@*-]+(?=[ \t]*[=:])`,
			],
			["string", C_STRING],
			["variable", DOLLAR],
		],
		keywords: "export",
		constants: "true false yes no on off",
	},
};

const grammars = new Map<string, Grammar>();

function grammarOf(id: string): Grammar {
	const key = Object.hasOwn(SPECS, id) ? id : "";
	let grammar = grammars.get(key);
	if (!grammar) {
		const spec = SPECS[key] ?? OTHER;
		const fold = spec.flags === "i";
		grammar = {
			// Each rule is a group of its own; none has groups inside.
			pattern: new RegExp(
				[
					...spec.rules.map(([, source]) => `(${source})`),
					`(${NUMBER})`,
					`(${spec.word ?? WORD})`,
					"([()[\\]{}])",
				].join("|"),
				`gm${spec.flags ?? ""}`,
			),
			rules: spec.rules.map(([rule]) => rule),
			keywords: words(spec.keywords),
			soft: words(spec.soft ?? ""),
			constants: words(spec.constants ?? ""),
			fold,
			js: spec.js ?? false,
		};
		grammars.set(key, grammar);
	}
	return grammar;
}

/* ------------------------------------------------------------------ */
/* The scanner                                                         */
/* ------------------------------------------------------------------ */

/** Words before the name of a function, and before that of a type. */
const NAMES_FN = words("function def defp fn func fun sub macro defmacro");
const NAMES_TYPE = words(
	"class struct interface enum trait type protocol extends implements new impl",
);
/** After these a `/` begins a regular expression, not a division. */
const BEFORE_VALUE = words(
	"return typeof case in of delete void throw new else do yield await instanceof",
);
const NAME = /[\w$\u00a1-\uffff]/;

/** The last character before `at` that is not white space, or "". */
function before(code: string, at: number, start: number): string {
	let i = at - 1;
	while (i >= start && /\s/.test(code[i])) i--;
	return i >= start ? code[i] : "";
}

/** What follows `at`, white space left out. */
function after(code: string, at: number): string {
	let i = at;
	while (i < code.length && /\s/.test(code[i])) i++;
	return code.slice(i, i + 2);
}

const GENERIC_CALL = /<[\w \t,.[\]|"'<>]*>\(/y;

/**
 * Tokens of `code` from `start`. With `nested`, up to the `}` that closes what
 * is around it. Returns where it stopped.
 */
function scan(
	code: string,
	start: number,
	end: number,
	grammar: Grammar,
	emit: EmitToken,
	nested = false,
): number {
	const { pattern, rules, js } = grammar;
	const open: string[] = [];
	let pos = start;
	let word = "";
	let wordEnd = -1;
	while (pos < end) {
		pattern.lastIndex = pos;
		const match = pattern.exec(code);
		if (!match || match.index >= end) return end;
		const at = match.index;
		const text = match[0];
		let to = Math.min(end, at + text.length);
		let group = 1;
		while (match[group] === undefined) group++;
		const rule = rules[group - 1];
		if (rule === "template") {
			pos = template(code, at, end, grammar, emit);
			continue;
		}
		if (rule === "slash" || rule === "jsx") {
			const last = before(code, at, start);
			const value =
				!last ||
				(NAME.test(last)
					? code.slice(wordEnd, at).trim() === "" && BEFORE_VALUE.has(word)
					: !/[)\]}"'`]/.test(last));
			if (!value) pos = at + 1;
			else if (rule === "jsx") pos = element(code, at, end, grammar, emit);
			else {
				emit(at, to, "regexp");
				pos = to;
			}
			continue;
		}
		if (rule) {
			// An empty match would never move on.
			if (to === at) to++;
			emit(at, to, rule);
			pos = to;
			continue;
		}
		pos = to;
		if (group === rules.length + 1) {
			emit(at, to, "number");
			continue;
		}
		if (group === rules.length + 3) {
			if (nested && text === "}" && !open.includes("{")) return at;
			if ("([{".includes(text)) open.push(text);
			else open.pop();
			continue;
		}
		const name = grammar.fold ? text.toLowerCase() : text;
		const follows = code.slice(wordEnd, at).trim() === "" ? word : "";
		word = name;
		wordEnd = to;
		const member = code[at - 1] === "." && code[at - 2] !== ".";
		const next = after(code, to);
		if (!member || name === "await" || name === "class") {
			if (js && open.at(-1) === "{" && /^\??:(?!:)/.test(next)) {
				const last = before(code, at, start);
				if (last === "{" || last === "," || last === ";" || !last) {
					emit(at, to, "prop");
					continue;
				}
			}
			if (grammar.constants.has(name)) {
				emit(at, to, "constant");
				continue;
			}
			if (
				grammar.keywords.has(name) ||
				(grammar.soft.has(name) && /^[^.,;:)=(]/.test(next))
			) {
				emit(at, to, "keyword");
				continue;
			}
		}
		if (!member && NAMES_TYPE.has(follows)) emit(at, to, "type");
		else if (
			next[0] === "(" ||
			(NAMES_FN.has(follows) && !member) ||
			(js && next[0] === "<" && generic(code, to))
		)
			emit(at, to, "fn");
		else if (/^[A-Z][A-Z\d_]+$/.test(text)) emit(at, to, "constant");
		else if (/^[A-Z]/.test(text)) emit(at, to, "type");
		else if (member && js) emit(at, to, "prop");
	}
	return end;
}

let depth = 0;

/** Code in the braces of a template, an attribute or an element. */
function inside(
	code: string,
	start: number,
	end: number,
	grammar: Grammar,
	emit: EmitToken,
): number {
	// Nobody writes this, but a pasted file may be anything.
	if (depth > 60) return end;
	depth++;
	try {
		return scan(code, start, end, grammar, emit, true);
	} finally {
		depth--;
	}
}

/** `useState<string>(`. */
function generic(code: string, at: number): boolean {
	GENERIC_CALL.lastIndex = at;
	return GENERIC_CALL.test(code);
}

/** A template string and the code in it, from its first backtick. */
function template(
	code: string,
	start: number,
	end: number,
	grammar: Grammar,
	emit: EmitToken,
): number {
	let from = start;
	let i = start + 1;
	while (i < end) {
		const c = code[i];
		if (c === "\\") i += 2;
		else if (c === "`") {
			emit(from, i + 1, "string");
			return i + 1;
		} else if (c === "$" && code[i + 1] === "{") {
			emit(from, i, "string");
			i = inside(code, i + 2, end, grammar, emit) + 1;
			from = i;
		} else i++;
	}
	if (from < end) emit(from, end, "string");
	return end;
}

const ATTRIBUTE = /[^\s"'<>/={}]+/y;

/**
 * The inside of a tag, from after its name: attributes, their strings and, in
 * JSX, their code. Returns the position of the `>` or where the tag breaks off.
 */
function attributes(
	code: string,
	start: number,
	end: number,
	emit: EmitToken,
	script?: Grammar,
): number {
	let i = start;
	while (i < end) {
		const c = code[i];
		if (c === ">" || c === "<") return i;
		if (c === '"' || c === "'") {
			const close = code.indexOf(c, i + 1);
			const to = close < 0 || close >= end ? end : close + 1;
			emit(i, to, "string");
			i = to;
		} else if (c === "{" && script) {
			i = inside(code, i + 1, end, script, emit) + 1;
		} else {
			ATTRIBUTE.lastIndex = i;
			const name = ATTRIBUTE.exec(code);
			if (!name) {
				i++;
				continue;
			}
			const to = Math.min(end, i + name[0].length);
			emit(i, to, before(code, i, start) === "=" ? "string" : "attr");
			i = to;
		}
	}
	return end;
}

const JSX_NAME = /[\w.:-]*/y;

/** A JSX element with all that is in it, from its `<`. */
function element(
	code: string,
	start: number,
	end: number,
	grammar: Grammar,
	emit: EmitToken,
): number {
	let depth = 0;
	let i = start;
	while (i < end) {
		const c = code[i];
		if (c === "{") {
			i = inside(code, i + 1, end, grammar, emit) + 1;
			continue;
		}
		if (c !== "<") {
			i++;
			continue;
		}
		const closing = code[i + 1] === "/";
		const from = i + (closing ? 2 : 1);
		JSX_NAME.lastIndex = from;
		const name = Math.min(end, from + (JSX_NAME.exec(code)?.[0].length ?? 0));
		if (name > from) emit(from, name, "tag");
		i = attributes(code, name, end, emit, grammar);
		if (code[i] === ">") i++;
		else if (i < end) continue;
		if (closing) depth--;
		else if (code[i - 2] !== "/") depth++;
		if (depth <= 0) return i;
	}
	return end;
}

/* ------------------------------------------------------------------ */
/* HTML                                                                */
/* ------------------------------------------------------------------ */

const MARKUP =
	/<!--[\s\S]*?(?:-->|$(?![\s\S]))|<!\[CDATA\[[\s\S]*?(?:\]\]>|$(?![\s\S]))|<[!?][^>]*>?|<\/?([A-Za-z][\w.:-]*)|&(?:#\w+|\w+);|\{\{?/g;

function markup(code: string, id: string, emit: EmitToken): void {
	const template = id === "vue" || id === "svelte";
	let pos = 0;
	while (pos < code.length) {
		MARKUP.lastIndex = pos;
		const match = MARKUP.exec(code);
		if (!match) return;
		const at = match.index;
		const text = match[0];
		const name = match[1];
		pos = at + text.length;
		if (text[0] === "{") {
			if (text === (id === "svelte" ? "{" : "{{") && template)
				pos = inside(code, pos, code.length, grammarOf("typescript"), emit);
		} else if (text[0] === "&") emit(at, pos, "constant");
		else if (!name)
			emit(
				at,
				pos,
				text.startsWith("<!--")
					? "comment"
					: text.startsWith("<![")
						? "string"
						: "meta",
			);
		else {
			emit(pos - name.length, pos, "tag");
			const svelte = id === "svelte" ? grammarOf("typescript") : undefined;
			const open = pos;
			pos = attributes(code, pos, code.length, emit, svelte);
			if (code[pos] !== ">") continue;
			pos++;
			const inner = name.toLowerCase();
			if (text[1] === "/" || !/^(script|style)$/.test(inner) || id === "xml")
				continue;
			const close = code.toLowerCase().indexOf(`</${inner}`, pos);
			const end = close < 0 ? code.length : close;
			const lang = /\blang=["']?([\w-]+)/.exec(code.slice(open, pos))?.[1];
			if (inner === "style")
				styles(code, pos, end, lang === "scss" || lang === "less", emit);
			else
				scan(
					code,
					pos,
					end,
					grammarOf(findLanguage(lang ?? "")?.id ?? "javascript"),
					emit,
				);
			pos = end;
		}
	}
}

/* ------------------------------------------------------------------ */
/* CSS                                                                 */
/* ------------------------------------------------------------------ */

const CSS =
	/(\/\*[\s\S]*?(?:\*\/|$(?![\s\S])))|(\/\/[^\n]*)|("(?:\\[\s\S]|[^"\\\n])*"?|'(?:\\[\s\S]|[^'\\\n])*'?|(?<=\burl\()[^)"'\s]+)|(@[\w-]+|!\s*\w+)|(--[\w-]+|\$[\w-]+)|(#[\w-]+|\.-?[A-Za-z_][\w-]*)|(::?[A-Za-z-]+)|([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)([A-Za-z]+|%)?|(-?[A-Za-z_][\w-]*)|([{};])/g;
/** What ends the declaration that may begin here: `{` if it is a selector. */
const DECLARATION = /\s*:[^;{}]*(?:[;}]|$(?![\s\S]))/y;

/** `lines`: `//` begins a comment (SCSS, Less). */
function styles(
	code: string,
	start: number,
	end: number,
	lines: boolean,
	emit: EmitToken,
): void {
	let pos = start;
	let depth = 0;
	/** In the value of a declaration, or after an at-rule. */
	let value = false;
	while (pos < end) {
		CSS.lastIndex = pos;
		const m = CSS.exec(code);
		if (!m || m.index >= end) return;
		const at = m.index;
		const to = Math.min(end, at + m[0].length);
		pos = to;
		const [, comment, line, string, keyword, variable, selector] = m;
		const [pseudo, number, unit, word, mark] = m.slice(7);
		if (comment) emit(at, to, "comment");
		else if (line) {
			if (lines) emit(at, to, "comment");
			else pos = at + 2;
		} else if (string) emit(at, to, "string");
		else if (keyword) {
			emit(at, to, "keyword");
			value = true;
		} else if (variable) {
			emit(at, to, "variable");
			if (code.slice(to, to + 9).trimStart()[0] === ":") value = true;
		} else if (selector) {
			if (!value) emit(at, to, "fn");
			else if (selector[0] === "#") emit(at, to, "constant");
			else pos = at + 1;
		} else if (pseudo) {
			if (value) pos = at + 1;
			else emit(at, to, "attr");
		} else if (number) {
			const split = at + number.length;
			emit(at, split, "number");
			if (unit) emit(split, to, "keyword");
		} else if (word) {
			DECLARATION.lastIndex = to;
			if (!value && depth > 0 && DECLARATION.test(code)) {
				emit(at, to, "prop");
				value = true;
			} else if (code[to] === "(") emit(at, to, "fn");
			else emit(at, to, value ? "constant" : "tag");
		} else if (mark) {
			if (mark === "{") depth++;
			else if (mark === "}") depth--;
			value = false;
		}
	}
}

/* ------------------------------------------------------------------ */

function differences(code: string, emit: EmitToken): void {
	let at = 0;
	for (const line of code.split("\n")) {
		const to = at + line.length;
		const hunk = /^@@.*?@@/.exec(line);
		if (hunk) emit(at, at + hunk[0].length, "meta");
		else if (line.startsWith("@@") || /^(diff |index )/.test(line))
			emit(at, to, "meta");
		else if (line[0] === "+") emit(at, to, "inserted");
		else if (line[0] === "-") emit(at, to, "deleted");
		at = to + 1;
	}
}

/**
 * Report the tokens of `code`. Markdown is not among the languages here, it is
 * highlighted with the source (`ui/highlight.ts`).
 */
export function tokenizeCode(
	code: string,
	name: string,
	emit: EmitToken,
): void {
	if (isPlainText(name)) return;
	const id = findLanguage(name)?.id ?? "";
	const lines: EmitToken = (from, to, cls) => {
		let at = from;
		while (at < to) {
			const line = code.indexOf("\n", at);
			const stop = line < 0 || line > to ? to : line;
			if (stop > at) emit(at, stop, cls);
			at = stop + 1;
		}
	};
	if (id === "diff") differences(code, lines);
	else if (id === "css" || id === "scss" || id === "less")
		styles(code, 0, code.length, id !== "css", lines);
	else if (/^(html|xml|vue|svelte)$/.test(id)) markup(code, id, lines);
	else scan(code, 0, code.length, grammarOf(id), lines);
}
