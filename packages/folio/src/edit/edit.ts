/**
 * What an agent wants to be different in a document, done to its blocks. A
 * block nothing happens to stays the same object, and one that is changed
 * keeps its id: people see what is different, and nothing else.
 */
import {
	type Block,
	createBlock,
	EditorStore,
	getSchema,
	parseMarkdown,
} from "../core";
import { changedSpan } from "../markdown";
import { stickerProps } from "../model/sticker";
import { blockTool, meantBy } from "./block-tools";
import {
	asPicture,
	asRead,
	FILE,
	FILES,
	forgiving,
	Parts,
	standsFor,
} from "./blocks";
import { wrongWith } from "./check";
import { type Look, looking, same, Wrong, wrong } from "./look";

import { Replacing, type WordRule } from "./words";

type Props = Block["props"];

export type Edit =
	| { do: "set"; block: string; markdown: string }
	/** `after`: null is the beginning. `blocks` in place of Markdown, as they are. */
	| {
			do: "insert";
			after: string | null;
			markdown: string;
			blocks?: Block[];
	  }
	| { do: "append"; section?: string | null; markdown: string }
	| { do: "move"; move: string[]; after: string | null }
	| { do: "delete"; delete: string[] }
	| { do: "todo"; todo: string; text?: string; props?: Props }
	| { do: "todos"; todos: { text: string; props?: Props }[] }
	| { do: "deleteTodos"; todos: string[] }
	/** Markdown that is there once, unless `all`. */
	| { do: "replace"; old: string; new: string; all?: boolean }
	/** Words as one sees them, wherever they are. */
	| { do: "words"; rule: WordRule }
	| { do: "write"; markdown: string }
	/** How these blocks look, or words in them. */
	| { do: "look"; look: string[]; as: Look }
	/**
	 * What a tool of a plugin (`BlockSchema.tools`) makes of one of its blocks.
	 * `block`: without it the only one there, or else a new one; null: a new one,
	 * `after` a block or at the end.
	 */
	| {
			do: "tool";
			tool: string;
			block?: string | null;
			after?: string | null;
			args: Props;
	  }
	/** All props of a block that lies over the text, from one of its `pageTools`. */
	| { do: "props"; block: string; props: Props }
	/** Another picture in the same place, with what is said about it. */
	| { do: "picture"; picture: string; src: string };

type Of<Do extends Edit["do"]> = Omit<Extract<Edit, { do: Do }>, "do">;

export type Edited =
	| {
			/** One that is as it was is its place among those that came in. */
			blocks: (Block | number)[];
			/** By the id of a block: which edit it was. */
			touched: Record<string, number>;
			moved: string[];
			wrong?: undefined;
	  }
	/** What has to be put right; none of them is done. */
	| { wrong: string };

const isList = (block: Block) => Boolean(getSchema(block.type)?.list);
const levelOf = (block: Block) => Number(block.props.indent) || 0;
/** Without the indentation that all of it has, of a nested item. */
function dedent(markdown: string): string {
	const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
	while (lines.length && !lines[0].trim()) lines.shift();
	const margin = (/^ */.exec(lines[0] ?? "") as RegExpExecArray)[0];
	return lines
		.map((line) => (line.startsWith(margin) ? line.slice(margin.length) : line))
		.join("\n")
		.trimEnd();
}

class Editing {
	/** Which edit had to do with a block, by its id. */
	touched: Record<string, number> = {};
	/** By their ids, the last one last. */
	moved = new Set<string>();
	blocks: Block[];
	/** Where pictures and files come from. */
	private readonly known: Map<string, Block>;
	private readonly written = new Parts();

	constructor(blocks: Block[]) {
		this.blocks = blocks;
		this.known = new Map(blocks.map((block) => [block.id, block]));
	}

	/** The Markdown of each block, as it stands now. */
	private parts(): string[] {
		return this.written.of(this.blocks);
	}

	at(id: string): number {
		const at = this.blocks.findIndex((block) => block.id === id);
		return at < 0 ? wrong(`There is no block ${id} here.`) : at;
	}

	parse(markdown: string): Block[] {
		return parseMarkdown(dedent(markdown)).map((block) => this.file(block));
	}

