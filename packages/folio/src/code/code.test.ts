import { describe, expect, it } from "vitest";
import { fenceInfo, parseFenceInfo } from "./info";
import {
	CODE_LANGUAGES,
	findLanguage,
	languageLabel,
	searchLanguages,
} from "./languages";
import { tokenizeCode } from "./tokenize";

/** `keyword:const` and so on, for the colored pieces only. */
function tokens(code: string, lang: string): string[] {
	const out: string[] = [];
	tokenizeCode(code, lang, (from, to, cls) =>
		out.push(`${cls}:${code.slice(from, to)}`),
	);
	return out;
}

describe("what stands after the ```", () => {
	it("reads the language, the two settings and keeps the rest", () => {
		expect(parseFenceInfo("ts")).toEqual({ language: "ts" });
		expect(parseFenceInfo("")).toEqual({ language: "" });
		expect(parseFenceInfo(" js showLineNumbers wrap=false")).toEqual({
			language: "js",
			lineNumbers: true,
			wrap: false,
		});
		expect(parseFenceInfo("showLineNumbers")).toEqual({
			language: "",
			lineNumbers: true,
		});
		expect(parseFenceInfo('js title="to wrap it" {1,3} wrap')).toEqual({
			language: "js",
			wrap: true,
			meta: 'title="to wrap it" {1,3}',
		});
	});

	it("writes them back the same", () => {
		for (const info of [
			"",
			"ts",
			"ts showLineNumbers",
			"showLineNumbers=false wrap",
			'js wrap=false title="a b" {1}',
		])
			expect(fenceInfo(parseFenceInfo(info))).toBe(info);
		// Without a language the rest would be read as one.
		expect(fenceInfo({ language: "", meta: "{1}" })).toBe("text {1}");
	});
});

describe("languages", () => {
	it("knows them by their other names", () => {
		expect(findLanguage("TS")?.id).toBe("typescript");
		expect(languageLabel("c++")).toBe("C++");
		expect(languageLabel("text")).toBe("");
		expect(languageLabel("Brainfuck")).toBe("Brainfuck");
		const names = CODE_LANGUAGES.flatMap((l) => [l.id, ...l.aliases]);
		expect(new Set(names).size).toBe(names.length);
	});

	it("puts the closest first", () => {
		expect(searchLanguages("js")[0].id).toBe("javascript");
		expect(searchLanguages("py")[0].id).toBe("python");
		expect(searchLanguages("c")[0].id).toBe("c");
		expect(searchLanguages("zzz")).toEqual([]);
	});
});

