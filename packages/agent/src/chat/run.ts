import {
	iconButton,
	make,
	makeIcon,
	pressable,
	setOff,
	setText,
} from "../editor";
import { icons } from "../icons";
import { shortModel } from "../run/connect";
import { money } from "../run/prices";
import type { Run, Step } from "../run/types";
import { copyText } from "./copy";
import { drawMarkdown, drawOwn } from "./draw";
import { drawFollowing } from "./follow";
import { drawLive, iconOf } from "./live";
import { showText } from "./menu";
import { drawChecked, drawParts, drawPlan } from "./plan";
import { drawUse } from "./usage";
import { type ViewContext, viewOf } from "./view";
import {
	answerOf,
	clockOf,
	decided,
	isOver,
	nameOf,
	shortCount,
	stretchesOf,
	workOf,
} from "./words";

interface Part<S extends Step = Step> {
	element: HTMLElement;
	/** `live`: it is the one that is at work. */
	update(step: S, live: boolean): void;
	/** Whether the user opened it, or closed it. */
	touched?(): boolean;
	destroy?(): void;
}

type Of<Kind extends Step["kind"]> = Extract<Step, { kind: Kind }>;

const seconds = (ms: number) => Math.max(1, Math.round(ms / 1000));

/** What one presses to see more of a line, or less. */
function drawFold(className: string, body: HTMLElement, toggled: () => void) {
	const text = make("span", "ya-fold-text");
	const arrow = makeIcon(icons.next);
	arrow.classList.add("ya-fold-arrow");
	const button = pressable(
		make("button", `ya-fold ${className}`, text, arrow),
		() => {
			if (!arrow.hidden) toggled();
		},
	);
	const set = (open: boolean, can: boolean) => {
		body.hidden = !open || !can;
		arrow.hidden = !can;
		button.tabIndex = can ? 0 : -1;
		if (can) button.setAttribute("aria-expanded", String(open));
		else button.removeAttribute("aria-expanded");
	};
	return { button, text, set };
}

/**
 * Open while it goes on, at most five lines of it, and a single line after
 * that; unless the user has said how they want it.
 */
function drawThought(context: ViewContext): Part<Of<"thought">> {
	const { t } = context;
	const latest = drawFollowing("ya-thinking", t("agent.chat.latest"));
	const words = drawMarkdown(latest.inside, t);
	latest.inside.classList.add("ya-prose");
	let wanted: boolean | null = null;
	let isOpen = false;
	let now: [Of<"thought">, boolean] | null = null;
	const fold = drawFold("ya-thought", latest.element, () => {
		wanted = !isOpen;
		draw();
	});
	const element = make("div", "ya-step", fold.button, latest.element);

	const draw = () => {
		if (!now) return;
		const [step, live] = now;
		const goesOn = live && !step.done;
		const told = Boolean(step.text.trim());
		element.toggleAttribute("data-live", goesOn);
		isOpen = wanted ?? goesOn;
		fold.set(isOpen, told);
		if (isOpen && told) words.update(step.text, goesOn);
		// Until there are words, the line at the bottom says all there is to say.
		element.hidden = goesOn && !told;
		setText(
			fold.text,
			goesOn
				? t("agent.chat.thoughts")
				: t("agent.chat.thought", { count: seconds(step.ms) }),
		);
	};
	return {
		element,
		update(step, live) {
			now = [step, live];
			draw();
		},
		touched: () => Boolean(wanted),
		destroy() {
			latest.destroy();
		},
	};
}

function drawSaid({ t }: ViewContext): Part<Of<"said">> {
	const element = make("div", "ya-step ya-prose");
	const words = drawMarkdown(element, t);
	return {
		element,
		update: (step, live) => words.update(step.text, live && !step.done),
	};
}

