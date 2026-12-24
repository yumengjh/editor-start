import {
	addDays,
	dayLabel,
	fromDay,
	monthDays,
	nextMonday,
	today,
} from "./dates";
import { make, makeIcon, type PanelContext, type TodoEditor } from "./editor";
import { icons } from "./icons";
import { dueOf, isTodo } from "./tasks";

export const labelOf = (editor: TodoEditor, day: string) =>
	dayLabel(day, {
		locale: editor.locale,
		names: {
			yesterday: editor.t("todo.yesterday"),
			today: editor.t("todo.today"),
			tomorrow: editor.t("todo.tomorrow"),
		},
	});

/** Weeks start on Sunday where English is written like that; elsewhere on Monday. */
const weekStartOf = (locale: string) =>
	/^(en(-(us|ca|au|ph|in|za))?|ja|ko|he|pt-br)$/i.test(locale) ? 0 : 1;

const MOVES: Record<string, number> = {
	ArrowLeft: -1,
	ArrowRight: 1,
	ArrowUp: -7,
	ArrowDown: 7,
};

/**
 * Pick a day: the usual ones in one tap, any other from a month. Buttons only,
 * so that on a phone the caret and the keyboard stay with the text.
 */
export function datePanel(weekStart?: number) {
	return (host: HTMLElement, first: PanelContext) => {
		let ctx = first;
		const todos = () => ctx.blocks.filter(isTodo);
		/** The day they all have. */
		const chosen = () => {
			const [due, ...others] = new Set(todos().map(dueOf));
			return others.length ? undefined : due;
		};
		let month = (chosen() ?? today()).slice(0, 7);
		const root = make("div", "yt-dates");
		host.append(root);

		const pick = (due?: string) => {
			ctx.editor.updateBlocks(
				todos().map((block) => block.id),
				{ props: { due } },
			);
			ctx.close();
		};

		const draw = (focus?: string) => {
			const { t, locale } = ctx.editor;
			const now = today();
			const due = chosen();
			const weekday = new Intl.DateTimeFormat(locale, { weekday: "short" });
			const short = new Intl.DateTimeFormat(locale, {
				month: "numeric",
				day: "numeric",
			});

			const quick = make("div", "yt-quick");
			for (const [name, day] of [
				["today", now],
				["tomorrow", addDays(now, 1)],
				["nextMonday", nextMonday(now)],
			]) {
				const date = fromDay(day);
				const button = make(
					"button",
					"yt-chip",
					make("span", "", t(`todo.${name}`)),
					make(
						"small",
						"",
						// Its name says which weekday that one is.
						(name === "nextMonday" ? short : weekday).format(date ?? 0),
					),
				);
				button.setAttribute("aria-pressed", String(day === due));
				button.onclick = () => pick(day);
				quick.append(button);
			}
			if (todos().some(dueOf)) {
				const none = make("button", "yt-chip", t("todo.noDate"));
				none.onclick = () => pick();
				quick.append(none);
			}

			const turn = (by: number, name: string, svg: string) => {
				const button = make("button", "yt-turn", makeIcon(svg));
				button.setAttribute("aria-label", t(`todo.${name}`));
				button.onclick = () => {
					month = addDays(`${month}-01`, by).slice(0, 7);
					draw();
				};
				return button;
			};
			const title = make(
				"div",
				"yt-month",
				new Intl.DateTimeFormat(locale, {
					year: "numeric",
					month: "long",
				}).format(fromDay(`${month}-01`) ?? new Date()),
			);
			title.setAttribute("aria-live", "polite");
			const head = make(
				"div",
				"yt-head",
				turn(-1, "previousMonth", icons.back),
				title,
				turn(31, "nextMonth", icons.forward),
			);

			const start = weekStart ?? weekStartOf(locale);
			const days = monthDays(month, start);
			const grid = make("div", "yt-grid");
			const narrow = new Intl.DateTimeFormat(locale, { weekday: "narrow" });
			for (const day of days.slice(0, 7)) {
				const name = make("span", "yt-weekday");
				name.textContent = narrow.format(fromDay(day) ?? new Date());
				name.setAttribute("aria-hidden", "true");
				grid.append(name);
			}
			const full = new Intl.DateTimeFormat(locale, { dateStyle: "full" });
			// One stop for the Tab key; the arrows go on from there.
			const stop = [focus, due, now, `${month}-01`].find(
				(day) => day?.slice(0, 7) === month,
			);
			for (const day of days) {
				const button = make("button", "yt-day", String(Number(day.slice(8))));
				button.dataset.day = day;
				button.setAttribute("aria-label", full.format(fromDay(day) ?? 0));
				button.setAttribute("aria-pressed", String(day === due));
				if (day === now) button.setAttribute("aria-current", "date");
				button.toggleAttribute("data-out", day.slice(0, 7) !== month);
				button.tabIndex = day === stop ? 0 : -1;
				button.onclick = () => pick(day);
				grid.append(button);
			}
			grid.onkeydown = (e) => {
				const from = (e.target as HTMLElement).dataset.day;
				const by = MOVES[e.key];
				if (!from || !by) return;
				e.preventDefault();
				const to = addDays(from, by);
				month = to.slice(0, 7);
				draw(to);
			};
			root.replaceChildren(quick, head, grid);
			if (focus)
				grid.querySelector<HTMLElement>(`[data-day="${focus}"]`)?.focus();
		};
		draw();

		let shown = chosen();
		return {
			update(next: PanelContext) {
				ctx = next;
				if (chosen() === shown) return;
				shown = chosen();
				month = (shown ?? today()).slice(0, 7);
				draw();
			},
			destroy: () => root.remove(),
		};
	};
}
