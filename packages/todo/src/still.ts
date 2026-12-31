/**
 * The steps, the date and the star of a to-do on a page without scripts, made where there
 * is no document. It knows nothing of today: the day is written in full, and
 * nothing is overdue.
 */
import { icons } from "./icons";
import { dueOf, isImportant, stepsOf, type TodoBlock, timeOf } from "./tasks";

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");

function dayOf(day: string, chinese: boolean): string {
	const [year, month, date] = day.split("-").map(Number);
	return chinese
		? `${year}年${month}月${date}日`
		: `${MONTHS[month - 1]} ${date}, ${year}`;
}

/**
 * After the text of a to-do; `""` when there is nothing to say. For `style.css`.
 * Its steps are known only by where it stands: `beside`, at `index`.
 */
export function factsHtml(
	block: TodoBlock,
	locale: string,
	beside: readonly TodoBlock[] = [block],
	index = 0,
): string {
	const chinese = /^zh/i.test(locale);
	const { done, total } = stepsOf(beside, index);
	const due = dueOf(block);
	const time = timeOf(block);
	const icon = (svg: string) => `<span class="yt-icon">${svg}</span>`;
	const said = chinese
		? `${total} 步中完成了 ${done} 步`
		: `${done} of ${total} steps done`;
	const parts = [
		total > 0 &&
			`<span class="yt-steps" role="img" aria-label="${said}">${done}/${total}</span>`,
		due &&
			`<span class="yt-due">${icon(time ? icons.bell : icons.calendar)}${dayOf(due, chinese)}${time ? ` ${time}` : ""}</span>`,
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
	{
		locale,
		blocks,
		index,
	}: { locale: string; blocks: readonly TodoBlock[]; index: number },
): string {
	const facts = factsHtml(block, locale, blocks, index);
	return html.endsWith(facts) ? html : html + facts;
}