function drawDid({ t }: ViewContext): Part<Of<"did">> {
	const words = make("div", "ya-detail-words");
	const call = make("code", "ya-call");
	const given = make("pre", "ya-given");
	const told = make("pre", "ya-given");
	const raw = make(
		"div",
		"ya-raw",
		make("span", "ya-raw-name", t("agent.chat.call")),
		call,
		given,
		make("span", "ya-raw-name", t("agent.chat.result")),
		told,
	);
	/** People read what it did; how it was called is one more press away. */
	const more = pressable(
		make("button", "ya-raw-button", t("agent.chat.raw")),
		() => {
			wantsRaw = !wantsRaw;
			if (last) drawDetail(last);
		},
	);
	let wantsRaw = false;
	// A long conversation has many of them, and most are never opened.
	const detail = make("div", "ya-detail");
	const drawDetail = ({ tool, detail: said, input, output }: Of<"did">) => {
		if (!detail.childElementCount) detail.append(words, more, raw);
		const readable = said?.trim() ?? "";
		words.hidden = !readable;
		setText(words, readable);
		more.hidden = !readable || (!input && !output);
		more.setAttribute("aria-expanded", String(wantsRaw));
		// Where there is nothing better to read, it is what one wanted to see.
		raw.hidden = Boolean(readable) && !wantsRaw;
		given.hidden = !input || input === "{}";
		setText(call, tool);
		setText(given, input ?? "");
		setText(told, output ?? "");
	};
	const took = make("span", "ya-took");
	const sign = make("span", "ya-sign");
	let drawnSign = "";
	let isOpen = false;
	let has = false;
	let last: Of<"did"> | null = null;
	const fold = drawFold("ya-did", detail, () => {
		isOpen = !isOpen;
		if (last) update(last, last.state === "doing");
	});
	const failed = make("span", "ya-hidden", t("agent.chat.didFail"));
	fold.button.prepend(sign);
	fold.text.after(took);
	fold.button.append(failed);
	const element = make("div", "ya-step", fold.button, detail);
	const update = (step: Of<"did">, live: boolean) => {
		if (drawnSign !== step.tool) {
			drawnSign = step.tool;
			sign.innerHTML = iconOf(step.tool);
		}
		has = Boolean(step.detail?.trim() || step.input || step.output);
		// Only what one had to wait for.
		setText(took, (step.ms ?? 0) >= 2000 ? clockOf(step.ms ?? 0) : "");
		element.dataset.state =
			step.state === "doing" && !live ? "stopped" : step.state;
		// The question itself is right below.
		element.hidden = step.tool === "ask_user" && step.state !== "failed";
		failed.hidden = step.state !== "failed";
		setText(fold.text, step.label);
		if (isOpen) drawDetail(step);
		last = step;
		fold.set(isOpen, has);
	};
	return { element, touched: () => isOpen, update };
}

function drawAsked(run: Run, context: ViewContext): Part<Of<"asked">> {
	const { t, talk } = context;
	const question = make("p", "ya-question");
	const quotes = make("div", "ya-quotes");
	const choices = make("div", "ya-options");
	const hint = make("p", "ya-soft", t("agent.chat.ownAnswer"));
	const answer = make("p", "ya-bubble");
	const element = make(
		"div",
		"ya-step ya-asked",
		question,
		quotes,
		choices,
		hint,
		answer,
	);
	let drawn = "";
	return {
		element,
		update(step, live) {
			setText(question, step.text);
			const waits = live && step.answer === undefined;
			choices.hidden = !waits || !step.options?.length;
			hint.hidden = !waits;
			showText(answer, step.answer ?? "");
			const key = JSON.stringify([step.options, step.quotes, step.many]);
			if (key === drawn) return;
			drawn = key;
			quotes.replaceChildren(
				...(step.quotes ?? []).map((quote) => make("p", "ya-quote", quote)),
			);
			quotes.hidden = !step.quotes?.length;
			const say = (text: string) => talk.answer(run.id, step.id, text);
			const { options = [] } = step;
			if (!step.many) {
				choices.replaceChildren(
					...options.map((option) =>
						pressable(make("button", "ya-soft-button", option), () =>
							say(option),
						),
					),
				);
				return;
			}
			const chosen = new Set<string>();
			const send = pressable(
				make("button", "ya-soft-button ya-options-send", t("agent.chat.send")),
				() => say(options.filter((option) => chosen.has(option)).join(" / ")),
			);
			const ready = () =>
				send.setAttribute("aria-disabled", String(!chosen.size));
			ready();
			choices.replaceChildren(
				...options.map((option) => {
					const button = make("button", "ya-soft-button", option);
					button.setAttribute("aria-pressed", "false");
					return pressable(button, () => {
						if (!chosen.delete(option)) chosen.add(option);
						button.setAttribute("aria-pressed", String(chosen.has(option)));
						ready();
					});
				}),
				send,
			);
		},
	};
}