	/**
	 * A file that was shown as a picture is what it was before. A tag says all
	 * about its size and place; Markdown says nothing about them.
	 */
	file(block: Block): Block {
		const stands = standsFor(block, (id) => this.known.get(id));
		if (stands) {
			const { block: from, changed } = stands;
			if (!from)
				return wrong(
					"This stands for a block that is not here. Only one that reading gave can be put somewhere.",
				);
			if (changed)
				wrong(
					`What is said of ${from.id} only tells what is in it. It cannot be written: the tools for a ${from.type} change it, where there are some.`,
				);
			return { ...from, id: block.id };
		}
		const { src } = block.props;
		if (block.type !== "image" && block.type !== "sticker") return block;
		if (typeof src !== "string" || !src.startsWith(FILE)) return block;
		const from = this.known.get(decodeURIComponent(src.slice(FILE.length)));
		if (!from || !FILES.has(from.type) || from.props.src !== src) return block;
		const props = { ...from.props };
		const say = (name: string, value: unknown, was: unknown) => {
			if (same(value, was)) return;
			if (value === undefined) delete props[name];
			else props[name] = value;
		};
		if (from.type === "sticker" && block.type === "sticker") {
			const was: Props = stickerProps(from.props);
			for (const name of new Set([
				...Object.keys(was),
				...Object.keys(block.props),
			]))
				say(name, block.props[name], was[name]);
			return { ...block, props };
		}
		const was = asPicture(from).props;
		const text = block.type === "sticker" ? block.props.name : block.props.alt;
		say(from.type === "image" ? "alt" : "name", text, was.alt ?? was.name);
		if (block.type === "image" && from.type !== "sticker") {
			say("caption", block.props.caption, was.caption);
			const { width, align } = block.props;
			if (from.type === "image" && (width !== undefined || align)) {
				say("width", width, was.width);
				say("align", align, was.align);
			}
		}
		return { ...block, type: from.type, props };
	}

	/**
	 * What Markdown cannot say about a block is not what the agent took away:
	 * a property that got lost on the way there and back is kept.
	 */
	keep(old: Block, part: string, next: Block): Block {
		if (old.type !== next.type) return next;
		const [back] = this.parse(part);
		if (back?.type !== old.type) return next;
		const props = { ...next.props };
		for (const [name, value] of Object.entries(old.props))
			if (!same(back.props[name], value) && same(back.props[name], props[name]))
				props[name] = value;
		const lost = same(back.content, next.content) && old.content;
		return { ...next, props, ...(lost && { content: old.content }) };
	}

	/** New blocks for a place: in a list they go on with it. */
	fitted(markdown: string, near?: Block): Block[] {
		const blocks = this.parse(markdown);
		if (!blocks.length) wrong("There is nothing in this Markdown.");
		const level = near && isList(near) ? levelOf(near) : 0;
		return blocks.map((block, i) => {
			if (!isList(block)) return block;
			const { start, ...rest } = block.props;
			const props: Props = rest;
			props.indent = levelOf(block) + level;
			const goesOn =
				i === 0 && near?.type === block.type && levelOf(near) === props.indent;
			if (start !== undefined && !goesOn) props.start = start;
			return { ...block, props };
		});
	}

	set({ block: id, markdown }: Of<"set">) {
		const at = this.at(id);
		const next = this.instead(at, markdown);
		if (next) this.splice(at, 1, next);
	}

	/** What a block becomes; null: it stays as it is. */
	private instead(at: number, markdown: string): Block[] | null {
		const old = this.blocks[at];
		const [first, ...more] = this.parse(markdown);
		if (!first)
			return wrong(
				"There is nothing in this Markdown. To take a block away, delete it.",
			);
		const level = isList(old) ? levelOf(old) : 0;
		const placed = [first, ...more].map((block) =>
			isList(block)
				? {
						...block,
						props: { ...block.props, indent: levelOf(block) + level },
					}
				: block,
		);
		if (first.type === "numbered" && old.type === "numbered") {
			delete placed[0].props.start;
			if (old.props.start !== undefined)
				placed[0].props.start = old.props.start;
		}
		const next = this.keep(old, this.parts()[at], {
			...placed[0],
			id: old.id,
		});
		if (same(old, next) && !more.length) return null;
		return [same(old, next) ? old : next, ...placed.slice(1)];
	}

	props({ block: id, props }: Of<"props">) {
		const at = this.at(id);
		const old = this.blocks[at];
		if (!same(old.props, props)) this.splice(at, 1, [{ ...old, props }]);
	}

	insert({ after, blocks, markdown }: Of<"insert">) {
		const at = after === null ? 0 : this.at(after) + 1;
		const near = after === null ? undefined : this.blocks[at - 1];
		this.splice(at, 0, blocks ?? this.fitted(markdown, near));
	}

