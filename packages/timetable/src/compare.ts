/** What is different between a table as it was and as it is to become. */
import {
	type Course,
	keyOf,
	type Lesson,
	lessonsOf,
	type Slot,
	type Timetable,
	weeklyOf,
	weeksOf,
} from "./model";

export type Change = "new" | "changed";
export interface Compared {
	/** Of what is there now, by the key of a lesson; `c1/0` for a course without a time. */
	states: ReadonlyMap<string, Change>;
	/** Lessons as they were: gone, or at another time now. */
	gone: Lesson[];
	/** The courses without a time that are gone. */
	loose: Course[];
	count: { new: number; changed: number; gone: number };
}

/** The same course: by all of it, by its name, or by its id where it has another. */
function pairs(was: Timetable, now: Timetable): Map<Course, Course> {
	const found = new Map<Course, Course>();
	const left = new Set(was.courses);
	const ways: ((a: Course, b: Course) => boolean)[] = [
		(a, b) => a.name === b.name && (a.teacher ?? "") === (b.teacher ?? ""),
		(a, b) => a.name === b.name,
		(a, b) => a.id === b.id,
	];
	for (const isSame of ways)
		for (const course of now.courses) {
			if (found.has(course)) continue;
			const old = [...left].find((each) => isSame(each, course));
			if (!old) continue;
			found.set(course, old);
			left.delete(old);
		}
	return found;
}

const overlaps = (a: Slot, b: Slot) =>
	a.day === b.day && a.from <= b.to && b.from <= a.to;

export function compareTimetables(was: Timetable, now: Timetable): Compared {
	const states = new Map<string, Change>();
	const gone: Lesson[] = [];
	const loose: Course[] = [];
	const count = { new: 0, changed: 0, gone: 0 };
	const sayOf = (
		table: Timetable,
		{ name, teacher, note }: Course,
		slot?: Slot,
	) =>
		JSON.stringify([
			name,
			teacher ?? "",
			note ?? "",
			slot && [slot.day, slot.from, slot.to, slot.place ?? ""],
			// "Every week" stays that when there are more of them.
			slot && weeklyOf(table, weeksOf(table, slot)),
		]);
	const old = pairs(was, now);
	const lost = new Set(was.courses);
	for (const course of now.courses) {
		const before = old.get(course);
		if (before) lost.delete(before);
		const left = (before?.times ?? []).map((slot, index) => ({ slot, index }));
		const fresh: Lesson[] = [];
		course.times.forEach((slot, index) => {
			const say = sayOf(now, course, slot);
			const at = left.findIndex(
				(each) => before && sayOf(was, before, each.slot) === say,
			);
			if (at >= 0) left.splice(at, 1);
			else fresh.push({ course, slot, index });
		});
		for (const lesson of fresh) {
			// The one it was: at the same time, or else on the same day.
			const at = [
				left.findIndex(({ slot }) => overlaps(slot, lesson.slot)),
				left.findIndex(({ slot }) => slot.day === lesson.slot.day),
				left.length - 1,
			].find((i) => i >= 0);
			const state = at === undefined ? "new" : "changed";
			states.set(keyOf(lesson), state);
			count[state]++;
			if (at === undefined || !before) continue;
			const [{ slot, index }] = left.splice(at, 1);
			// In the same place one sees only what it is now.
			if (!overlaps(slot, lesson.slot))
				gone.push({ course: before, slot, index });
		}
		for (const { slot, index } of left)
			if (before) {
				gone.push({ course: before, slot, index });
				count.gone++;
			}
		if (course.times.length) continue;
		const state = !before
			? "new"
			: sayOf(was, before) !== sayOf(now, course) ||
					(before.weeks ?? "") !== (course.weeks ?? "")
				? "changed"
				: null;
		if (!state) continue;
		states.set(`${course.id}/0`, state);
		count[state]++;
	}
	for (const course of lost) {
		gone.push(...lessonsOf({ ...was, courses: [course] }));
		count.gone += course.times.length || 1;
		if (!course.times.length) loose.push(course);
	}
	return { states, gone, loose, count };
}
