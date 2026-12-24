/**
 * A to-do keeps its date and star at the end of its line, written as the
 * Tasks plugin of Obsidian does, so that the file means the same there:
 * `- [ ] Water the plants 📅 2026-12-30 ⏫`
 */
import { dueOf, isDay, isImportant, type TodoBlock } from "./tasks";

const DUE = /\s*📅\uFE0F?\s*(\d{4}-\d{2}-\d{2})\s*$/u;
/** High and highest: this app knows one kind of important. */
const IMPORTANT = /\s*[⏫🔺]\uFE0F?\s*$/u;

type Run = { text: string; marks?: Record<string, unknown> };

export function writeMarks(markdown: string, block: TodoBlock): string {
	const due = dueOf(block);
	const marks = [due && `📅 ${due}`, isImportant(block) && "⏫"].filter(
		Boolean,
	);
	return marks.length ? [markdown.trimEnd(), ...marks].join(" ") : markdown;
}

/** Take them out of the text again. What is in the props already stays. */
export function readMarks<B extends TodoBlock>(block: B): B {
	const content = block.content as Run[] | undefined;
	if (block.type !== "todo" || !content?.length) return block;
	const last = content[content.length - 1];
	if (last.marks?.code || last.marks?.link) return block;
	let { text } = last;
	const props: Record<string, unknown> = { ...block.props };
	for (;;) {
		const due = props.due === undefined && text.match(DUE);
		const star = props.important === undefined && text.match(IMPORTANT);
		if (due && isDay(due[1])) props.due = due[1];
		else if (star) props.important = true;
		else break;
		text = text.slice(0, (due || star || undefined)?.index);
	}
	if (text === last.text) return block;
	const rest = content.slice(0, -1);
	return {
		...block,
		props,
		content: text ? [...rest, { ...last, text }] : rest,
	};
}