	/** An empty line that a person left at the end stays the end. */
	end(at = this.blocks.length) {
		const isEmpty = (block?: Block) =>
			block?.type === "paragraph" && !block.content?.some((run) => run.text);
		let end = at;
		while (end > 0 && isEmpty(this.blocks[end - 1])) end--;
		return end;
	}

	append({ section, markdown }: Of<"append">) {
		let at = this.blocks.length;
		if (section) {
			const from = this.at(section);
			const level = Number(this.blocks[from].props.level);
			if (this.blocks[from].type !== "heading")
				wrong(`${section} is not a heading.`);
			const next = this.blocks.findIndex(
				(block, i) =>
					i > from &&
					block.type === "heading" &&
					Number(block.props.level) <= level,
			);
			if (next >= 0) at = next;
		}
		at = this.end(at);
		this.splice(at, 0, this.fitted(markdown, this.blocks[at - 1]));
	}

	move({ move: ids, after }: Of<"move">) {
		if (after !== null && ids.includes(after))
			wrong("A block cannot be moved to after itself.");
		const moving = ids.map((id) => this.blocks[this.at(id)]);
		const rest = this.blocks.filter((block) => !ids.includes(block.id));
		const at =
			after === null
				? 0
				: rest.findIndex((block) => block.id === after) + 1 || this.at(after);
		const next = [...rest.slice(0, at), ...moving, ...rest.slice(at)];
		if (next.every((block, i) => block === this.blocks[i])) return;
		for (const id of ids) {
			this.moved.delete(id);
			this.moved.add(id);
		}
		this.blocks = next;
	}

	look({ look: ids, as }: Of<"look">) {
		const blocks = looking(
			ids.map((id) => this.blocks[this.at(id)]),
			as,
		);
		for (const next of blocks) {
			const at = this.at(next.id);
			if (!same(this.blocks[at], next)) this.splice(at, 1, [next]);
		}
		if (as.indent === undefined) return;
		// Items of a list go with what is beneath them, one level at most.
		for (const id of ids) {
			const at = this.at(id);
			if (!isList(this.blocks[at])) continue;
			const above = this.blocks[at - 1];
			const most = above && isList(above) ? levelOf(above) + 1 : 0;
			if (as.indent > most)
				wrong(`${id} is in a list: its \`indent\` can be ${most} at most.`);
			const by = as.indent - levelOf(this.blocks[at]);
			if (!by) continue;
			const group = this.blocks.slice(at, this.endOf(at));
			this.splice(
				at,
				group.length,
				group.map((block) =>
					isList(block)
						? {
								...block,
								props: { ...block.props, indent: levelOf(block) + by },
							}
						: block,
				),
			);
		}
	}

	picture({ picture: id, src }: Of<"picture">) {
		const at = this.at(id);
		const old = this.blocks[at];
		if (old.type !== "image") wrong(`${id} is not a picture.`);
		this.splice(at, 1, [{ ...old, props: { ...old.props, src } }]);
	}

	tool({ tool: name, block: id, after, args }: Of<"tool">) {
		const { type, tool } = blockTool(name);
		if (!tool.change) return wrong(`\`${name}\` changes nothing.`);
		const old = id === null ? null : meantBy(this.blocks, type, id);
		const props = tool.change(old?.props ?? null, args);
		if (typeof props === "string") return wrong(props);
		if (old) {
			const next = { ...old, props };
			if (!same(old, next)) this.splice(this.at(old.id), 1, [next]);
			return;
		}
		const at =
			after === undefined
				? this.end()
				: after === null
					? 0
					: this.at(after) + 1;
		this.splice(at, 0, [createBlock(type, props)]);
	}

	delete({ delete: ids }: Of<"delete">) {
		for (const id of ids) this.splice(this.at(id), 1, []);
	}

	/** The words and what stands after them, such as a date. */
	line(markdown: string): Block {
		const [todo, ...more] = this.parse(`- [ ] ${markdown.trim()}`);
		if (
			todo?.type !== "todo" ||
			more.length ||
			!todo.content?.some((run) => run.text.trim())
		)
			return wrong(
				"The text of a to-do is one line, without the box in front of it.",
			);
		const { checked: _, indent: __, ...props } = todo.props;
		return { ...todo, props };
	}

	todoAt(id: string): number {
		const at = this.at(id);
		return this.blocks[at].type === "todo"
			? at
			: wrong(`${id} is not a to-do.`);
	}

