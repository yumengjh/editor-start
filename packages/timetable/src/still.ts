/**
 * A timetable that only stands there: HTML for a page without scripts, made
 * where there is no document. It knows nothing of today, and so shows every
 * lesson, with its weeks where it is not in all of them.
 */
import { colorsOf, drawGrid, lessonText, placed } from "./grid";
import { translator } from "./locale";
import { dayIn, lessonsOf, type Timetable, toTimetable } from "./model";
import { timetableSchema } from "./schema";
import { escapeHtml as esc, wordsOf } from "./words";

/** For `style.css`; its colors follow what is around, as those of the view do. */
export function timetableHtml(table: Timetable, locale: string): string {
	const words = wordsOf(translator(locale), locale);
	const { t } = words;
	const lessons = lessonsOf(table);
	const color = colorsOf(table.courses.map(({ name }) => name));
	const every = t("everyWeek");
	const weeksOf = (at: { weeks?: string }) => {
		const text = words.weeks(table, at);
		return text === every ? "" : text;
	};
	const count = lessons.some(({ slot }) => slot.day > 5) ? 7 : 5;
	const start = dayIn(table, 1, 1);
	const about = [
		start && t("startShort", { date: words.date(start) }),
		start && t("lengthShort", { weeks: table.weeks }),
	].filter(Boolean);
	const loose = table.courses.filter(({ times }) => !times.length);
	return `<section class="tt" data-still="" data-size="s"><header class="tt-header"><div class="tt-title"><b>${esc(table.name ?? t("name"))}</b>${about.length ? `<small>${about.join("，")}</small>` : ""}</div></header><div class="tt-sheet">${drawGrid(
		{
			at: table,
			words,
			count,
			head: (day, style) =>
				`<div class="tt-day" style="${style}"><span>${words.day(day)}</span></div>`,
			lessons: Array.from({ length: count }, (_, i) =>
				placed(
					lessons
						.filter(({ slot }) => slot.day === i + 1)
						.map((lesson) => ({ lesson })),
					Number.POSITIVE_INFINITY,
				),
			).flat(),
			lesson({ lesson, lanes }, style) {
				const weeks = weeksOf(lesson.slot);
				return `<div class="tt-course ${color(lesson.course.name)}" ${lanes > 1 ? 'data-beside=""' : ""} style="${style}">${lessonText(lesson, weeks ? `<span>${esc(weeks)}</span>` : "")}</div>`;
			},
			evening: false,
			cells: false,
			grows: true,
		},
	)}</div>${loose.length ? `<div class="tt-loose"><span>${t("loose")}</span>${loose.map((course) => `<span class="tt-chip">${esc(course.name)}<small>${esc(words.weeks(table, { weeks: course.weeks }))}</small></span>`).join("")}</div>` : ""}</section>`;
}

/** The block, shown on a page as this and not as rows. */
export const shownSchema = {
	...timetableSchema,
	toView: (
		{ props }: { props: Record<string, unknown> },
		{ locale }: { locale: string },
	) => timetableHtml(toTimetable(props), locale),
};
