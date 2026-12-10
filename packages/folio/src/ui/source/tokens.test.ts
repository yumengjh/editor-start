import { describe, expect, it } from "vitest";
import { highlightCode, highlightMarkdown } from "../highlight";
import { codeTokens, markdownTokens, type Token } from "./tokens";

const esc = (text: string) =>
	text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Render nested tokens the way the HTML highlighters write spans. */
function render(text: string, tokens: Token[]): string {
	let out = "";
	let pos = 0;
	const stack: Token[] = [];
	const close = () => {
		const top = stack.pop() as Token;
		out += `${esc(text.slice(pos, top.to))}</span>`;
		pos = top.to;
	};
	for (const t of tokens) {
		while (stack.length && stack[stack.length - 1].to <= t.from) {
			const top = stack[stack.length - 1];
			// An empty token at the same spot as its predecessor stays a sibling.
			if (top.to === t.from && top.from === top.to && t.from === t.to) break;
			close();
		}
		out += `${esc(text.slice(pos, t.from))}<span class="fo-tk-${t.cls}">`;
		pos = t.from;
		stack.push(t);
	}
	while (stack.length) close();
	return out + esc(text.slice(pos));
}

const html = (source: string) => highlightMarkdown(source).join("\n");

const SAMPLES = [
	"# Title",
	"## **Bold** heading with `code` and [link](https://x.y)",
	"#nospace",
	"####### seven",
	"---",
	"* * *",
	"___",
	"> quote with *italic*",
	"> > nested _under_ quote",
	"> [!NOTE] an alert with **bold**",
	"- item",
	"  - nested item with ~~strike~~",
	"1. first",
	"2) second",
	"- [ ] task",
	"- [x] done <u>under</u>",
	"| a | b |",
	"| --- | :-: |",
	"|a|**b**|",
	"text with \\* escape and <https://auto.link>",
	"![image](a.png) and [](empty) and [x]()",
	"**unclosed bold",
	"mixed **bold _italic_ bold** end",
	"__b__ and _i_ and *i* and snake_case_word",
	"`` code with ` tick ``",
	"a < b & c > d",
	"",
	"<u >spaced</u >",
	"```js\nconst x = 1; // note\nfunction f(a) { return \"s\" + 'c'; }\nclass Foo extends Bar {}\n```",
	"~~~python\n# comment\ndef f(x):\n    return 0x1F + 2.5e3\n~~~",
	"````md\n# inner heading\n- inner list\n````",
	"```diff\n+ added\n- removed\n@@ hunk @@\n same\n```",
	"```\nplain <b>text</b>\n```",
	"```sql\nSELECT * FROM t -- trailing\n```",
	'```html\n<div class="a">x</div>\n```',
	"```js\nlet a = 1;\n~~~ not a close\n```",
	"~~~\nstill ``` code\n~~~~",
	"   ```ts\nconst y: Type = call(1);\n   ```",
	"```js\nunclosed();\nfence",
	"# a\n\n```rust\nfn main() { let mut v = vec![1]; }\n```\n\n> after",
];

describe("source tokens match the HTML highlighter", () => {
	for (const source of SAMPLES) {
		it(JSON.stringify(source.slice(0, 40)), () => {
			expect(render(source, markdownTokens(source))).toBe(html(source));
		});
	}

	it("matches on random Markdown-like lines", () => {
		const alphabet = "ab #*_[]()!\\<>|-+1.:xX/u";
		let seed = 7;
		const rand = (n: number) => {
			seed = (seed * 1103515245 + 12345) & 0x7fffffff;
			return seed % n;
		};
		for (let i = 0; i < 3000; i++) {
			const lines: string[] = [];
			for (let l = 1 + rand(3); l > 0; l--) {
				let line = "";
				for (let c = rand(24); c > 0; c--)
					line += alphabet[rand(alphabet.length)];
				lines.push(line);
			}
			const source = lines.join("\n");
			expect(render(source, markdownTokens(source)), source).toBe(html(source));
		}
	});

	it("code tokens match highlightCode", () => {
		const cases: [string, string][] = [
			["const a = foo(1) /* c */ + `t` + Bar;", "ts"],
			["x = 'a' # c", "python"],
			["SELECT 1 -- c", "sql"],
			['<a href="x">', "html"],
			["+a\n-b\n@@ c\nd", "diff"],
			["plain", "plaintext"],
		];
		for (const [code, lang] of cases)
			expect(render(code, codeTokens(code, lang))).toBe(
				highlightCode(code, lang),
			);
	});
});
