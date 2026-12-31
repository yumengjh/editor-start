import { beforeAll, describe, expect, it } from "vitest";
import {
	createBlock,
	installPlugin,
	loadBlocks,
	parseMarkdown,
	serializeHtml,
	serializeMarkdown,
} from "../../folio/src/core";
import { blockTools, edit } from "../../folio/src/edit";
import { renderToHtml } from "../../folio/src/render-server";
import { draw, mermaidError, mermaidHtml } from "./engine";
import { bare } from "./format";
import { messages } from "./locale";
import { mermaidPlugin } from "./plugin";
import { SAMPLES } from "./samples";

const FLOW = "flowchart TD\n    A[开始] --> B{好了吗?}\n    B -->|是| C[结束]";
const block = (code: string) => createBlock("mermaid", { code });

installPlugin(mermaidPlugin() as Parameters<typeof installPlugin>[0]);

describe("before Mermaid is there", () => {
	it("shows the source, and says that something is to be loaded", async () => {
		const one = block(FLOW);
		expect(draw(FLOW)).toBeNull();
		expect(mermaidError("flowchart TD\n A -->")).toBeNull();
		expect(renderToHtml({ blocks: [one] }).html).toContain(
			'class="fo-mermaid fo-mermaid-wait"><pre>flowchart TD',
		);
		await loadBlocks([one]);
		const { html } = renderToHtml({ blocks: [one] });
		expect(html).toContain("<svg");
		expect(html).toContain("开始");
		expect(html).toContain(mermaidHtml(FLOW));
	});
});

describe("Markdown", () => {
	const same = (markdown: string) =>
		expect(serializeMarkdown(parseMarkdown(markdown)).trim()).toBe(markdown);
	it("is a fence that says mermaid", () => {
		const text = `一段\n\n\`\`\`mermaid\n${FLOW}\n\`\`\`\n\n又一段`;
		const [, diagram] = parseMarkdown(text);
		expect(diagram).toMatchObject({ type: "mermaid", props: { code: FLOW } });
		same(text);
		same("```mermaid\n```");
	});
	it("keeps what is in it as it is", () => {
		same('````mermaid\nflowchart TD\n    A["```"]\n\n    B --> A\n````');
		expect(parseMarkdown("~~~ Mermaid\npie\n~~~")[0]).toMatchObject({
			type: "mermaid",
			props: { code: "pie" },
		});
		expect(parseMarkdown("```mermaidx\npie\n```")[0].type).toBe("code");
	});
	it("is code for other programs", () => {
		expect(serializeHtml([block('pie\n "a<b" : 1')])).toBe(
			'<pre><code class="language-mermaid">pie\n &quot;a&lt;b&quot; : 1</code></pre>',
		);
	});
	it("takes the fence off what someone pastes", () => {
		expect(bare('```mermaid\npie\n  "a" : 1\n```\n')).toBe('pie\n  "a" : 1');
		expect(bare("\n\n  pie\n")).toBe("  pie");
	});
});

describe("drawing", () => {
	beforeAll(async () => {
		const all = SAMPLES.flatMap(({ en, zh }) => [en, zh]);
		await loadBlocks(all.map(block));
	});
	it("can do every sample, always in the same way", () => {
		for (const { key, en, zh } of SAMPLES) {
			for (const code of [en, zh]) {
				expect(mermaidError(code), key).toBeNull();
				expect(mermaidHtml(code)).toContain("<svg");
			}
			expect(messages.zh.mermaid.kinds).toHaveProperty(key);
			expect(messages.en.mermaid.kinds).toHaveProperty(key);
		}
	});
	it("says where something is wrong, and shows the source", () => {
		const code = "flowchart TD\n    A[开始 --> B";
		expect(mermaidError(code)).toMatchObject({ kind: "syntax", line: 2 });
		expect(mermaidHtml(code)).toBe(
			`<div class="fo-mermaid fo-mermaid-wrong"><pre>flowchart TD\n    A[开始 --&gt; B</pre></div>`,
		);
		expect(mermaidError("你好")).toMatchObject({ kind: "unknown", at: 0 });
		expect(mermaidError("")).toBeNull();
	});
	it("lets nothing in that would run or be fetched", () => {
		const code = `%%{init: {"securityLevel": "loose", "themeCSS": "*{background:url(https://x.example)}"}}%%
flowchart TD
    A["<img src=https://x.example/a.png onerror=alert(1)>"] --> B["</text><script>alert(1)</script>"]
    click A "javascript:alert(1)"
    click B "https://ok.example/"`;
		const html = mermaidHtml(code);
		expect(html).toContain("<svg");
		expect(html).not.toMatch(
			/<script|<img|javascript:|url\(["']?http|<foreign/i,
		);
		expect(html).toContain('href="https://ok.example/"');
	});
	it("leaves colors that someone chose", async () => {
		const chosen = `---\nconfig:\n  theme: dark\n---\n${FLOW}`;
		const forest = `%%{init: {"theme":"forest"}}%%\n${FLOW}`;
		await loadBlocks([block(chosen), block(forest)]);
		expect(mermaidHtml(chosen)).toContain('data-colors="dark"');
		expect(mermaidHtml(forest)).toContain('data-colors="light"');
		expect(mermaidHtml(FLOW)).not.toContain("data-colors");
	});
});

describe("agents", () => {
	const text = createBlock("paragraph", {}, [{ text: "一段" }]);
	it("are offered it", () => {
		expect(blockTools().map(({ name }) => name)).toContain("set_diagram");
	});
	it("draw a new one, and change one", async () => {
		const made = edit(
			[text],
			[
				{
					do: "tool",
					tool: "set_diagram",
					block: null,
					after: text.id,
					args: { code: `\`\`\`mermaid\n${FLOW}\n\`\`\`` },
				},
			],
		);
		expect(made.wrong).toBeUndefined();
		expect(made.wrong ?? made.blocks[1]).toMatchObject({
			type: "mermaid",
			props: { code: FLOW },
		});
	});
	it("are told what is wrong, whichever way they wrote it", async () => {
		const bad = "flowchart TD\n    A[开始 --> B";
		const asTool = edit(
			[text],
			[
				{
					do: "tool",
					tool: "set_diagram",
					block: null,
					after: null,
					args: { code: bad },
				},
			],
		);
		expect(asTool.wrong).toMatch(/Line 2, column \d+: .*\nThat line is: A\[/);
		const asText = edit(
			[text],
			[
				{
					do: "insert",
					after: text.id,
					markdown: `\`\`\`mermaid\n${bad}\n\`\`\``,
				},
			],
		);
		expect(asText.wrong).toBe(asTool.wrong);
	});
	it("may change something else where one was wrong before", () => {
		const old = block("flowchart TD\n    A[开始 --> B");
		const made = edit(
			[text, old],
			[{ do: "set", block: text.id, markdown: "改过" }],
		);
		expect(made.wrong).toBeUndefined();
	});
});
