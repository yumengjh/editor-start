/**
 * Writes fixture.json: documents, and what the editor itself makes of them in
 * Node. The tests of `script.rs` expect the same.
 *
 *     node js/fixture.mjs [the package of the editor, already built]
 */
import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const editor = resolve(process.argv[2] ?? here("../../folio"));
const load = (name) => import(pathToFileURL(`${editor}/dist/${name}.js`).href);
const { allSchemas, EditorStore, plainTextOf, serializeMarkdown } =
	await load("core");
const { makeChanges } = await load("review");
const { renderToHtml } = await load("render-server");

/** With its keys in order: so is every document that `serde_json` has read. */
const sorted = (value) =>
	Array.isArray(value)
		? value.map(sorted)
		: value && typeof value === "object"
			? Object.fromEntries(
					Object.keys(value)
						.sort()
						.map((key) => [key, sorted(value[key])]),
				)
			: value;

const PIXEL =
	"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
let ids = 0;
const block = (type, props = {}, ...runs) => ({
	id: `b${++ids}`,
	type,
	props,
	...(runs.length && {
		content: runs.map((run) => (typeof run === "string" ? { text: run } : run)),
	}),
});
const run = (text, marks) => ({ text, marks });
const cell = (...runs) =>
	runs.map((r) => (typeof r === "string" ? { text: r } : r));

/* Every type of the core, with what is hard about it. */
const all = [
	block("heading", { level: 1 }, "鱼忘 🐟 Fish & <Chips>"),
	block(
		"paragraph",
		{},
		"普通的一段，",
		run("粗体", { bold: true }),
		" and ",
		run("both ", { bold: true, italic: true }),
		run("code `tick`", { code: true }),
		run("链接", { link: "https://example.com/a b(1)" }),
		"。",
	),
	block(
		"paragraph",
		{ align: "center", lineHeight: 1.5, indent: 2 },
		"👨‍👩‍👧‍👦 𠮷野家 é ",
		run("红色", { color: "#e03131", size: "18px" }),
		run("底色", { bg: "#ffd00059" }),
		run("下划线", { underline: true }),
		run("删", { strike: true }),
	),
	block(
		"paragraph",
		{},
		"# not a heading\n- not a list\n1. not numbered\n> no | *star* _under_ ~~x~~ [y](z) <b>",
	),
	block("paragraph", {}),
	block("heading", { level: 3 }, ""),
	block("heading", { level: 6 }, "六级\n两行"),
	block("quote", {}, "引用\n第二行"),
	...["note", "tip", "warning", "danger"].map((variant) =>
		block("callout", { variant }, `提示 ${variant}`),
	),
	block("bulleted", { indent: 0 }, "一"),
	block("bulleted", { indent: 1 }, "一之一\n接着"),
	block("numbered", { indent: 2 }, "深处"),
	block("numbered", { indent: 2 }, "深处二"),
	block("bulleted", { indent: 0 }, "二"),
	block("numbered", { indent: 0, start: 9 }, "九"),
	block("numbered", { indent: 0 }, "十"),
	block("bulleted", { indent: 1 }, "在十下面，缩进更宽"),
	block("todo", { indent: 1, checked: true }, "做完了 ✅"),
	block("numbered", { indent: 0 }, "十一"),
	block("todo", { indent: 0, checked: false }, "没做"),
	block("todo", { indent: 5, checked: false }, "跳了几级"),
	block("code", {
		language: "rust",
		code: 'fn main() {\n\tprintln!("你好 🌍");\n}',
	}),
	block("code", {
		language: "md",
		code: "```\ninner\n```",
		lineNumbers: true,
		collapsed: true,
		marks: [{ from: 1, to: 2, color: "green" }],
	}),
	block("code", { language: "", code: PIXEL }),
	block("divider"),
	block("image", {
		src: "https://example.com/a.png",
		alt: "远处的图 [1]",
		caption: '说明 "引号"',
	}),
	block("image", {
		src: "https://example.com/b.png",
		alt: "",
		width: 50,
		align: "right",
	}),
	block("image", { src: PIXEL, alt: "合影" }),
	block("image", { src: PIXEL, alt: "有说明", caption: "2026 年", width: 40 }),
	block("image", { src: "", alt: "" }),
	block("sticker", { src: PIXEL, name: "小鱼", width: 0.4, place: "line" }),
	block("sticker", {
		src: "https://example.com/s.webp",
		name: "远",
		width: 0.2,
		place: "free",
		x: 0.5,
		y: 0.1,
		rotate: 12,
	}),
	block("attachment", {
		src: `data:application/octet-stream;base64,${"QUJD".repeat(300)}`,
		name: "报告.pdf",
		size: 900,
	}),
	block("attachment", {
		src: "https://example.com/f.zip",
		name: "f.zip",
		size: 1048576,
	}),
	block("table", {
		align: [null, "center", "right"],
		headerRow: true,
		merges: [{ row: 1, col: 0, rows: 1, cols: 2 }],
		fills: [{ row: 1, col: 2, rows: 1, cols: 1, color: "#ffd00059" }],
		rows: [
			[cell("名字"), cell(run("粗", { bold: true })), cell("a|b")],
			[cell("合并"), [], cell("两\n行")],
			[cell("🐠"), cell("data:image/png;base64,no"), []],
		],
	}),
	block("poll", {
		question: "哪天？",
		votes: [1, 2.5, null],
		nested: { deep: [[["x"]]] },
	}),
	block("numbered", { indent: 0 }, "重新从一开始"),
];

