// 试 packages/document：真的编辑器，真的插件。内容会存在浏览器里。
import { documentPlugin } from "../../packages/document/dist/index.js";
import { floatGlass } from "../../packages/float-glass/dist/index.js";

const picture = (() => {
	const canvas = Object.assign(document.createElement("canvas"), { width: 1280, height: 440 });
	const c = canvas.getContext("2d");
	c.scale(2, 2);
	c.fillStyle = "#eef4ff";
	c.fillRect(0, 0, 640, 220);
	c.strokeStyle = "#3b82f6";
	c.lineWidth = 2;
	c.font = "20px sans-serif";
	c.textAlign = "center";
	[["手机", 40], ["服务", 250], ["数据", 460]].forEach(([text, x], i) => {
		c.fillStyle = "#fff";
		c.fillRect(x, 75, 140, 70);
		c.strokeRect(x, 75, 140, 70);
		c.fillStyle = "#1e3a8a";
		c.fillText(text, x + 70, 117);
		if (i) {
			c.beginPath();
			c.moveTo(x - 70, 110);
			c.lineTo(x, 110);
			c.stroke();
		}
	});
	return canvas.toDataURL("image/png");
})();

const run = (each) => (typeof each === "string" ? { text: each } : each);
let n = 0;
const block = (type, props = {}, ...content) => ({ id: `s${n++}`, type, props, ...(content.length ? { content: content.map(run) } : {}) });
const ref = (label) => ({ text: "@", marks: { link: `#@${label}` } });
const cell = (text) => [{ text }];
const plain = location.search === "?plain";
const sample = () => {
	n = 0;
	const all = [
		block("heading", { level: 1, label: "sec:intro" }, "背景"),
		block("paragraph", { style: "abstract" }, "这一段用的是“摘要”样式。点工具栏的样式按钮，再点“调整”，改的时候全文一起变。"),
		block("paragraph", {}, "整体结构见", ref("fig:arch"), "，结果见", ref("tab:result"), "。请在这一行的引用前后打拼音、退格、长按选中。"),
		block("paragraph", {}, ref("fig:arch"), "在一段的最前面，也可以在最后面，见", ref("sec:intro")),
		block("heading", { level: 2 }, "目标"),
		block("paragraph", {}, "这里引用了一个没有的东西：", ref("gone"), "，它应该是红的。"),
		block("heading", { level: 1 }, "总体设计"),
		block("image", { src: picture, alt: "" }),
		block("caption", { kind: "figure", label: "fig:arch" }, "系统结构"),
		block("caption", { kind: "table", label: "tab:result" }, "测试结果"),
		block("table", { rows: [[cell("项目"), cell("之前"), cell("之后")], [cell("打开"), cell("2.4 秒"), cell("0.6 秒")]], align: [null, null, null] }),
		block("paragraph", {}, "点“最前面加一章”，上面的编号和引用应该一起变。"),
	];
	return plain ? all.filter((each) => each.type !== "caption") : [{ id: "doc", type: "document", props: {
		numbering: { headings: true },
		styles: {
			body: { font: { zh: "仿宋", latin: "Times New Roman" }, size: 18.67, lineHeight: 1.5, firstLine: 2 },
			heading1: { font: { zh: "黑体" }, size: 24 },
			heading2: { font: { zh: "楷体" }, size: 20 },
		},
	} }, ...all];
};

// “?plain”：什么都没加的编辑器，用来核对有没有少东西。
const editor = Folio.createEditor("#editor", {
	defaultBlocks: sample(),
	locale: "zh",
	skin: floatGlass,
	plugins: plain ? [] : [documentPlugin()],
});
window.editor = editor;
document.querySelector("#again").onclick = () => editor.setBlocks(sample());
document.querySelector("#chapter").onclick = () => {
	const blocks = editor.getBlocks();
	const at = blocks[0]?.type === "document" ? 1 : 0;
	editor.setBlocks([...blocks.slice(0, at), { ...block("heading", { level: 1 }, "新的一章"), id: `c${Date.now()}` }, ...blocks.slice(at)], { history: true });
};

/* 看光标：在手机上试的时候，截图就能说清楚。 */
const out = document.querySelector("#caret");
const probe = document.querySelector("#probe");
const events = [];
const show = () => {
	if (out.hidden) return;
	const selection = getSelection();
	const node = selection.anchorNode;
	const rich = (node?.nodeType === 1 ? node : node?.parentElement)?.closest(".fo-rich");
	if (!rich) {
		out.textContent = "没有光标";
		return;
	}
	const range = selection.getRangeAt(0).cloneRange();
	const length = range.toString().length;
	range.setStart(rich, 0);
	const to = range.toString().length;
	const from = to - length;
	const all = rich.textContent;
	out.textContent = `第 ${from}${length ? `–${to}` : ""} 字  ${all.slice(Math.max(0, from - 3), from)}▏${length ? `${all.slice(from, to)}▏` : ""}${all.slice(to, to + 3)}\n${events.slice(-3).join("  ")}`;
};
probe.onclick = () => {
	out.hidden = !out.hidden;
	probe.ariaPressed = String(!out.hidden);
	show();
};
document.addEventListener("selectionchange", show);
document.addEventListener("input", (e) => { events.push(`${e.inputType}:${e.data ?? ""}`); show(); }, true);