function drawAdded({ t }: ViewContext): Part<Of<"added">> {
	const text = make("div", "ya-bubble");
	const element = make("div", "ya-step", text);
	element.setAttribute("role", "group");
	element.setAttribute("aria-label", t("agent.chat.you"));
	return { element, update: (step) => drawOwn(text, step.text, t) };
}

const partOf = (step: Step, run: Run, context: ViewContext): Part => {
	const part =
		step.kind === "thought"
			? drawThought(context)
			: step.kind === "said"
				? drawSaid(context)
				: step.kind === "did"
					? drawDid(context)
					: step.kind === "asked"
						? drawAsked(run, context)
						: step.kind === "plan"
							? drawPlan(context)
							: step.kind === "parts"
								? drawParts(context)
								: step.kind === "checked"
									? drawChecked(context)
									: drawAdded(context);
	return part as Part;
};

/**
 * A line for many steps that are behind it, and them below when it is opened.
 * They are all there: only what one came to read is to be near.
 */
function drawWork({ t }: ViewContext, first: HTMLElement) {
	const inside = make("div", "ya-work-inside");
	const room = make("div", "ya-work-room", inside);
	const text = make("span", "ya-fold-text");
	const arrow = makeIcon(icons.next);
	arrow.classList.add("ya-fold-arrow");
	const button = pressable(
		make("button", "ya-fold ya-work-line", text, arrow),
		() => set(!isOpen),
	);
	const element = make("div", "ya-step ya-work", button, room);
	let isOpen = false;
	const set = (open: boolean) => {
		isOpen = open;
		button.setAttribute("aria-expanded", String(open));
		element.toggleAttribute("data-open", open);
	};
	first.before(element);
	return {
		element,
		inside,
		set,
		/** Its height goes from what is there to nothing. */
		fold() {
			set(true);
			element.getBoundingClientRect();
			set(false);
		},
		update(steps: readonly Step[]) {
			setText(text, workOf(steps, t));
		},
	};
}

const keyOf = (step: Step) =>
	"id" in step
		? `${step.kind} ${step.id}`
		: step.kind === "checked"
			? `checked ${step.round}`
			: step.kind;

export interface RunActions {
	/** What was said is said otherwise, in its place. */
	edit?(run: Run): void;
	/** Or it is put into the field, to be said once more. */
	reuse?(words: string): void;
}