/* Anything after anything, always the same. */
let seed = 7;
const random = () => {
	seed = (seed + 0x6d2b79f5) | 0;
	let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
	t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (items) => items[Math.floor(random() * items.length)];
const WORDS = [
	"alpha",
	"编辑器",
	"文档。",
	"# not",
	"- dash",
	"> quote",
	"1. one",
	"a|b",
	"*star*",
	"_under_",
	"`tick`",
	"[link]",
	"<span>",
	"x\ny",
	"  ",
	"end.",
	"🐟🐠",
	"𠮷",
	"ひらがな",
	"한국어",
	"don't",
	"\t",
];
const MARKS = [
	undefined,
	undefined,
	undefined,
	{ bold: true },
	{ italic: true },
	{ code: true },
	{ strike: true, bold: true },
	{ link: "https://example.com/?q=鱼" },
	{ color: "#245bdb" },
];
const runs = () =>
	Array.from({ length: Math.floor(random() * 4) }, () => {
		const text = Array.from({ length: 1 + Math.floor(random() * 4) }, () =>
			pick(WORDS),
		).join(" ");
		const marks = pick(MARKS);
		return marks ? { text, marks } : { text };
	});
function anyBlock() {
	const kind = random();
	if (kind < 0.55) {
		const type = pick(["bulleted", "numbered", "todo"]);
		const props = { indent: Math.floor(random() * 4) };
		if (type === "todo") props.checked = random() < 0.5;
		if (type === "numbered" && random() < 0.2)
			props.start = 1 + Math.floor(random() * 120);
		return { ...block(type, props), content: runs() };
	}
	if (kind < 0.62)
		return block("code", {
			language: pick(["", "ts"]),
			code: pick(["const a = 1;", "```\nx", "", "a\n\nb"]),
		});
	if (kind < 0.66) return block("divider");
	if (kind < 0.7)
		return block("table", {
			align: [null, "left"],
			rows: [
				[runs(), runs()],
				[runs(), runs()],
			],
		});
	const type = pick(["paragraph", "paragraph", "heading", "quote", "callout"]);
	const props =
		type === "heading"
			? { level: 1 + Math.floor(random() * 6) }
			: type === "callout"
				? { variant: "tip" }
				: {};
	return { ...block(type, props), content: runs() };
}
function edited(blocks) {
	const next = [...blocks];
	for (let i = 0; i < blocks.length / 4; i++) {
		const at = Math.floor(random() * next.length);
		const kind = random();
		if (kind < 0.3) next.splice(at, 1);
		else if (kind < 0.6) next.splice(at, 0, anyBlock());
		else if (kind < 0.8)
			next.splice(Math.floor(random() * next.length), 0, ...next.splice(at, 1));
		else next[at] = { ...anyBlock(), id: next[at].id };
	}
	return next;
}

const FILES = new Set(["image", "attachment", "sticker"]);
const inside = ({ type, props }) =>
	FILES.has(type) && props.src.startsWith("data:");
const addressOf = ({ id }) => `yueditor:file/${id}`;
/** In Markdown every file is a picture with its name. */
const pictured = (b) => {
	if (!inside(b)) return b;
	if (b.type === "sticker") return addressed(b);
	const { alt, name, caption, width } = b.props;
	return {
		...b,
		type: "image",
		props: { src: addressOf(b), alt: alt ?? name, ...(caption && { caption }), ...(width && { width }) },
	};
};
const addressed = (b) =>
	inside(b) ? { ...b, props: { ...b.props, src: addressOf(b) } } : b;

const expected = (blocks, after) => {
	const store = new EditorStore(blocks);
	const { words, chars } = store.getStats();
	return {
		markdown: serializeMarkdown(blocks.map(pictured)),
		text: blocks.map((b) => plainTextOf(b)),
		outline: store.getOutline(),
		count: { words, chars },
		html: renderToHtml({ blocks: blocks.map(addressed) }).html,
		changes: makeChanges(blocks, after),
	};
};

const digest = (value) =>
	createHash("sha256")
		.update(JSON.stringify(sorted(value)))
		.digest("hex");

const changed = all.flatMap((b, i) => {
	if (i % 7 === 3) return [];
	if (i % 7 === 5)
		return [
			{ ...b, props: { ...b.props, note: "改过" } },
			block("paragraph", {}, `新的 ${i}`),
		];
	return [b];
});
changed.push(...changed.splice(2, 1));
// Only the picture is another one.
const picture = changed.findIndex((b) => b.props.alt === "合影");
changed[picture] = {
	...changed[picture],
	props: { ...changed[picture].props, src: `${PIXEL}AAAA` },
};

const missing = allSchemas().filter(
	({ type }) => !all.some((b) => b.type === type),
);
if (missing.length)
	throw new Error(`Nothing of type ${missing.map((s) => s.type)}`);

const documents = [
	{ name: "all", before: all, after: changed },
	...Array.from({ length: 4 }, (_, i) => {
		const before = Array.from({ length: 50 }, anyBlock);
		return { name: `random ${i + 1}`, before, after: edited(before) };
	}),
]
	.map(sorted)
	.map((doc) => ({ ...doc, expected: expected(doc.before, doc.after) }));

/** The first of them over and over; too long to be kept, so only its digests. */
const times = 50;
const over = (blocks) =>
	Array.from({ length: times }, (_, i) =>
		blocks.map((b) => ({ ...b, id: `${b.id}-${i}` })),
	).flat();
const long = over(documents[0].before);
const digests = Object.fromEntries(
	Object.entries(expected(long, over(documents[0].after))).map(
		([name, value]) => [name, digest(value)],
	),
);

const json = JSON.stringify({
	documents,
	long: { times, blocks: long.length, digests },
});
await writeFile(here("fixture.json"), `${json}\n`);
console.log(
	`fixture.json: ${Buffer.byteLength(json)} bytes, long: ${long.length} blocks`,
);
