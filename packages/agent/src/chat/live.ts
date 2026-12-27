import { make, makeIcon, pressable, setText } from "../editor";
import { icons } from "../icons";
import { AGAIN, type Run } from "../run/types";
import type { ViewContext } from "./view";
import {
	clockOf,
	isOver,
	kindOf,
	questionOf,
	type ToolKind,
	tasksOf,
} from "./words";

/**
 * What it is at, at the bottom of a run that is at work, for how long, and how
 * it is stopped. The steps above say what it did; this never goes out of sight
 * for as long as one follows.
 */
export function drawLive(run: Run, { t, talk }: ViewContext) {
	const text = make("span", "ya-live-text");
	const more = make("span", "ya-live-more");
	const stop = pressable(
		make(
			"button",
			"ya-live-stop",
			makeIcon(icons.stop),
			make("span", "", t("agent.chat.stop")),
		),
		() => talk.stop(run.id),
	);
	stop.title = t("agent.chat.stopHint");
	const element = make(
		"div",
		"ya-live",
		make("span", "ya-dot"),
		text,
		more,
		stop,
	);
	let timer = 0;

	const phase = (): string => {
		if (run.state === "waiting")
			return run.after === undefined
				? t("agent.chat.waits")
				: t("agent.chat.waitsFor", { no: run.after });
		if (questionOf(run)) return t("agent.chat.waitsYou");
		const last = run.steps[run.steps.length - 1];
		const doing = talk.doing(run.id);
		if (last?.kind === "checked" && last.state === "doing")
			return t("agent.chat.checks");
		if (doing?.tool === AGAIN) return t("agent.chat.retries");
		if (doing)
			return kindOf(doing.tool) === "edit"
				? doing.letters > 20
					? t("agent.chat.writes", { count: doing.letters })
					: t("agent.chat.doing.edit")
				: t(`agent.chat.doing.${kindOf(doing.tool)}`);
		if (last?.kind === "did" && last.state === "doing")
			return t(`agent.chat.doing.${kindOf(last.tool)}`);
		if (last?.kind === "said" && !last.done) return t("agent.chat.speaks");
		if (last?.kind === "thought" && !last.done) return t("agent.chat.thinking");
		return t("agent.chat.working");
	};
	const draw = () => {
		setText(text, phase());
		const waits = run.state === "waiting";
		const tasks = tasksOf(run);
		const steps = run.steps.filter(({ kind }) => kind === "did").length;
		setText(
			more,
			waits
				? ""
				: [
						tasks && `${tasks.done}/${tasks.all}`,
						steps && t("agent.chat.stepNo", { count: steps }),
						clockOf(Date.now() - run.at),
					]
						.filter(Boolean)
						.join(t("agent.chat.dot")),
		);
	};
	const update = () => {
		const over = isOver(run);
		element.hidden = over;
		if (over) {
			window.clearInterval(timer);
			timer = 0;
			return;
		}
		element.dataset.state = run.state;
		element.toggleAttribute("data-asks", Boolean(questionOf(run)));
		draw();
		if (!timer) timer = window.setInterval(draw, 1000);
	};
	return { element, update, destroy: () => window.clearInterval(timer) };
}

const pictures: Record<ToolKind, keyof typeof icons> = {
	read: "read",
	find: "find",
	edit: "edit",
	web: "web",
	mark: "mark",
	memory: "memory",
	ask: "ask",
	check: "check",
	paint: "paint",
	other: "tool",
};
export const iconOf = (tool: string) => icons[pictures[kindOf(tool)]];
