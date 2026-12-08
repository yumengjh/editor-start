/**
 * Deterministic test documents for performance work.
 *
 * `generateBlocks({ blocks, seed, locale })` returns the same `Block[]` for
 * the same options on every machine and in every runtime: ids, structure and
 * text all come from seeded PRNG streams (no `Math.random`, no clock).
 *
 * - Block types follow `BLOCK_MIX` (≈60% paragraphs, ≈20% list items, plus
 *   headings, code, quotes, callouts, tables, images and dividers). They are
 *   dealt from shuffled "bags" of 100 blocks, so every part of the document
 *   keeps the same proportions; list items come in runs, sometimes nested.
 * - Text is Chinese, English, or both (switching language at headings), with
 *   inline marks (bold, italic, code, links, colors). Text blocks average about
 *   50 words (CJK characters count one each), the design's 100k blocks / 5M 字.
 * - Structure and ids depend only on the seed, not on the locale, and a shorter
 *   document is always a prefix of a longer one with the same seed.
 */
import { countWords, plainTextOf, serializeMarkdown } from "../src/core";
import { normalize } from "../src/model/inline";
import type { Block, Marks, Run } from "../src/model/types";

export type BenchLocale = "zh" | "en" | "mixed";

export interface GenerateOptions {
	/** Number of blocks to generate (at least 1). */
	blocks: number;
	/** PRNG seed: the same seed always gives the same document. Default 1. */
	seed?: number;
	/** Text language; `mixed` switches between Chinese and English at headings. Default `mixed`. */
	locale?: BenchLocale;
}

/** Block types produced by the generator. */
export type BenchBlockType =
	| "paragraph"
	| "bulleted"
	| "numbered"
	| "todo"
	| "heading"
	| "code"
	| "quote"
	| "callout"
	| "table"
	| "image"
	| "divider";

/** Target share of each block type (sums to 1). */
export const BLOCK_MIX: Readonly<Record<BenchBlockType, number>> = {
	paragraph: 0.6,
	bulleted: 0.09,
	numbered: 0.07,
	todo: 0.04,
	heading: 0.08,
	code: 0.03,
	quote: 0.03,
	callout: 0.02,
	table: 0.02,
	image: 0.01,
	divider: 0.01,
};

export const LIST_TYPES: ReadonlySet<string> = new Set([
	"bulleted",
	"numbered",
	"todo",
]);

/** Blocks per shuffled bag; each bag holds exactly the `BLOCK_MIX` proportions. */
const BAG_SIZE = 100;

/* ------------------------------------------------------------------ */
/* Seeded randomness                                                   */
/* ------------------------------------------------------------------ */

export interface Random {
	/** Unsigned 32-bit integer. */
	uint32(): number;
	/** Float in [0, 1). */
	next(): number;
	/** Integer in [min, max], both inclusive. */
	int(min: number, max: number): number;
	/** True with probability `p`. */
	chance(p: number): boolean;
	pick<T>(items: readonly T[]): T;
}

/**
 * sfc32 seeded through splitmix32. `stream` selects an independent sequence
 * for the same seed, so structure, text and ids don't disturb each other.
 */
export function createRandom(seed: number, stream = 0): Random {
	let s = (seed ^ Math.imul(stream + 1, 0x9e3779b9)) >>> 0;
	const splitmix = () => {
		s = (s + 0x9e3779b9) >>> 0;
		let z = s;
		z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
		z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
		return (z ^ (z >>> 16)) >>> 0;
	};
	let a = splitmix();
	let b = splitmix();
	let c = splitmix();
	let d = splitmix();
	const uint32 = () => {
		const t = (((a + b) | 0) + d) | 0;
		d = (d + 1) | 0;
		a = b ^ (b >>> 9);
		b = (c + (c << 3)) | 0;
		c = (c << 21) | (c >>> 11);
		c = (c + t) | 0;
		return t >>> 0;
	};
	for (let i = 0; i < 12; i++) uint32();
	const next = () => uint32() / 4294967296;
	return {
		uint32,
		next,
		int: (min, max) => min + Math.floor(next() * (max - min + 1)),
		chance: (p) => next() < p,
		pick: (items) => items[Math.floor(next() * items.length)],
	};
}

/** Stream ids for `createRandom`. */
const STRUCTURE = 1;
const TEXT = 2;
const IDS = 3;

const ID_ALPHABET =
	"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/** 16 base-62 characters (~95 bits), the length the design plans for block ids. */
