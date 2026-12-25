import {
	addDays,
	dayLabel,
	fromDay,
	monthDays,
	nextMonday,
	timeNow,
	today,
} from "./dates";
import { make, makeIcon, type PanelContext, type TodoEditor } from "./editor";
import { icons } from "./icons";
import { dueOf, isTodo, timeOf } from "./tasks";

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

const two = (n: number) => String(n).padStart(2, "0");

/** What all of them have in common; undefined where they differ. */
function shared<T>(values: T[]): T | undefined {
	const [first, ...others] = new Set(values);
	return others.length ? undefined : first;
}

/**
 * Pick a day: the usual ones in one tap, any other from a month. And a time on
 * that day, from the hours and minutes in the month's place. Buttons only, so
 * that on a phone the caret and the keyboard stay with the text.
 */
export function datePanel(weekStart?: number, onRemind?: () => void) {
	return (host: HTMLElement, first: PanelContext) => {
		let ctx = first;
		const todos = () => ctx.blocks.filter(isTodo);
		const chosen = () => shared(todos().map(dueOf));
		const clock = () => shared(todos().map(timeOf));
		let month = (chosen() ?? today()).slice(0, 7);
		/** The hours are shown, not the days. */
		let timing = false;
		/** The day came with the time, and goes on doing so: 9 is over, 9:50 is not. */
		let given = false;
		const root = make("div", "yt-dates");
		host.append(root);

		const change = (
			blocks: ReturnType<typeof todos>,
			props: Record<string, unknown>,
		) => {
			if (!blocks.length) return;
			ctx.editor.updateBlocks(
				blocks.map((block) => block.id),
				{ props },
			);
		};
		const pick = (due?: string) => {
			change(todos(), due ? { due } : { due, time: undefined });
			ctx.close();
		};
		const setTime = (time: string) => {
			const all = todos();
			given ||= !all.some(dueOf);
			// Without a day it is the next time the clock says so.
			const due = time > timeNow() ? today() : addDays(today(), 1);
			const without = given ? all : all.filter((block) => !dueOf(block));
			change(without, { due, time });
			change(
				all.filter((block) => !without.includes(block)),
				{ time },
			);
			onRemind?.();
		};

		/** `focus`: what the keys are on, once it is drawn again. */
		const draw = (focus?: string) => {
			root.replaceChildren(...(timing ? times() : days(focus)));
			if (focus)
				root.querySelector<HTMLElement>(`[data-key="${focus}"]`)?.focus();
		};
		/** Between the days and the hours, for the mouse as for the keys. */
		const turnTo = (next: boolean, focus: string) => (e: MouseEvent) => {
			timing = next;
			draw(e.detail ? undefined : focus);
		};

		const times = () => {
			const { t } = ctx.editor;
			const now = clock();
			const due = chosen();
			const back = make("button", "yt-turn", makeIcon(icons.back));
			back.dataset.key = "back";
			back.setAttribute("aria-label", t("todo.due"));
			back.onclick = turnTo(false, "remind");
			const title = make(
				"div",
				"yt-month",
				now && due ? `${labelOf(ctx.editor, due)} ${now}` : t("todo.remindAt"),
			);
			// Nobody will be reminded.
			if (now && due && `${due} ${now}` <= `${today()} ${timeNow()}`)
				title.append(" ", make("small", "yt-past", t("todo.past")));
			title.setAttribute("aria-live", "polite");
			const none = make("button", "yt-remind", t("todo.noRemind"));
			none.disabled = !todos().some(timeOf);
			none.onclick = (e) => {
				timing = false;
				given = false;
				change(todos(), { time: undefined });
				draw(e.detail ? undefined : "remind");
			};
			const [hour, minute] = now?.split(":") ?? [];
			const cell = (time: string, text: string, on: boolean, key: string) => {
				const button = make("button", "yt-time", text);
				button.dataset.key = key;
				button.setAttribute("aria-label", time);
				button.setAttribute("aria-pressed", String(on));
				// Drawn again by the change it makes.
				button.onclick = () => setTime(time);
				return button;
			};
			const hours = make("div", "yt-times");
			for (let h = 0; h < 24; h++)
				hours.append(
					cell(`${two(h)}:${minute ?? "00"}`, two(h), two(h) === hour, `h${h}`),
				);
			const minutes = make("div", "yt-times yt-minutes");
			for (let m = 0; m < 60; m += 5)
				minutes.append(
					cell(
						`${hour ?? "09"}:${two(m)}`,
						`:${two(m)}`,
						two(m) === minute,
						`m${m}`,
					),
				);
			return [
				make("div", "yt-head yt-first", back, title, none),
				hours,
				minutes,
			];
		};

		const days = (focus?: string) => {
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
			const time = clock();
			const remind = make(
				"button",
				"yt-remind",
				makeIcon(icons.bell),
				time ?? t("todo.remind"),
			);
			remind.dataset.key = "remind";
			if (time)
				remind.setAttribute("aria-label", `${t("todo.remind")} ${time}`);
			remind.toggleAttribute("data-on", Boolean(time));
			remind.onclick = turnTo(true, "back");
			head.append(remind);

			const start = weekStart ?? weekStartOf(locale);
			const shown = monthDays(month, start);
			const grid = make("div", "yt-grid");
			const narrow = new Intl.DateTimeFormat(locale, { weekday: "narrow" });
			for (const day of shown.slice(0, 7)) {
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
			for (const day of shown) {
				const button = make("button", "yt-day", String(Number(day.slice(8))));
				button.dataset.day = day;
				button.dataset.key = day;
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
			return [quick, head, grid];
		};
		draw();

		const state = () => `${chosen()} ${clock()}`;
		let shown = state();
		return {
			update(next: PanelContext) {
				ctx = next;
				if (state() === shown) return;
				shown = state();
				month = (chosen() ?? today()).slice(0, 7);
				draw(
					root.contains(document.activeElement)
						? (document.activeElement as HTMLElement).dataset.key
						: undefined,
				);
			},
			destroy: () => root.remove(),
		};
	};
}
