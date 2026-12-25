import { type Block, parseMarkdown } from "../../../packages/folio/src/index";
import {
	makeChanges,
	type ReviewChange,
} from "../../../packages/folio/src/review";

/*
 * An AI that is not one: it takes turns with every kind of change there is,
 * in what is on the screen.
 */

type Did = string | { why: string; together: true } | null;
/** Changes the blocks if it can, and says why; null if there is nothing for it. */
type Act = (blocks: Block[], free: Block[]) => Did;

/** Common ways to say something, and a shorter one. */
const SHORTER: [string, string][] = [
	["的时候", "时"],
	["可以", "能"],
	["一般", "通常"],
	["因为", "由于"],
	["大家", "各位"],
	["直接", "随时"],
	["需要", "要"],
	["今天", "今早"],
	["先", "首先"],
	["feel free to ", ""],
];

const runsOf = (block: Block) =>
	(Array.isArray(block.content) ? block.content : []) as { text?: string }[];
const wordsOf = (block: Block) =>
	runsOf(block)
		.map(({ text }) => text ?? "")
		.join("");
const pick = <T>(list: T[]): T | undefined =>
	list[Math.floor(Math.random() * list.length)];
/** Something behind one of these; the first block is the title. */
const placeIn = (blocks: Block[], free: Block[]) => {
	const block = pick(free.length ? free : blocks.slice(1));
	return block ? blocks.indexOf(block) + 1 : blocks.length;
};
const extend = (block: Block, by: string) => {
	const last = runsOf(block).at(-1);
	if (last?.text !== undefined) last.text = last.text.replace(/[。.]?$/, by);
	return last?.text !== undefined;
};

const ACTS: Record<string, Act> = {
	改一段字(_, free) {
		const block = pick(free.filter((each) => wordsOf(each).length > 5));
		if (!block) return null;
		for (const [from, to] of SHORTER) {
			const run = runsOf(block).find(({ text }) => text?.includes(from));
			if (!run?.text) continue;
			run.text = run.text.replace(from, to);
			return "说得更顺一点";
		}
		return extend(block, "，已经核对过了。") ? "我核对过，补一句" : null;
	},
	加一段(blocks, free) {
		const more = pick([
			"记得把这篇发给大家。",
			"- [ ] 周五之前再确认一次",
			"> 有问题先问我，不用等开会。",
		]);
		blocks.splice(placeIn(blocks, free), 0, ...parseMarkdown(more ?? ""));
		return "这里漏了一句";
	},
	一起改几处(_, free) {
		const some = free.filter((block) => wordsOf(block).length > 5);
		if (some.length < 3) return null;
		const three = [
			some[0],
			some[Math.floor(some.length / 2)],
			some[some.length - 1],
		];
		for (const block of three) extend(block, "（周四再看一次）。");
		return { why: "几处说的是同一件事，要一起改", together: true };
	},
	连着加三段(blocks, free) {
		const three =
			"- [ ] 先问一遍有没有人反对\n- [ ] 写成一页说明\n- [ ] 发出去，等两天";
		blocks.splice(placeIn(blocks, free), 0, ...parseMarkdown(three));
		return "拆成三步更好做";
	},
	删一段(blocks, free) {
		const block = pick(free.filter(wordsOf));
		if (!block) return null;
		blocks.splice(blocks.indexOf(block), 1);
		return "和前面重复了";
	},
	勾一个待办(_, free) {
		const block = pick(
			free.filter(({ props }) => typeof props.checked === "boolean"),
		);
		if (!block) return null;
		block.props.checked = !block.props.checked;
		return "聊天里说已经做了";
	},
	换个位置(blocks, free) {
		const block = pick(free.filter(wordsOf));
		if (!block) return null;
		const at = blocks.indexOf(block);
		const to = at > 2 ? at - 2 : at + 2;
		if (to >= blocks.length) return null;
		blocks.splice(at, 1);
		blocks.splice(to, 0, block);
		return "放在这里更好找";
	},
	改表格(_, free) {
		const table = pick(
			free.filter(
				({ props }) => Array.isArray(props.rows) && props.rows.length > 1,
			),
		);
		const cells = (table?.props.rows as { text: string }[][][] | undefined)?.at(
			-1,
		);
		if (!cells?.at(-1)?.[0]) return null;
		cells[cells.length - 1] = [{ text: "待确认" }];
		return "这一格还没有定";
	},
};
const KINDS = Object.keys(ACTS);

/** Blocks on the screen with the fewest changes that are still to be decided on. */
function freeOf(blocks: Block[], due: ReviewChange[], page: Element) {
	const asked = new Map<string, number>();
	for (const { before, after } of due) {
		const id = before?.id ?? after?.id ?? "";
		asked.set(id, (asked.get(id) ?? 0) + 1);
	}
	const some = blocks.slice(1);
	const shown = some.filter(({ id }) => {
		const name = CSS.escape(id);
		const box = page
			.querySelector(
				`[data-block-id="${name}"], [data-review-at="${name}"]:not([data-review-place="between"])`,
			)
			?.getBoundingClientRect();
		return box && box.top > 70 && box.bottom < window.innerHeight - 130;
	});
	const near = shown.length ? shown : some;
	const least = Math.min(...near.map(({ id }) => asked.get(id) ?? 0));
	return near.filter(({ id }) => (asked.get(id) ?? 0) === least);
}

let turn = 0;

/** The next kind that is possible here; null if none is. */
export function nextAct(
	before: Block[],
	due: ReviewChange[],
	page: Element,
): { changes: ReviewChange[]; said: string } | null {
	for (let tries = 0; tries < KINDS.length; tries++) {
		const kind = KINDS[turn++ % KINDS.length];
		const blocks = structuredClone(before);
		const did = ACTS[kind](blocks, freeOf(blocks, due, page));
		if (!did) continue;
		const { why, together } =
			typeof did === "string" ? { why: did, together: false } : did;
		const changes = makeChanges(before, blocks).map((change) => ({
			...change,
			why,
			...(together && { group: "together" }),
		}));
		if (!changes.length) continue;
		const first = changes[0].before ?? changes[0].after;
		const words = first ? wordsOf(first) : "";
		const short = words.length > 7 ? `${words.slice(0, 6)}…` : words;
		return { changes, said: words ? `${kind}：${short}` : kind };
	}
	return null;
}