function randomId(rng: Random): string {
	let id = "";
	for (let i = 0; i < 16; i++) id += ID_ALPHABET[rng.uint32() % 62];
	return id;
}

/* ------------------------------------------------------------------ */
/* Vocabulary                                                          */
/* ------------------------------------------------------------------ */

const words = (list: string) => list.trim().split(/\s+/);

const EN_WORDS = words(`
the a an of to in for on with by from and or but that this these each every
when while after before because if then so also only more most some many few
new old large small fast slow simple stable local remote shared single current
previous next final initial visible hidden editor document block paragraph
heading list table image cell row column version change update history
snapshot cursor selection caret range offset index tree node leaf page layer
view model store state event listener command operation transaction provider
server client worker thread browser network storage cache memory disk file
format schema field value property key hash manifest diff merge conflict user
team reader writer author reviewer project release feature issue test benchmark
metric latency frame scroll render layout paint style theme font text word
character line section chapter outline search query result error warning note
plan design goal risk cost budget time second minute hour day week keeps makes
takes uses needs shows moves writes reads loads saves sends receives builds
measures tracks stores updates renders merges splits joins creates deletes
inserts replaces restores compares computes returns handles ignores supports
requires allows prevents reduces improves increases avoids follows starts stops
waits runs opens closes quickly slowly safely often rarely always never usually
again together already still soon later early carefully directly roughly
exactly nearly clearly
`);

const ZH_WORDS = words(`
文档 编辑器 段落 标题 列表 表格 图片 代码 引用 提示框 版本 历史 协作 同步 存储
服务器 客户端 浏览器 网络 缓存 内存 性能 延迟 滚动 渲染 布局 选区 光标 输入法
快捷键 工具栏 菜单 大纲 搜索 替换 导出 导入 格式 样式 主题 字体 字数 用户 团队
作者 读者 项目 需求 设计 方案 目标 风险 成本 时间 测试 指标 基线 数据 结构 模型
接口 事件 命令 操作 事务 撤销 重做 合并 冲突 拆分 移动 删除 插入 修改 恢复 对比
计算 加载 保存 发送 接收 记录 统计 检查 处理 支持 需要 允许 避免 减少 提高 增加
保持 开始 结束 等待 运行 打开 关闭 我们 他们 这个 那些 每个 所有 一些 很多 新的
旧的 大型 小型 快速 稳定 本地 远程 共享 当前 之前 之后 最后 首先 然后 因为 所以
如果 但是 而且 或者 已经 仍然 通常 总是 从不 经常 很少 直接 大约 准确 几乎 一起
再次 尽快 稍后 提前 仔细 简单 复杂 可靠 清晰 完整 部分 全部 一次 多次 每天 每周
页面 窗口 区域 位置 范围 偏移 索引 节点 叶子 分片 骨架 内容 属性 字段 哈希 清单
快照 增量 变更 订阅 通知 视口 高度 宽度 估计 测量 实测 平均 最大 最小 体验 流畅
卡顿 响应 交互 反馈 问题 原因 结果 方法 步骤 规则 约定 文件 目录 链接 附件 的 了
在 和 与 把 被 对 从 到 是 有 也 都 就 还 会 能 要 让 给
`);

/** English terms that show up inside Chinese technical writing. */
const ZH_TERMS = words(`
API React CRDT JSON Markdown IndexedDB Worker DOM CSS Loro Yjs Playwright
TypeScript Vite BlockTree
`);

const CODE_SPANS = words(`
setBlocks() getMarkdown() BlockTree useEditor store.commit props.indent Run[]
onChange EditorStore flushFocus() data-block-id serializeWithMap listOrdinals
requestAnimationFrame performance.mark
`);

const COLORS = ["#d9480f", "#2f9e44", "#1971c2", "#9c36b5"];
const BACKGROUNDS = ["#fff3bf", "#d3f9d8", "#e7f5ff", "#f3d9fa"];
const IMAGES = ["/og-default.png", "/og-default.svg", "/icon-512.png"];
const CALLOUTS = ["note", "tip", "warning", "danger"] as const;
const HEADING_LEVELS = [
	2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 3, 3, 3, 3, 3, 3, 3, 4, 4, 4,
];

/* ------------------------------------------------------------------ */
/* Inline text                                                         */
/* ------------------------------------------------------------------ */

type Lang = "zh" | "en";

interface Piece {
	text: string;
	/** Words can carry marks; spaces and punctuation stay plain at span edges. */
	word: boolean;
}