/** How it went and what came of it, from what was said to the answer. */
export function drawRun(
	element: HTMLElement,
	run: Run,
	context: ViewContext,
	{ edit, reuse }: RunActions = {},
): { update(): void; destroy(): void } {
	const { t, talk } = context;
	const root = make("article", "ya-run");
	root.dataset.where = run.where;

	/* What was said. */
	const ask = make("div", "ya-bubble");
	const marks = make("div", "ya-asked-marks");
	/** Something said before is changed in the field, and said as something new. */
	const change = iconButton(
		icons.edit,
		t(edit ? "agent.chat.reword" : "agent.chat.reuse"),
		() => (edit ? edit(run) : reuse?.(run.ask)),
	);
	change.classList.add("ya-change");
	change.hidden =
		!(edit || reuse) ||
		!run.ask.trim() ||
		run.ask === t("agent.chat.another") ||
		run.ask === t("agent.chat.goOn");
	const sets = run.persists
		? [make("span", "ya-persists", makeIcon(icons.persist))]
		: [];
	if (sets[0]) sets[0].title = t("agent.chat.persist");
	/** Versions of this place in the conversation: "2 / 3". */
	const versionNo = make("span", "ya-version-no");
	const older = iconButton(icons.back, t("agent.chat.older"), () =>
		talk.turn(run.id, -1),
	);
	const newer = iconButton(icons.next, t("agent.chat.newer"), () =>
		talk.turn(run.id, 1),
	);
	const versions = make("div", "ya-versions", older, versionNo, newer);
	versions.setAttribute("role", "group");
	versions.setAttribute("aria-label", t("agent.chat.versions"));
	const own = make("div", "ya-mine", ask, ...sets, change);
	const told = make("div", "ya-told", own, marks, versions);
	told.setAttribute("role", "group");
	told.setAttribute("aria-label", t("agent.chat.you"));
	drawOwn(
		ask,
		run.ask.trim() ||
			(run.marks.length > 1 || run.where === "side"
				? t("agent.chat.handled", { count: run.marks.length })
				: nameOf(run, t)),
		t,
	);
	marks.hidden = !run.marks.length || run.where === "card";
	marks.append(
		...run.marks.map((mark) => {
			const button = pressable(
				make("button", "ya-no-button", make("span", "ya-no", String(mark.no))),
				() => talk.showMark(mark.id),
			);
			const text = mark.note?.trim() || mark.quote;
			button.title = text;
			button.setAttribute(
				"aria-label",
				t("agent.titleNote", { no: mark.no, note: text }),
			);
			return button;
		}),
	);

	const steps = make("div", "ya-steps");
	const live = drawLive(run, context);

	const changedText = make("span", "ya-changed-text");
	const changed = pressable(
		make(
			"button",
			"ya-changed",
			changedText,
			make("span", "ya-go", t("agent.chat.goSee"), makeIcon(icons.next)),
		),
		() => talk.show(run),
	);

	const trouble = make("p", "ya-trouble-text");
	const again = pressable(
		make("button", "ya-soft-button", t("agent.chat.again")),
		() => talk.again(run.id),
	);
	const goOn = pressable(
		make("button", "ya-soft-button", t("agent.chat.goOn")),
		() => talk.goOn(run.id),
	);
	const mend = pressable(make("button", "ya-soft-button"), () => {
		const edit = talk.connection() ?? undefined;
		viewOf(talk).go({ at: "connect", edit });
	});
	const troubled = make(
		"div",
		"ya-trouble",
		trouble,
		make("div", "ya-options", mend, goOn, again),
	);

	const insert = iconButton(icons.insert, t("agent.chat.insert"), () =>
		talk.insert(answerOf(run)),
	);
	let copied = 0;
	const copy = iconButton(icons.copy, t("agent.chat.copy"), async () => {
		const done = await copyText(answerOf(run));
		window.clearTimeout(copied);
		showCopied(done);
		copied = window.setTimeout(() => showCopied(false), 1600);
	});
	const showCopied = (done: boolean) => {
		const icon = copy.firstElementChild;
		if (icon) icon.innerHTML = done ? icons.check : icons.copy;
		const label = t(done ? "agent.chat.copied" : "agent.chat.copy");
		copy.setAttribute("aria-label", label);
		copy.title = label;
	};
	const another = iconButton(icons.another, t("agent.chat.another"), () =>
		talk.another(run.id),
	);
	const fork = iconButton(icons.fork, t("agent.chat.fork"), () =>
		talk.fork(run.id),
	);
	const model = make("span", "ya-model-text");
	const use = make("div", "ya-use-room");
	use.hidden = true;
	/** What it took and what it cost: all of it is below, once it is opened. */
	const usage = pressable(make("button", "ya-model", model), () => {
		if (!run.usage) return;
		use.hidden = !use.hidden;
		use.replaceChildren(...(use.hidden ? [] : [drawUse(context, run)]));
		usage.setAttribute("aria-expanded", String(!use.hidden));
	});
	const after = make("div", "ya-after", copy, another, insert, fork, usage);

	root.append(told, steps, live.element, changed, troubled, after, use);
	element.append(root);

	let parts: { key: string; part: Part }[] = [];
	/** By the first step in it. */
	const works = new Map<number, ReturnType<typeof drawWork>>();
	let isFirst = true;

	/** Many steps become one line once they are behind it. */
	const updateWorks = () => {
		const stretches = stretchesOf(run);
		for (const [from, work] of works) {
			if (stretches.some((each) => each.from === from)) continue;
			work.element.replaceWith(...work.inside.children);
			works.delete(from);
		}
		for (const { from, to } of stretches) {
			const own = parts.slice(from, to);
			let work = works.get(from);
			const isNew = !work;
			if (!work) {
				work = drawWork(context, own[0].part.element);
				works.set(from, work);
			}
			for (const { part } of own)
				if (part.element.parentElement !== work.inside)
					work.inside.append(part.element);
			if (isNew) {
				// Someone reads in it.
				if (own.some(({ part }) => part.touched?.())) work.set(true);
				else if (isFirst) work.set(false);
				else work.fold();
			}
			work.update(run.steps.slice(from, to));
		}
	};

	const updateSteps = () => {
		const over = isOver(run);
		run.steps.forEach((step, i) => {
			const key = keyOf(step);
			if (parts[i]?.key !== key) {
				for (const { part } of parts.splice(i)) {
					part.destroy?.();
					part.element.remove();
				}
				const part = partOf(step, run, context);
				parts.push({ key, part });
				steps.append(part.element);
			}
			parts[i].part.update(step, !over);
		});
		for (const { part } of parts.splice(run.steps.length)) {
			part.destroy?.();
			part.element.remove();
		}
		updateWorks();
		isFirst = false;
		steps.hidden = !parts.length;
	};

	const update = () => {
		root.dataset.state = run.state;
		updateSteps();

		live.update();
		const { at: versionAt, of } = talk.version(run.id);
		versions.hidden = run.where === "card" || of < 2;
		if (!versions.hidden) {
			setText(versionNo, `${versionAt + 1} / ${of}`);
			setOff(older, versionAt === 0);
			setOff(newer, versionAt === of - 1);
		}

		changed.hidden = !run.changes.length;
		if (run.changes.length)
			setText(
				changedText,
				decided(run, talk.tally(run), t).join(t("agent.chat.dot")),
			);

		const said =
			run.where === "card"
				? talk.at(run.marks[0]?.id ?? "")
				: talk.runs().filter((each) => each.where === "side");
		const isLast = said[said.length - 1] === run;
		root.toggleAttribute("data-last", isLast);
		// To work through marks is done once: then they wait to be decided on.
		another.hidden =
			!isLast ||
			run.state !== "done" ||
			(run.where === "side" && !run.ask.trim());
		const failure = run.failure ?? "other";
		troubled.hidden = run.state !== "failed" && run.state !== "stopped";
		if (!troubled.hidden) {
			const failed = run.state === "failed" && failure !== "stopped";
			const service = talk.connection()?.name ?? t("agent.chat.service");
			troubled.toggleAttribute("data-failed", failed);
			setText(
				trouble,
				failed
					? t(`agent.chat.fail.${failure}`, { service, model: run.model })
					: t("agent.chat.stopped"),
			);
			const key = failure === "key" || failure === "money";
			mend.hidden =
				!isLast || !failed || !(key || /^(url|model|cors|cut)$/.test(failure));
			setText(mend, t(key ? "agent.chat.mendKey" : "agent.chat.mend"));
			again.hidden = !isLast;
			// What it did until then is there, and need not be done once more.
			goOn.hidden = !isLast || !run.steps.some(({ kind }) => kind === "did");
		}

		const answer = answerOf(run);
		after.hidden = !isOver(run) || !answer;
		fork.hidden = run.where === "card";
		const { usage: used } = run;
		const cost = used?.cost;
		setText(
			model,
			[
				shortModel(run.model),
				used &&
					t("agent.chat.used", { count: shortCount(used.read + used.wrote) }),
				cost && money(cost.total, cost.currency, context.locale),
			]
				.filter(Boolean)
				.join(t("agent.chat.dot")),
		);
		usage.setAttribute("aria-disabled", String(!used));
		if (used) usage.setAttribute("aria-expanded", String(!use.hidden));
	};
	update();
	return {
		update,
		destroy() {
			window.clearTimeout(copied);
			live.destroy();
			for (const { part } of parts) part.destroy?.();
			parts = [];
			root.remove();
		},
	};
}
