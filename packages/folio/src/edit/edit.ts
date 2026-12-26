/**
 * What an agent wants to be different in a document, done to its blocks. A
 * block nothing happens to stays the same object, and one that is changed
 * keeps its id: people see what is different, and nothing else.
 */
import { type Block, EditorStore, getSchema, parseMarkdown } from "../core";
import { asPicture, FILE, FILES, forgiving, partsOf } from "./blocks";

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
	| { do: "write"; markdown: string };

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

/** Something the agent can put right: it reads the words. */
class Wrong extends Error {}
const wrong = (text: string): never => {
	throw new Wrong(text);
};

const isList = (block: Block) => Boolean(getSchema(block.type)?.list);
const levelOf = (block: Block) => Number(block.props.indent) || 0;
const same = (a: unknown, b: unknown) => canonical(a) === canonical(b);
function canonical(value: unknown): string {
	return JSON.stringify(value, (_, each) =>
		each && typeof each === "object" && !Array.isArray(each)
			? Object.fromEntries(
					Object.keys(each)
						.sort()
						.map((key) => [key, each[key]]),
				)
			: each,
	);
}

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

	constructor(blocks: Block[]) {
		this.blocks = blocks;
		this.known = new Map(blocks.map((block) => [block.id, block]));
	}

	at(id: string): number {
		const at = this.blocks.findIndex((block) => block.id === id);
		return at < 0 ? wrong(`There is no block ${id} in this document.`) : at;
	}

	parse(markdown: string): Block[] {
		return parseMarkdown(dedent(markdown)).map((block) => this.file(block));
	}

	/** A file that was shown as a picture is what it was before. */
	file(block: Block): Block {
		const { src, alt, caption } = block.props;
		if (block.type !== "image" || typeof src !== "string") return block;
		if (!src.startsWith(FILE)) return block;
		const from = this.known.get(decodeURIComponent(src.slice(FILE.length)));
		if (!from || !FILES.has(from.type) || from.props.src !== src) return block;
		const was = asPicture(from).props;
		const props = { ...from.props };
		if (alt !== was.alt)
			props[from.type === "attachment" ? "name" : "alt"] = alt;
		if (caption !== was.caption) props.caption = caption;
		if (props.caption === undefined) delete props.caption;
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
		const next = this.keep(old, partsOf(this.blocks)[at], { ...placed[0], id });
		if (same(old, next) && !more.length) return;
		this.splice(at, 1, [same(old, next) ? old : next, ...placed.slice(1)]);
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
		const parts = partsOf(this.blocks);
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
				`This is not in the document as it is now: ${quoted(old)}. It has to be the Markdown that reading it gives, character by character.`,
			);
		if (found.length > 1 && !all)
			wrong(
				`This is there ${found.length} times: ${quoted(old)}. Give more of the text around it, or the block with \`update_blocks\`.`,
			);
		// From the end: what is before stays where it was.
		for (const at of found.reverse()) this.replaceAt(at, old, next);
	}

	replaceAt(at: number, old: string, next: string) {
		const parts = partsOf(this.blocks);
		let from = 0;
		let index = 0;
		while (at >= from + parts[index].length) from += parts[index++].length;
		const part = parts[index];
		const text = part.trimEnd();
		if (at + old.length <= from + text.length) {
			const changed =
				text.slice(0, at - from) + next + text.slice(at - from + old.length);
			const [back, ...more] = this.parse(text);
			// Only where the block can be read by itself.
			if (
				back?.type === this.blocks[index].type &&
				!more.length &&
				changed.trim()
			)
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
		const next = forgiving(this.blocks.map(asPicture), (pictures) => {
			old = new Map(pictures.map((block, i) => [block, this.blocks[i]]));
			const store = new EditorStore(pictures);
			store.setFromSource(markdown.replace(/\r\n?/g, "\n"));
			return store.getState().blocks;
		});
		const parts = new Map(
			partsOf(this.blocks).map((part, i): [string, [Block, string]] => [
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
		const before = new Map(this.blocks.map((block) => [block.id, block]));
		(this[edit.do] as (edit: Edit) => void).call(this, edit);
		for (const block of this.blocks) {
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

/** Does the edits, one after the other: all of them, or none. */
export function edit(blocks: Block[], edits: Edit[]): Edited {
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
	return {
		blocks: editing.blocks.map((block) => places.get(block) ?? block),
		touched: editing.touched,
		moved: [...editing.moved],
	};
}