const capitalize = (w: string) => w[0].toUpperCase() + w.slice(1);

function sentencePieces(rng: Random, lang: Lang, min: number, max: number) {
	const out: Piece[] = [];
	const count = rng.int(min, max);
	const comma = count >= 7 ? rng.int(2, count - 3) : -1;
	if (lang === "en") {
		for (let i = 0; i < count; i++) {
			if (i > 0) out.push({ text: " ", word: false });
			const w = rng.pick(EN_WORDS);
			out.push({ text: i === 0 ? capitalize(w) : w, word: true });
			if (i === comma) out.push({ text: ",", word: false });
		}
		out.push({ text: ".", word: false });
		return out;
	}
	let prevTerm = false;
	for (let i = 0; i < count; i++) {
		const term = rng.chance(0.06);
		if (i > 0 && (term || prevTerm) && out[out.length - 1].word)
			out.push({ text: " ", word: false });
		out.push({
			text: term ? rng.pick(ZH_TERMS) : rng.pick(ZH_WORDS),
			word: true,
		});
		if (i === comma) out.push({ text: "，", word: false });
		prevTerm = term;
	}
	out.push({ text: "。", word: false });
	return out;
}

function sentences(
	rng: Random,
	lang: Lang,
	count: [number, number],
	size: [number, number],
): Piece[] {
	const out: Piece[] = [];
	const n = rng.int(count[0], count[1]);
	for (let i = 0; i < n; i++) {
		if (i > 0 && lang === "en") out.push({ text: " ", word: false });
		out.push(...sentencePieces(rng, lang, size[0], size[1]));
	}
	return out;
}

/**
 * Turn pieces into runs, marking a few short word spans. Marked spans never
 * touch: at least one plain word separates them, as in real writing.
 */
function toRuns(rng: Random, pieces: Piece[]): Run[] {
	const runs: Run[] = [];
	let span: { marks: Marks; left: number } | null = null;
	let plainWords = 1;
	for (let i = 0; i < pieces.length; i++) {
		const piece = pieces[i];
		if (!piece.word) {
			// Spaces inside a multi-word span keep its marks; punctuation ends it.
			const inside =
				span && span.left > 0 && piece.text === " " && pieces[i + 1]?.word;
			if (!inside) span = null;
			runs.push(
				span ? { text: piece.text, marks: span.marks } : { text: piece.text },
			);
			continue;
		}
		if (!span && plainWords > 0) {
			const r = rng.next();
			if (r < 0.025) span = { marks: { bold: true }, left: rng.int(1, 3) };
			else if (r < 0.04)
				span = { marks: { italic: true }, left: rng.int(1, 2) };
			else if (r < 0.06) {
				runs.push({ text: rng.pick(CODE_SPANS), marks: { code: true } });
				plainWords = 0;
				continue;
			} else if (r < 0.072) {
				const slug =
					piece.text.toLowerCase().replace(/[^a-z0-9]+/g, "") || "page";
				const href = `https://example.com/docs/${slug}`;
				span = { marks: { link: href }, left: rng.int(1, 3) };
			} else if (r < 0.075) span = { marks: { strike: true }, left: 1 };
			else if (r < 0.078)
				span = { marks: { color: rng.pick(COLORS) }, left: rng.int(1, 2) };
			else if (r < 0.081)
				span = { marks: { bg: rng.pick(BACKGROUNDS) }, left: rng.int(1, 2) };
		}
		if (span) {
			runs.push({ text: piece.text, marks: span.marks });
			plainWords = 0;
			span.left--;
			if (span.left <= 0) span = null;
		} else {
			runs.push({ text: piece.text });
			plainWords++;
		}
	}
	return normalize(runs);
}

const plain = (pieces: Piece[]) => pieces.map((p) => p.text).join("");

function title(rng: Random, lang: Lang): string {
	if (lang === "en") {
		const n = rng.int(2, 6);
		const out: string[] = [];
		for (let i = 0; i < n; i++) out.push(capitalize(rng.pick(EN_WORDS)));
		return out.join(" ");
	}
	let s = "";
	const n = rng.int(2, 4);
	for (let i = 0; i < n; i++) s += rng.pick(ZH_WORDS);
	return s;
}

/* ------------------------------------------------------------------ */
/* Blocks                                                              */
/* ------------------------------------------------------------------ */

const CODE_LANGS = [
	"ts",
	"js",
	"python",
	"go",
	"rust",
	"bash",
	"json",
	"sql",
	"css",
];
const IDENTS = words(`
blocks block doc tree node index offset height state store range cursor items
result value config options entry page version hash width count
`);

