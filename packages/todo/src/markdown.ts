/**
 * A to-do keeps its date and star at the end of its line, written as the
 * Tasks plugin of Obsidian does, so that the file means the same there:
 * `- [ ] Water the plants 📅 2026-12-30 ⏫`. A time is written as its Reminder
 * plugin does, in front: Tasks reads from the end, and stops at what it does
 * not know.
 * `- [ ] Water the plants ⏰ 2026-12-30 09:30 📅 2026-12-30`
 */
import {
	dueOf,
	isDay,
	isImportant,
	isTime,
	type TodoBlock,
	timeOf,
} from "./tasks";

const DUE = /\s*📅\uFE0F?\s*(\d{4}-\d{2}-\d{2})\s*$/u;
const CLOCK = /\s*⏰\uFE0F?\s*(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})\s*$/u;
/** High and highest: this app knows one kind of important. */
const IMPORTANT = /\s*[⏫🔺]\uFE0F?\s*$/u;

type Run = { text: string; marks?: Record<string, unknown> };

export function writeMarks(markdown: string, block: TodoBlock): string {
	const due = dueOf(block);
	const time = timeOf(block);
	const marks = [
		time && `⏰ ${due} ${time}`,
		due && `📅 ${due}`,
		isImportant(block) && "⏫",
	].filter(Boolean);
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
	/** The day was only known from the time so far. */
	let clocked = false;
	for (;;) {
		const due = text.match(DUE);
		const clock = props.time === undefined && text.match(CLOCK);
		const star = props.important === undefined && text.match(IMPORTANT);
		let found: RegExpMatchArray;
		if (
			due &&
			(clocked
				? due[1] === props.due
				: props.due === undefined && isDay(due[1]))
		) {
			props.due = due[1];
			clocked = false;
			found = due;
		} else if (
			clock &&
			isTime(clock[2]) &&
			// On another day than it is due: this one is reminded on the day itself.
			(props.due === undefined ? isDay(clock[1]) : clock[1] === props.due)
		) {
			clocked = props.due === undefined;
			props.due = clock[1];
			props.time = clock[2];
			found = clock;
		} else if (star) {
			props.important = true;
			found = star;
		} else break;
		text = text.slice(0, found.index);
	}
	if (text === last.text) return block;
	const rest = content.slice(0, -1);
	return {
		...block,
		props,
		content: text ? [...rest, { ...last, text }] : rest,
	};
}
