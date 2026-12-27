import { make, makeIcon, pressable, setText } from "../editor";
import { icons } from "../icons";
import type { Step } from "../run/types";
import type { ViewContext } from "./view";

type Of<Kind extends Step["kind"]> = Extract<Step, { kind: Kind }>;

/** What there is to do, ticked off as it goes. Done with, it is one line. */
export function drawPlan({ t }: ViewContext) {
	const count = make("span", "ya-plan-count");
	const arrow = makeIcon(icons.next);
	arrow.classList.add("ya-fold-arrow");
	const list = make("ol", "ya-plan-list");
	const bar = make("span", "ya-plan-bar", make("span", ""));
	let wanted: boolean | null = null;
	let isOpen = true;
	const button = pressable(
		make(
			"button",
			"ya-fold ya-plan-head",
			make("span", "ya-plan-name", t("agent.chat.plan")),
			count,
			bar,
			arrow,
		),
		() => {
			wanted = !isOpen;
			set(wanted);
		},
	);
	const element = make("div", "ya-step ya-plan", button, list);
	const set = (open: boolean) => {
		isOpen = open;
		list.hidden = !open;
		button.setAttribute("aria-expanded", String(open));
	};
	const rows: { row: HTMLElement; text: HTMLElement; note: HTMLElement }[] = [];
	return {
		element,
		touched: () => false,
		update({ tasks }: Of<"plan">, live: boolean) {
			const over = tasks.filter(
				({ state }) => state === "done" || state === "dropped",
			).length;
			setText(count, `${over}/${tasks.length}`);
			(bar.firstElementChild as HTMLElement).style.transform =
				`scaleX(${tasks.length ? over / tasks.length : 0})`;
			while (rows.length > tasks.length) rows.pop()?.row.remove();
			tasks.forEach((task, i) => {
				let own = rows[i];
				if (!own) {
					const text = make("span", "ya-plan-text");
					const note = make("span", "ya-plan-note");
					const sign = make("span", "ya-plan-sign", makeIcon(icons.check));
					sign.setAttribute("role", "img");
					const row = make(
						"li",
						"ya-plan-task",
						sign,
						make("div", "", text, note),
					);
					own = { row, text, note };
					rows.push(own);
					list.append(row);
				}
				// One that was at work when all was stopped is not at work any more.
				const state = task.state === "doing" && !live ? "todo" : task.state;
				own.row.dataset.state = state;
				own.row.firstElementChild?.setAttribute(
					"aria-label",
					t(`agent.chat.task.${state}`),
				);
				setText(own.text, task.text);
				setText(own.note, task.note ?? "");
				own.note.hidden = !task.note;
			});
			set(wanted ?? (live || over < tasks.length));
		},
	};
}

/** Whether somebody else found it as it was asked for, and what is missing. */
export function drawChecked({ t }: ViewContext) {
	const text = make("span", "ya-fold-text");
	const sign = make("span", "ya-checked-sign");
	const arrow = makeIcon(icons.next);
	arrow.classList.add("ya-fold-arrow");
	const list = make("ul", "ya-gaps");
	let wanted: boolean | null = null;
	let isOpen = false;
	const button = pressable(
		make("button", "ya-fold ya-checked-line", sign, text, arrow),
		() => {
			if (!list.childElementCount) return;
			wanted = !isOpen;
			set(wanted);
		},
	);
	const element = make("div", "ya-step ya-checked", button, list);
	const set = (open: boolean) => {
		isOpen = open;
		list.hidden = !open;
		if (list.childElementCount)
			button.setAttribute("aria-expanded", String(open));
		else button.removeAttribute("aria-expanded");
	};
	let drawn = "";
	return {
		element,
		touched: () => wanted === true,
		update(step: Of<"checked">, live: boolean) {
			const state = step.state === "doing" && !live ? "failed" : step.state;
			const key = JSON.stringify([state, step.gaps]);
			if (key === drawn) return;
			drawn = key;
			element.dataset.state = state;
			setText(
				text,
				t(`agent.chat.checked.${state}`, {
					no: step.round,
					count: step.gaps.length,
				}),
			);
			sign.innerHTML =
				state === "met" ? icons.check : state === "open" ? icons.find : "";
			sign.classList.toggle("ya-dot", state === "doing" || state === "failed");
			list.replaceChildren(...step.gaps.map((gap) => make("li", "", gap)));
			arrow.hidden = !step.gaps.length;
			set(step.gaps.length > 0 && (wanted ?? true));
		},
	};
}
