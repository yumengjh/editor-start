/** How things are said and written in the table, in the language of the page. */
import type { Translate } from "./locale";
import {
	allWeeks,
	dateOf,
	type Slot,
	type Timetable,
	weeksOf,
	writeWeeks,
} from "./model";

export const escapeHtml = (text: string) =>
	text.replace(
		/[&<>"]/g,
		(c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c,
	);

export const spanOf = (table: Timetable, slot: Slot) =>
	`${table.periods[slot.from - 1].from}–${table.periods[slot.to - 1].to}`;

/**
 * A room as one looks for it: "图书馆图书馆206电子阅览室" is "图书馆206", and
 * "教学楼教205" is "教205". The whole of it is on the card.
 */
export function shortPlace(place = ""): string {
	const once = place.trim().replace(/^(.{2,8}?)\1/, "$1");
	const building = once.match(/^(.{1,7}楼)([^\d\s]).*\d/);
	const own =
		(building?.[1].includes(building[2]) ?? false)
			? once.slice(building?.[1].length)
			: once;
	const room = own.match(/^(.*?\d{3,}(?:-\d+)*(?:[A-Za-z](?![A-Za-z]))?)(.*)$/);
	return room && room[2].trim().length >= 3 ? room[1] : own;
}

export interface Words {
	t: Translate;
	/** "周一" */
	day(day: number): string;
	/** "一" */
	letter(day: number): string;
	/** "3月1日" */
	date(day: string): string;
	/** "1 小时 20 分钟" */
	long(minutes: number): string;
	/** "每周", "2–16 双周" */
	weeks(table: Timetable, slot: Pick<Slot, "weeks" | "odd">): string;
	periods(slot: Slot): string;
}

const NAMES = {
	days: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
	months: "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" "),
};
/** The same in the two languages there are. */
function bare(options: Intl.DateTimeFormatOptions, locale: string) {
	const zh = locale.startsWith("zh");
	return (date: Date) => {
		const day = (date.getDay() + 6) % 7;
		if (options.weekday)
			return zh
				? `${options.weekday === "narrow" ? "" : "周"}${"一二三四五六日"[day]}`
				: NAMES.days[day].slice(0, options.weekday === "narrow" ? 1 : 3);
		return zh
			? `${date.getMonth() + 1}月${date.getDate()}日`
			: `${NAMES.months[date.getMonth()]} ${date.getDate()}`;
	};
}

export function wordsOf(translate: Translate, locale: string): Words {
	const t: Translate = (key, vars) => translate(`timetable.${key}`, vars);
	const format = (options: Intl.DateTimeFormatOptions) => {
		// The small engine that draws pages on a server is without it.
		if (typeof Intl === "undefined") return bare(options, locale);
		const made = new Intl.DateTimeFormat(locale || undefined, options);
		return (date: Date) => made.format(date);
	};
	// The first of January 2024 was a Monday.
	const monday = (day: number) => new Date(2024, 0, day);
	const short = format({ weekday: "short" });
	const narrow = format({ weekday: "narrow" });
	const date = format({ month: "short", day: "numeric" });
	return {
		t,
		day: (day) => short(monday(day)),
		letter: (day) => narrow(monday(day)),
		date: (day) => date(dateOf(day)),
		long: (minutes) =>
			[
				minutes >= 60 && t("hours", { n: Math.floor(minutes / 60) }),
				(minutes % 60 || !minutes) && t("minutes", { n: minutes % 60 }),
			]
				.filter(Boolean)
				.join(" "),
		weeks(table, slot) {
			const weeks = weeksOf(table, slot);
			const said = writeWeeks(weeks).replaceAll("-", "–").replaceAll(",", "、");
			const all = allWeeks(table);
			if (weeks.length === all.length) return t("everyWeek");
			const rest = weeks[0] % 2;
			const step =
				weeks.length > 2 && weeks.every((w, i) => w === weeks[0] + i * 2);
			if (!step)
				return t(weeks.length === 1 ? "weekOne" : "weeks", { weeks: said });
			const half = all.filter((week) => week % 2 === rest);
			if (half.length === weeks.length) return t(rest ? "odd" : "even");
			return t(rest ? "oddOf" : "evenOf", {
				weeks: `${weeks[0]}–${weeks[weeks.length - 1]}`,
			});
		},
		periods: ({ from, to }) =>
			t(from === to ? "period" : "periods", { from, to }),
	};
}
