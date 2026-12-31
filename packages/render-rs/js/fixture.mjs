/**
 * Writes tests/drawings.json: formulas and diagrams with what the packages for
 * the browser make of them in Node, built already. `tests/page.rs` asks for the
 * same, letter by letter, and `packages/mermaid/src/drawings.test.ts` whether
 * the file is still true.
 *
 *     node js/fixture.mjs
 */
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { mathHtml } from "../../math/dist/reader.js";
import { mermaidHtml } from "../../mermaid/dist/all.js";

const formulas = [
	"E = mc^2",
	"\\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}",
	"\\begin{aligned} a &= b \\\\ &= \\text{中文} \\end{aligned}",
	"\\sum_{i=1}^{n} \\mathbb{R} \\mathcal{L} \\bigl( x \\bigr)",
	"\\foo{x}",
];
const diagrams = [
	"flowchart TD\n    A[开始] --> B{好了吗?}\n    B -->|是| C[结束]\n    subgraph 组\n    C --> D((圆))\n    end",
	"sequenceDiagram\n    participant A as 手机\n    A->>B: 上传\n    Note over A,B: 说明",
	"gantt\n    dateFormat YYYY-MM-DD\n    section 计划\n    设计 :a, 2020-01-06, 5d\n    开发 :after a, 8d",
	"mindmap\n  root((主题))\n    第一点\n      细节\n    第二点",
	'pie\n    "阅读" : 45\n    "写作" : 55',
	"classDiagram\n    Animal <|-- Duck\n    Animal : +int age",
	"stateDiagram-v2\n    [*] --> 空闲\n    空闲 --> [*]: 完成",
	"erDiagram\n    USER ||--o{ NOTE : 写",
	"timeline\n    2025 : 想法\n    2026 : 第一版",
	"---\nconfig:\n  theme: forest\n---\nflowchart LR\n    A --> B",
	"flowchart TD\n    A[开始 --> B",
];
const drawings = [
	...formulas.map((tex) => ({
		type: "math",
		props: { tex },
		html: mathHtml(tex, { display: true }),
	})),
	...diagrams.map((code) => ({
		type: "mermaid",
		props: { code },
		html: mermaidHtml(code),
	})),
];
await writeFile(
	fileURLToPath(new URL("../tests/drawings.json", import.meta.url)),
	`${JSON.stringify(drawings, null, "\t")}\n`,
);
console.log(`drawings.json: ${drawings.length} drawings`);
