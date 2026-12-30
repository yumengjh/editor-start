/**
 * The date and the star of a to-do on a page without scripts, made where there
 * is no document. It knows nothing of today: the day is written in full, and
 * nothing is overdue.
 */
import { icons } from "./icons";
import { dueOf, isImportant, type TodoBlock, timeOf } from "./tasks";

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");

function dayOf(day: string, chinese: boolean): string {
	const [year, month, date] = day.split("-").map(Number);
	return chinese
		? `${year}年${month}月${date}日`
		: `${MONTHS[month - 1]} ${date}, ${year}`;
}

/** After the text of a to-do; `""` when it has neither. For `style.css`. */
export function factsHtml(block: TodoBlock, locale: string): string {
	const due = dueOf(block);
	const time = timeOf(block);
	const icon = (svg: string) => `<span class="yt-icon">${svg}</span>`;
	const parts = [
		due &&
			`<span class="yt-due">${icon(time ? icons.bell : icons.calendar)}${dayOf(due, /^zh/i.test(locale))}${time ? ` ${time}` : ""}</span>`,
		isImportant(block) && `<span class="yt-star yt-icon">${icons.star}</span>`,
	].filter(Boolean);
	return parts.length
		? `<span class="yt-facts" data-still="">${parts.join("")}</span>`
		: "";
}

/** For `toView`: once, however many have added it. */
export function showFacts(
	html: string,
	block: TodoBlock,
	{ locale }: { locale: string },
): string {
	const facts = factsHtml(block, locale);
	return html.endsWith(facts) ? html : html + facts;
}