	/** The index after it and what is beneath it. */
	endOf(at: number): number {
		let end = at + 1;
		while (
			end < this.blocks.length &&
			levelOf(this.blocks[end]) > levelOf(this.blocks[at])
		)
			end++;
		return end;
	}

	/** `null` takes a property away. */
	withProps(old: Props, more: Props): Props {
		const props = { ...old };
		for (const [name, value] of Object.entries(more))
			if (value === null) delete props[name];
			else props[name] = value;
		if (props.due === undefined) {
			if (more.time) wrong("A time needs a day: say `due` as well.");
			delete props.time;
		}
		return props;
	}

	todo({ todo: id, text, props }: Of<"todo">) {
		const at = this.todoAt(id);
		const old = this.blocks[at];
		const line = text === undefined ? undefined : this.line(text);
		const next = {
			...old,
			props: this.withProps(old.props, { ...line?.props, ...props }),
			...(line && { content: line.content }),
		};
		if (!same(old, next)) this.splice(at, 1, [next]);
	}

	/** New ones after the last there, as large as that one, or at the end. */
	todos({ todos }: Of<"todos">) {
		let last = this.blocks.length - 1;
		while (last >= 0 && this.blocks[last].type !== "todo") last--;
		let at = last < 0 ? this.end() : this.endOf(last);
		const runs = last < 0 ? [] : (this.blocks[last].content ?? []);
		const size = runs[runs.length - 1]?.marks?.size;
		for (const { text, props } of todos) {
			const line = this.line(text);
			const content = size
				? line.content?.map((run) => ({
						...run,
						marks: { ...run.marks, size },
					}))
				: line.content;
			const all = this.withProps(
				{ checked: false, indent: 0 },
				{ ...line.props, ...props },
			);
			this.splice(at++, 0, [{ ...line, props: all, content }]);
		}
	}

	/** With the steps beneath them. */
	deleteTodos({ todos }: Of<"deleteTodos">) {
		for (const id of todos) {
			// It went with the one that it was a step of.
			if (this.known.has(id) && !this.blocks.some((block) => block.id === id))
				continue;
			const at = this.todoAt(id);
			this.splice(at, this.endOf(at) - at, []);
		}
	}

	/** Words that are there once, for others; all in one block, or across some. */
	replace({ old, new: next, all }: Of<"replace">) {
		if (old === next) wrong("`old` and `new` are the same.");
		const parts = this.parts();
		const whole = parts.join("");
		const found: number[] = [];
		for (
			let at = whole.indexOf(old);
			at >= 0;
			at = whole.indexOf(old, at + old.length)
		)
			found.push(at);
		if (!found.length)
			wrong(
				`This is not there as it is now: ${quoted(old)}. It has to be the Markdown that reading it gives, character by character.`,
			);
		if (found.length > 1 && !all)
			wrong(
				`This is there ${found.length} times: ${quoted(old)}. Give more of the text around it, or the block with \`update_blocks\`.`,
			);
		if (this.replaceWithin(found, old, next)) return;
		// From the end: what is before stays where it was.
		for (const at of found.reverse()) this.replaceAt(at, old, next);
	}

	/** Whether a block can be read by itself, and what it says stays in it. */
	private readable(index: number, text: string, changed: string) {
		const [back, ...more] = this.parse(text);
		return (
			back?.type === this.blocks[index].type &&
			!more.length &&
			Boolean(changed.trim())
		);
	}

	/** All of them in one go, unless one is not within a block; tells whether it did. */
	private replaceWithin(found: number[], old: string, next: string) {
		const parts = this.parts();
		const texts = new Map<number, string>();
		let index = 0;
		let from = 0;
		for (let i = 0; i < found.length; ) {
			while (found[i] >= from + parts[index].length)
				from += parts[index++].length;
			const text = parts[index].trimEnd();
			let changed = "";
			let done = 0;
			for (; i < found.length && found[i] < from + parts[index].length; i++) {
				const at = found[i] - from;
				if (at + old.length > text.length) return false;
				changed += text.slice(done, at) + next;
				done = at + old.length;
			}
			changed += text.slice(done);
			if (!this.readable(index, text, changed)) return false;
			texts.set(index, changed);
		}
		this.exchange(
			new Map(
				[...texts].map(([at, text]) => [
					at,
					this.instead(at, text) ?? [this.blocks[at]],
				]),
			),
		);
		return true;
	}

