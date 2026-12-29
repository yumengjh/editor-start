/** How well the tools go, and what agents say of them: for whoever makes them. */
import { FEEDBACK_KINDS } from "@yumg/yueditor/edit";
import { iconButton, make } from "../editor";
import { icons } from "../icons";
import type { Feedback } from "../run/settings";
import { byTrouble, SHOWS_DAYS, type ToolUse } from "../run/tried";
import { copyText } from "./copy";
import {
	type Drawn,
	drawButton,
	drawGroup,
	drawNotice,
	drawSure,
	drawSwitch,
	drawWhen,
	putRows,
} from "./settings";
import type { ViewContext } from "./view";

/** Milliseconds from which on it is worth telling. */
const SLOW = 100;
/** Causes that are shown of one tool. */
const MOST_WHY = 3;

type Said = Feedback & { id: string };

const causesOf = ({ why }: ToolUse) =>
	Object.entries(why).sort(([, a], [, b]) => b - a);

/** As a list in Markdown: to be given to somebody who can do something about it. */
export function reportOf(
	said: readonly Feedback[],
	groups: readonly { name: string; uses: readonly ToolUse[] }[],
	{ t }: Pick<ViewContext, "t">,
): string {
	const s = (key: string, vars?: Record<string, string | number>) =>
		t(`agent.settings.tools.${key}`, vars);
	const line = (text: string) => text.replace(/\s+/g, " ").trim();
	const lines = [`# ${s("title")}`];
	if (said.length) lines.push("", `## ${s("said")}`, "");
	for (const { kind, tool, text, better, by, model, at } of said) {
		const from = by?.name ?? model;
		const about = [
			s(`kind.${kind}`),
			tool && `\`${tool}\``,
			new Date(at).toISOString().slice(0, 10),
			from && line(from),
		];
		lines.push(`- ${about.filter(Boolean).join(" · ")}: ${line(text)}`);
		if (better) lines.push(`  - ${s("better", { text: line(better) })}`);
	}
	for (const { name, uses } of groups) {
		if (!uses.length) continue;
		lines.push("", `## ${name}`, "");
		for (const use of uses) {
			lines.push(
				`- \`${use.tool}\`${use.by ? ` (${line(use.by)})` : ""}: ${[
					s("calls", { count: use.calls }),
					...numbersOf(use, s),
				].join(" · ")}`,
			);
			for (const [cause, count] of causesOf(use))
				lines.push(`  - ${count} × ${line(cause)}`);
		}
	}
	return `${lines.join("\n")}\n`;
}

function numbersOf(
	{ calls, failed, again, most, ms, slowest }: ToolUse,
	s: (key: string, vars?: Record<string, string | number>) => string,
): string[] {
	const seconds = (time: number) =>
		(time / 1000).toFixed(time < 10_000 ? 1 : 0);
	return [
		...(failed ? [s("failed", { count: failed })] : []),
		...(again ? [s("again", { count: again, most })] : []),
		...(slowest < SLOW
			? []
			: [
					s("time", {
						mean: seconds(ms / (calls || 1)),
						most: seconds(slowest),
					}),
				]),
	];
}

export function drawTools(root: HTMLElement, context: ViewContext): Drawn {
	const { t, talk, locale } = context;
	const { settings } = talk;
	const s = (key: string, vars?: Record<string, string | number>) =>
		t(`agent.settings.tools.${key}`, vars);
	const notice = drawNotice();
	const keeps = drawSwitch(
		s("keeps"),
		settings.options().feedback,
		(on) => void settings.setOptions({ feedback: on }),
		s("keepsNote"),
	);
	const said = drawGroup(s("said"));
	const own = drawGroup(s("own", { days: SHOWS_DAYS }));
	const others = drawGroup(s("others", { days: SHOWS_DAYS }));
	const none = make("p", "ya-soft ya-none", s("none"));
	/** Of the server; null until it has answered. */
	let outside: ToolUse[] = [];
	const uses = () => [
		{ name: s("own", { days: SHOWS_DAYS }), uses: talk.uses() },
		{ name: s("others", { days: SHOWS_DAYS }), uses: outside },
	];
	const copy = drawButton(s("copy"), async () => {
		const text = reportOf(settings.feedback(), uses(), context);
		const done = await copyText(text);
		notice.say({ text: s(done ? "copied" : "copyFailed"), bad: !done });
	});
	const buttons = make("div", "ya-buttons", copy);
	const clear = drawSure(s("clear"), s("clearSure"), () => {
		for (const { id } of settings.feedback())
			void settings.set("feedback", id, null);
		talk.clearUses();
		update();
	});
	root.append(
		make("p", "ya-soft", s("text")),
		drawGroup("", keeps.element),
		none,
		said,
		own,
		others,
		buttons,
		notice.element,
		clear,
	);

	const drawSaid = (each: Said) => {
		const { id, kind, tool, text, better, by, model, at } = each;
		const day = new Date(at).toLocaleDateString(locale, {
			month: "short",
			day: "numeric",
		});
		const about = [s(`kind.${kind}`), tool, by?.name ?? model, day];
		return make(
			"div",
			"ya-set-row",
			make(
				"span",
				"ya-set-words",
				make("span", "", text),
				...(better
					? [make("span", "ya-set-note", s("better", { text: better }))]
					: []),
				make("span", "ya-set-note", about.filter(Boolean).join(" · ")),
			),
			iconButton(icons.close, `${t("agent.settings.remove")}: ${text}`, () => {
				void settings.set("feedback", id, null);
			}),
		);
	};
	const drawUse = (use: ToolUse) => {
		const causes = causesOf(use).slice(0, MOST_WHY);
		const about = [use.by, ...numbersOf(use, s)].filter(Boolean).join(" · ");
		const words = make(
			"span",
			"ya-set-words",
			make(
				"span",
				"ya-tried-head",
				make("span", "ya-tried-name", use.tool),
				make("span", "ya-tried-calls", s("calls", { count: use.calls })),
			),
			...(about ? [make("span", "ya-set-note", about)] : []),
			...causes.map(([cause, count]) =>
				make("span", "ya-set-note ya-tried-why", `${count} × ${cause}`),
			),
		);
		return make("div", "ya-set-row", words);
	};
	const fill = (group: HTMLElement, rows: HTMLElement[]) => {
		group.hidden = !rows.length;
		putRows(group.lastElementChild as HTMLElement, ...rows);
	};
	const drawAll = drawWhen(
		() => ({ said: settings.feedback(), own: talk.uses(), outside }),
		(now) => {
			const kinds = new Set<string>(FEEDBACK_KINDS);
			fill(said, now.said.filter(({ kind }) => kinds.has(kind)).map(drawSaid));
			fill(own, now.own.map(drawUse));
			fill(others, now.outside.map(drawUse));
			const isAny = now.said.length + now.own.length + now.outside.length > 0;
			none.hidden = isAny;
			buttons.hidden = !isAny;
			clear.hidden = !(now.said.length + now.own.length);
		},
	);
	const update = () => {
		keeps.field.checked = settings.options().feedback;
		drawAll();
	};
	update();
	let isGone = false;
	talk.outsideUses?.().then(
		(found) => {
			if (isGone) return;
			outside = byTrouble(found);
			update();
		},
		() => {
			if (!isGone) notice.say({ text: s("outsideFailed"), bad: true });
		},
	);
	return {
		update,
		destroy() {
			isGone = true;
		},
	};
}
