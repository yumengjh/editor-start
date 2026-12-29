/**
 * What lessons there are on a day, for whoever wants to know without an
 * editor: a home screen, a widget, a reminder.
 */
import {
	dayOf,
	isIn,
	type Lesson,
	lessonsOf,
	minutesOf,
	type Slot,
	type Timetable,
	toTimetable,
	weekdayOf,
	weekOf,
} from "./model";

export * from "./model";

/** A block of a document, as far as this package has to know it. */
export interface AnyBlock {
	id: string;
	type: string;
	props: Record<string, unknown>;
}

/** The timetables of a document, with the blocks they are in. */
export const collectTimetables = (
	blocks: readonly AnyBlock[],
	type = "timetable",
): { block: string; table: Timetable }[] =>
	blocks
		.filter((block) => block.type === type)
		.map((block) => ({ block: block.id, table: toTimetable(block.props) }));

export const startOf = (table: Timetable, slot: Slot) =>
	table.periods[slot.from - 1].from;
export const endOf = (table: Timetable, slot: Slot) =>
	table.periods[slot.to - 1].to;

/** What there is in a week, on a day of it. */
export const lessonsIn = (table: Timetable, week: number, day: number) =>
	lessonsOf(table).filter(
		({ slot }) => slot.day === day && isIn(table, slot, week),
	);

/**
 * What there really is on a day, "2027-03-01", in the order of the day. None
 * outside of the weeks of the table; without its first Monday, what there is
 * every week.
 */
export function lessonsOn(table: Timetable, day: string): Lesson[] {
	if (!table.start)
		return lessonsOf(table).filter(
			({ slot }) => slot.day === weekdayOf(day) && !slot.weeks && !slot.odd,
		);
	const week = weekOf(table, day);
	return week ? lessonsIn(table, week, weekdayOf(day)) : [];
}

export interface Current {
	/** What is on, and for how many minutes still. */
	on: { lesson: Lesson; minutes: number } | null;
	/** What comes next today, and in how many minutes. */
	next: { lesson: Lesson; minutes: number } | null;
}

/** Where to be now, and where to go after that. */
export function currentOf(table: Timetable, now: Date): Current {
	const time = now.getHours() * 60 + now.getMinutes();
	const found: Current = { on: null, next: null };
	for (const lesson of lessonsOn(table, dayOf(now))) {
		const from = minutesOf(startOf(table, lesson.slot));
		const to = minutesOf(endOf(table, lesson.slot));
		if (time >= from && time < to) found.on ??= { lesson, minutes: to - time };
		else if (time < from) found.next ??= { lesson, minutes: from - time };
	}
	return found;
}