function codeLine(rng: Random, lang: string): string {
	const id = rng.pick(IDENTS);
	const other = rng.pick(IDENTS);
	const n = rng.int(0, 999);
	const comment = plain(sentencePieces(rng, "en", 3, 7))
		.slice(0, -1)
		.toLowerCase();
	switch (lang) {
		case "python":
			return rng.pick([
				`def load_${id}(${other}):`,
				`    return ${other}.${id}`,
				`# ${comment}`,
				`${id} = compute(${other}, ${n})`,
				`for ${id} in ${other}s:`,
			]);
		case "go":
			return rng.pick([
				`func Load(${id} *State) error {`,
				`\t${id} := compute(${other}, ${n})`,
				"\treturn nil",
				"}",
				`// ${comment}`,
			]);
		case "rust":
			return rng.pick([
				`fn load(${id}: &State) -> usize {`,
				`    let ${id} = ${other}.len() + ${n};`,
				"}",
				`// ${comment}`,
			]);
		case "bash":
			return rng.pick([
				"pnpm build",
				`export FOLIO_${id.toUpperCase()}=${n}`,
				`# ${comment}`,
				`echo "${comment}"`,
			]);
		case "json":
			return `  "${id}": ${n},`;
		case "sql":
			return `SELECT ${id}, ${other} FROM ${id}s WHERE ${other} > ${n};`;
		case "css":
			return `.fo-${id} { margin-top: ${n % 48}px; }`;
		default:
			return rng.pick([
				`const ${id} = compute(${other}, ${n});`,
				`if (${id}.${other} > ${n}) return ${id};`,
				`export function load(${id}: State): number {`,
				"}",
				`// ${comment}`,
				`  await store.commit(${id});`,
			]);
	}
}

function codeBlock(rng: Random) {
	const language = rng.pick(CODE_LANGS);
	const lines: string[] = [];
	const n = rng.int(3, 14);
	for (let i = 0; i < n; i++) lines.push(codeLine(rng, language));
	return { language, code: lines.join("\n") };
}

function tableBlock(rng: Random, lang: Lang) {
	const cols = rng.int(2, 4);
	const rowCount = rng.int(3, 6);
	const rows: Run[][][] = [];
	for (let r = 0; r < rowCount; r++) {
		const row: Run[][] = [];
		for (let c = 0; c < cols; c++) {
			if (r === 0)
				row.push([{ text: title(rng, lang).split(" ").slice(0, 2).join(" ") }]);
			else if (rng.chance(0.3)) row.push([{ text: String(rng.int(1, 9999)) }]);
			else row.push(toRuns(rng, sentencePieces(rng, lang, 1, 4).slice(0, -1)));
		}
		rows.push(row);
	}
	const align = Array.from({ length: cols }, () =>
		rng.chance(0.7) ? null : rng.pick(["left", "center", "right"] as const),
	);
	return { rows, align };
}

interface Unit {
	type: BenchBlockType;
	/** Consecutive blocks of this type (list runs are longer than one). */
	length: number;
}

function bag(rng: Random): Unit[] {
	const units: Unit[] = [];
	for (const [type, share] of Object.entries(BLOCK_MIX) as Array<
		[BenchBlockType, number]
	>) {
		let left = Math.round(share * BAG_SIZE);
		while (left > 0) {
			const length = LIST_TYPES.has(type) ? Math.min(left, rng.int(2, 6)) : 1;
			units.push({ type, length });
			left -= length;
		}
	}
	for (let i = units.length - 1; i > 0; i--) {
		const j = rng.int(0, i);
		[units[i], units[j]] = [units[j], units[i]];
	}
	return units;
}

/**
 * Generate a document of exactly `options.blocks` blocks. The first block is
 * an H1 title; the rest is dealt from shuffled bags (see `BLOCK_MIX`).
 */
