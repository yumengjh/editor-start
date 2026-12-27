import { type Block, parseMarkdown } from "../../../packages/folio/src/index";
import {
	makeChanges,
	type ReviewChange,
} from "../../../packages/folio/src/review";
import type { Locale } from "../../i18n/routing";

/*
 * An AI that is not one: it takes turns with every kind of change there is,
 * in what is on the screen.
 */

type Did = string | { why: string; together: true } | null;
/** Changes the blocks if it can, and says why; null if there is nothing for it. */
type Act = (blocks: Block[], free: Block[], words: Words) => Did;

/** What it writes and why, and what each of its turns is called. */
const WORDS = {
	zh: {
		/** Common ways to say something, and a shorter one. */
		shorter: [
			["的时候", "时"],
			["可以", "能"],
			["一般", "通常"],
			["因为", "由于"],
			["大家", "各位"],
			["直接", "随时"],
			["需要", "要"],
			["今天", "今早"],
			["先", "首先"],
		],
		smoother: "说得更顺一点",
		checked: ["，已经核对过了。", "我核对过，补一句"],
		more: [
			"记得把这篇发给大家。",
			"- [ ] 周五之前再确认一次",
			"> 有问题先问我，不用等开会。",
		],
		missing: "这里漏了一句",
		again: ["（周四再看一次）。", "几处说的是同一件事，要一起改"],
		steps: [
			"- [ ] 先问一遍有没有人反对\n- [ ] 写成一页说明\n- [ ] 发出去，等两天",
			"拆成三步更好做",
		],
		twice: "和前面重复了",
		done: "聊天里说已经做了",
		easier: "放在这里更好找",
		cell: ["待确认", "这一格还没有定"],
		kinds: {
			say: "改一段字",
			add: "加一段",
			several: "一起改几处",
			steps: "连着加三段",
			remove: "删一段",
			tick: "勾一个待办",
			move: "换个位置",
			table: "改表格",
		},
		between: "：",
		elsewhere: ["，这一句是在别处加的。", "这一段在别处重写过了。"],
	},
	en: {
		shorter: [
			["feel free to ", ""],
			["in order to ", "to "],
			["at any time", "anytime"],
			["every ", "each "],
			["convert automatically", "convert by themselves"],
			["pictures", "images"],
			["the way", "how"],
		],
		smoother: "Reads better",
		checked: [", and this was checked.", "I checked it and say so"],
		more: [
			"Remember to send this to everybody.",
			"- [ ] Confirm once more before Friday",
			"> Ask me first, no need to wait for the meeting.",
		],
		missing: "Something was missing here",
		again: [
			" (look again on Thursday).",
			"These say the same, and change together",
		],
		steps: [
			"- [ ] Ask whether anybody objects\n- [ ] Write it up on one page\n- [ ] Send it, and wait two days",
			"Easier in three steps",
		],
		twice: "Said already above",
		done: "The chat says it is done",
		easier: "Easier to find here",
		cell: ["To be confirmed", "This cell is still open"],
		kinds: {
			say: "reword",
			add: "add a paragraph",
			several: "change a few places together",
			steps: "add three in a row",
			remove: "remove",
			tick: "tick a to-do",
			move: "move",
			table: "change a table",
		},
		between: ": ",
		elsewhere: [
			", and this was added elsewhere.",
			"This paragraph was written anew elsewhere.",
		],
	},
};
type Words = (typeof WORDS)["zh"];
type Kind = keyof Words["kinds"];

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