describe("tokens", () => {
	const SAMPLE =
		"/* a\n b */ const x = `a ${{ y: '}' }.y} b`;\n<a b=\"c\">{d}</a> # e\n'''f\n@g $h --i 0x1F 1.5e3 /j/g :k [l] \"m\\\"\nn";

	it("are in order, on one line, and never overlap, in any language", () => {
		for (const { id } of [...CODE_LANGUAGES, { id: "unknown" }]) {
			for (let cut = 0; cut <= SAMPLE.length; cut++) {
				const code = SAMPLE.slice(cut) + SAMPLE.slice(0, cut);
				let last = 0;
				tokenizeCode(code, id, (from, to) => {
					expect(from, id).toBeGreaterThanOrEqual(last);
					expect(to, id).toBeGreaterThan(from);
					expect(to, id).toBeLessThanOrEqual(code.length);
					expect(code.slice(from, to), id).not.toContain("\n");
					last = to;
				});
			}
		}
	});

	it("take no longer than the code is long", () => {
		const started = performance.now();
		for (const { id } of CODE_LANGUAGES)
			for (const piece of [
				"a < b ",
				"{a:",
				"<a ",
				"/a",
				'"',
				"`${",
				"a: b\n",
				"   ",
			])
				tokens(piece.repeat(1000), id);
		expect(performance.now() - started).toBeLessThan(5_000);
	});

	it("color every line of a comment or string over several", () => {
		expect(tokens("/* a\n\nb */ c", "js")).toEqual([
			"comment:/* a",
			"comment:b */",
		]);
		expect(tokens('"""a\nb"""', "py")).toEqual(['string:"""a', 'string:b"""']);
	});

	it("JavaScript: templates, regular expressions, keys, members", () => {
		expect(tokens("const s = `a ${b(`c`)} d`;", "js")).toEqual([
			"keyword:const",
			"string:`a ",
			"fn:b",
			"string:`c`",
			"string: d`",
		]);
		expect(tokens("x = /a[/]b/g; y = a / b / c", "js")).toEqual([
			"regexp:/a[/]b/g",
		]);
		expect(tokens("return /a/", "js")).toEqual([
			"keyword:return",
			"regexp:/a/",
		]);
		expect(tokens("const o = { default: 1, b: A_B };", "js")).toEqual([
			"keyword:const",
			"prop:default",
			"number:1",
			"prop:b",
			"constant:A_B",
		]);
		expect(tokens("p.catch(e).length", "js")).toEqual([
			"fn:catch",
			"prop:length",
		]);
	});

	it("TypeScript: words that are keywords only sometimes", () => {
		expect(tokens("type A = string", "ts")).toEqual([
			"keyword:type",
			"type:A",
			"constant:string",
		]);
		expect(tokens("type = get()", "ts")).toEqual(["fn:get"]);
		expect(tokens("useState<string>(1)", "ts")[0]).toBe("fn:useState");
	});

	it("JSX: elements, their text and the code in them", () => {
		expect(
			tokens("x = <A b='c' d={1}>Don't if {e()}<br /></A>; if (a <b) c", "tsx"),
		).toEqual([
			"tag:A",
			"attr:b",
			"string:'c'",
			"attr:d",
			"number:1",
			"fn:e",
			"tag:br",
			"tag:A",
			"keyword:if",
		]);
		expect(tokens("const f = <T extends X>(a: T) => a", "tsx")).not.toContain(
			"tag:T",
		);
	});

	it("HTML with script and style", () => {
		expect(
			tokens(
				'<!-- a --><p class="b" c>if &amp;</p><script>let d</script><style>p{color:red}</style>',
				"html",
			),
		).toEqual([
			"comment:<!-- a -->",
			"tag:p",
			"attr:class",
			'string:"b"',
			"attr:c",
			"constant:&amp;",
			"tag:p",
			"tag:script",
			"keyword:let",
			"tag:script",
			"tag:style",
			"tag:p",
			"prop:color",
			"constant:red",
			"tag:style",
		]);
	});

	it("CSS: selectors and declarations", () => {
		expect(
			tokens("a:hover, .b { --c: 1px; color: var(--c) !important }", "css"),
		).toEqual([
			"tag:a",
			"attr::hover",
			"fn:.b",
			"variable:--c",
			"number:1",
			"keyword:px",
			"prop:color",
			"fn:var",
			"variable:--c",
			"keyword:!important",
		]);
	});

	it("data: JSON, YAML, TOML", () => {
		expect(tokens('{"a": ["b", 1, true]}', "json")).toEqual([
			'tag:"a"',
			'string:"b"',
			"number:1",
			"constant:true",
		]);
		expect(tokens("a: b c # d\ne:\n  - 1\n  - f: http://g#h", "yaml")).toEqual([
			"tag:a",
			"string:b c ",
			"comment:# d",
			"tag:e",
			"constant:1",
			"tag:f",
			"string:http://g#h",
		]);
		expect(tokens("[a.b]\nc = 1 # d", "toml")).toEqual([
			"fn:[a.b]",
			"prop:c",
			"number:1",
			"comment:# d",
		]);
	});

	it("shell, SQL, Python, Rust, diff", () => {
		expect(tokens("if [ $# ]; then echo ${A#b} # c", "sh")).toEqual([
			"keyword:if",
			"variable:$#",
			"keyword:then",
			"constant:echo",
			"variable:${A#b}",
			"comment:# c",
		]);
		expect(tokens("Select 'a''b' -- c", "sql")).toEqual([
			"keyword:Select",
			"string:'a''b'",
			"comment:-- c",
		]);
		expect(tokens("@a\ndef b(self): return f'c'", "py")).toEqual([
			"fn:@a",
			"keyword:def",
			"fn:b",
			"constant:self",
			"keyword:return",
			"string:f'c'",
		]);
		expect(
			tokens("fn a<'b>(c: &'b str) { println!(\"d\", 'e') }", "rs"),
		).toEqual([
			"keyword:fn",
			"fn:a",
			"keyword:'b",
			"keyword:'b",
			"keyword:str",
			"fn:println!",
			'string:"d"',
			"string:'e'",
		]);
		expect(tokens("@@ -1 +1 @@ x\n-a\n+b\n c", "diff")).toEqual([
			"meta:@@ -1 +1 @@",
			"deleted:-a",
			"inserted:+b",
		]);
	});
});