	/** Others in the place of these, by where they are. */
	private exchange(made: ReadonlyMap<number, Block[]>) {
		for (const blocks of made.values())
			for (const block of blocks) this.known.set(block.id, block);
		this.blocks = this.blocks.flatMap((block, at) => made.get(at) ?? block);
	}

	words({ rule }: Of<"words">) {
		const replacing = new Replacing(this.blocks, rule);
		if (!replacing.places.length)
			wrong(
				"None of these words are there. They are words as one sees them, without Markdown, and within one block.",
			);
		this.exchange(
			new Map([...replacing.blocks()].map(([at, block]) => [at, [block]])),
		);
	}

	replaceAt(at: number, old: string, next: string) {
		const parts = this.parts();
		let from = 0;
		let index = 0;
		while (at >= from + parts[index].length) from += parts[index++].length;
		const part = parts[index];
		const text = part.trimEnd();
		if (at + old.length <= from + text.length) {
			const changed =
				text.slice(0, at - from) + next + text.slice(at - from + old.length);
			if (this.readable(index, text, changed))
				return this.set({ block: this.blocks[index].id, markdown: changed });
		}
		const whole = parts.join("");
		this.write({
			markdown: whole.slice(0, at) + next + whole.slice(at + old.length),
		});
	}

	/** All of it anew. Blocks that say the same are the same. */
	write({ markdown }: Of<"write">) {
		let old = new Map<Block, Block>();
		const next = forgiving(this.blocks.map(asRead), (pictures) => {
			old = new Map(pictures.map((block, i) => [block, this.blocks[i]]));
			const store = new EditorStore(pictures);
			store.setFromSource(markdown.replace(/\r\n?/g, "\n"));
			return store.getState().blocks;
		});
		const parts = new Map(
			this.parts().map((part, i): [string, [Block, string]] => [
				this.blocks[i].id,
				[this.blocks[i], part],
			]),
		);
		this.blocks = !markdown.trim()
			? []
			: next.map((block) => {
					const there = old.get(block);
					if (there) return there;
					const made = this.file(block);
					const found = parts.get(block.id);
					if (!found) return made;
					const [was, part] = found;
					const kept = this.keep(was, part, { ...made, id: was.id });
					return same(was, kept) ? was : kept;
				});
	}

	splice(at: number, count: number, blocks: Block[]) {
		for (const block of blocks) this.known.set(block.id, block);
		this.blocks = [
			...this.blocks.slice(0, at),
			...blocks,
			...this.blocks.slice(at + count),
		];
	}

	/** Runs one edit, and remembers which blocks are different after it. */
	run(edit: Edit, index: number) {
		const was = this.blocks;
		(this[edit.do] as (edit: Edit) => void).call(this, edit);
		const { start, oldEnd, newEnd } = changedSpan(was, this.blocks);
		const before = new Map(
			was.slice(start, oldEnd).map((block) => [block.id, block]),
		);
		for (const block of this.blocks.slice(start, newEnd)) {
			if (before.get(block.id) !== block) this.touched[block.id] = index;
			before.delete(block.id);
		}
		for (const id of before.keys()) this.touched[id] = index;
		if (edit.do === "move")
			for (const id of edit.move) this.touched[id] = index;
	}
}

const quoted = (text: string) =>
	JSON.stringify(text.length > 80 ? `${text.slice(0, 80)}…` : text);

export interface EditOptions {
	/**
	 * Also what cannot be shown as it is meant (`BlockSchema.wrong`): when a
	 * person asks for just these words, and nobody would put them right.
	 */
	asIs?: boolean;
}

/** Does the edits, one after the other: all of them, or none. */
export function edit(
	blocks: Block[],
	edits: Edit[],
	{ asIs = false }: EditOptions = {},
): Edited {
	const editing = new Editing(blocks);
	try {
		edits.forEach((each, index) => {
			try {
				editing.run(each, index);
			} catch (error) {
				if (error instanceof Wrong && edits.length > 1)
					error.message = `Edit ${index + 1}: ${error.message}`;
				throw error;
			}
		});
	} catch (error) {
		if (error instanceof Wrong) return { wrong: error.message };
		throw error;
	}
	const places = new Map(blocks.map((block, i) => [block, i]));
	const made = () => editing.blocks.filter((block) => !places.has(block));
	const mistake = asIs ? undefined : wrongWith(made(), blocks);
	if (mistake) return { wrong: mistake };
	return {
		blocks: editing.blocks.map((block) => places.get(block) ?? block),
		touched: editing.touched,
		moved: [...editing.moved],
	};
}