const ACTS: Record<Kind, Act> = {
	say(_, free, { shorter, smoother, checked: [words, why] }) {
		const block = pick(free.filter((each) => wordsOf(each).length > 5));
		if (!block) return null;
		for (const [from, to] of shorter) {
			const run = runsOf(block).find(({ text }) => text?.includes(from));
			if (!run?.text) continue;
			run.text = run.text.replace(from, to);
			return smoother;
		}
		return extend(block, words) ? why : null;
	},
	add(blocks, free, { more, missing }) {
		blocks.splice(placeIn(blocks, free), 0, ...parseMarkdown(pick(more) ?? ""));
		return missing;
	},
	several(_, free, { again: [words, why] }) {
		const some = free.filter((block) => wordsOf(block).length > 5);
		if (some.length < 3) return null;
		const three = [
			some[0],
			some[Math.floor(some.length / 2)],
			some[some.length - 1],
		];
		for (const block of three) extend(block, words);
		return { why, together: true };
	},
	steps(blocks, free, { steps: [three, why] }) {
		blocks.splice(placeIn(blocks, free), 0, ...parseMarkdown(three));
		return why;
	},
	remove(blocks, free, { twice }) {
		const block = pick(free.filter(wordsOf));
		if (!block) return null;
		blocks.splice(blocks.indexOf(block), 1);
		return twice;
	},
	tick(_, free, { done }) {
		const block = pick(
			free.filter(({ props }) => typeof props.checked === "boolean"),
		);
		if (!block) return null;
		block.props.checked = !block.props.checked;
		return done;
	},
	move(blocks, free, { easier }) {
		const block = pick(free.filter(wordsOf));
		if (!block) return null;
		const at = blocks.indexOf(block);
		const to = at > 2 ? at - 2 : at + 2;
		if (to >= blocks.length) return null;
		blocks.splice(at, 1);
		blocks.splice(to, 0, block);
		return easier;
	},
	table(_, free, { cell: [words, why] }) {
		const table = pick(
			free.filter(
				({ props }) => Array.isArray(props.rows) && props.rows.length > 1,
			),
		);
		const cells = (table?.props.rows as { text: string }[][][] | undefined)?.at(
			-1,
		);
		if (!cells?.at(-1)?.[0]) return null;
		cells[cells.length - 1] = [{ text: words }];
		return why;
	},
};
const KINDS = Object.keys(ACTS) as Kind[];

/**
 * What somebody else does meanwhile: the first two paragraphs change, one a
 * little and one altogether. For a document of which nothing is known.
 */
export function changeElsewhere(blocks: Block[], locale: Locale) {
	const [more, anew] = WORDS[locale].elsewhere;
	const [first, second] = blocks
		.slice(1)
		.filter((each) => each.type === "paragraph" && wordsOf(each));
	if (first) extend(first, more);
	if (second) second.content = parseMarkdown(anew)[0].content;
	return first?.id;
}

/** How often one that goes on does something, from the beginning to the end. */
export const OFTEN = 7;

/**
 * Blocks with the fewest changes that are still to be decided on: of those on
 * the screen, or with `step` of that part of the document.
 */
function freeOf(
	blocks: Block[],
	due: ReviewChange[],
	page: Element,
	step?: number,
) {
	const asked = new Map<string, number>();
	for (const { before, after } of due) {
		const id = before?.id ?? after?.id ?? "";
		asked.set(id, (asked.get(id) ?? 0) + 1);
	}
	const some = blocks.slice(1);
	const part = some.length / OFTEN;
	const shown = some.filter(({ id }, i) => {
		if (step !== undefined) return Math.floor(i / part) === step;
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
	{ locale = "zh", step }: { locale?: Locale; step?: number } = {},
): { changes: ReviewChange[]; said: string } | null {
	const words = WORDS[locale];
	for (let tries = 0; tries < KINDS.length; tries++) {
		const kind = KINDS[turn++ % KINDS.length];
		const blocks = structuredClone(before);
		const did = ACTS[kind](blocks, freeOf(blocks, due, page, step), words);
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
		const said = first ? wordsOf(first) : "";
		const most = locale === "zh" ? 7 : 24;
		const short =
			said.length > most ? `${said.slice(0, most - 1).trim()}…` : said;
		const name = words.kinds[kind];
		return { changes, said: said ? `${name}${words.between}${short}` : name };
	}
	return null;
}