export function generateBlocks(options: GenerateOptions): Block[] {
	const count = Math.max(1, Math.floor(options.blocks));
	const seed = options.seed ?? 1;
	const locale = options.locale ?? "mixed";
	const structure = createRandom(seed, STRUCTURE);
	const text = createRandom(seed, TEXT);
	const ids = createRandom(seed, IDS);
	const seen = new Set<string>();
	const nextId = () => {
		let id = randomId(ids);
		while (seen.has(id)) id = randomId(ids);
		seen.add(id);
		return id;
	};

	// The language coin is always drawn, so the structure never depends on the locale.
	const coin = (): Lang => (structure.chance(0.5) ? "zh" : "en");
	const first = coin();
	let lang: Lang = locale === "mixed" ? first : locale;
	const out: Block[] = [
		{
			id: nextId(),
			type: "heading",
			props: { level: 1 },
			content: [
				{
					text:
						lang === "zh"
							? `Folio 基准测试文档 · 种子 ${seed}`
							: `Folio benchmark document · seed ${seed}`,
				},
			],
		},
	];

	const make = (type: BenchBlockType, indent: number): Block => {
		const id = nextId();
		switch (type) {
			case "paragraph":
				return {
					id,
					type,
					props: {},
					content: toRuns(
						text,
						lang === "en"
							? sentences(text, lang, [2, 6], [10, 25])
							: sentences(text, lang, [2, 6], [6, 13]),
					),
				};
			case "heading":
				return {
					id,
					type,
					props: { level: structure.pick(HEADING_LEVELS) },
					content: [{ text: title(text, lang) }],
				};
			case "bulleted":
			case "numbered":
				return {
					id,
					type,
					props: { indent },
					content: toRuns(text, sentencePieces(text, lang, 4, 14)),
				};
			case "todo":
				return {
					id,
					type,
					props: { indent, checked: text.chance(0.4) },
					content: toRuns(text, sentencePieces(text, lang, 3, 10)),
				};
			case "quote":
				return {
					id,
					type,
					props: {},
					content: toRuns(text, sentences(text, lang, [1, 3], [6, 16])),
				};
			case "callout":
				return {
					id,
					type,
					props: { variant: text.pick(CALLOUTS) },
					content: toRuns(text, sentences(text, lang, [1, 2], [6, 16])),
				};
			case "code":
				return { id, type, props: codeBlock(text) };
			case "table":
				return { id, type, props: tableBlock(text, lang) };
			case "image": {
				const props: Record<string, unknown> = {
					src: text.pick(IMAGES),
					alt: plain(sentencePieces(text, lang, 2, 6)).slice(0, -1),
				};
				if (text.chance(0.3)) props.width = text.pick([60, 80]);
				return { id, type, props };
			}
			case "divider":
				return { id, type, props: {} };
		}
	};

	while (out.length < count) {
		for (const unit of bag(structure)) {
			let indent = 0;
			for (let i = 0; i < unit.length && out.length < count; i++) {
				if (unit.type === "heading") {
					const next = coin();
					if (locale === "mixed") lang = next;
				}
				if (i > 0) {
					const step = structure.next();
					if (step < 0.15) indent = Math.min(indent + 1, 2);
					else if (step < 0.3) indent = Math.max(indent - 1, 0);
				}
				out.push(make(unit.type, indent));
			}
			if (out.length >= count) break;
		}
	}
	return out;
}

/** The same document as Markdown (`serializeMarkdown(generateBlocks(options))`). */
export function generateMarkdown(options: GenerateOptions): string {
	return serializeMarkdown(generateBlocks(options));
}

/* ------------------------------------------------------------------ */
/* Inspection                                                          */
/* ------------------------------------------------------------------ */

export interface DocStats {
	blocks: number;
	/** Characters of plain text (code and table cells included). */
	chars: number;
	/** Words, counting each CJK character as one (`countWords`). */
	words: number;
	/** Number of blocks of each type. */
	types: Record<string, number>;
}

export function docStats(blocks: readonly Block[]): DocStats {
	const types: Record<string, number> = {};
	let chars = 0;
	let wordCount = 0;
	for (const block of blocks) {
		types[block.type] = (types[block.type] ?? 0) + 1;
		const plainText = plainTextOf(block);
		chars += plainText.length;
		wordCount += countWords(plainText);
	}
	return { blocks: blocks.length, chars, words: wordCount, types };
}

/**
 * Index of the paragraph closest to the middle of the document whose text
 * ends without marks, so typing at its end takes the plain native path; -1
 * when there is none.
 */
export function findTypingTarget(blocks: readonly Block[]): number {
	const middle = Math.floor(blocks.length / 2);
	const ok = (i: number) => {
		const block = blocks[i];
		const last = block?.content?.[block.content.length - 1];
		return block?.type === "paragraph" && last !== undefined && !last.marks;
	};
	for (let d = 0; d <= blocks.length; d++) {
		if (ok(middle + d)) return middle + d;
		if (ok(middle - d)) return middle - d;
	}
	return -1;
}
