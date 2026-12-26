import { iconButton, make, makeIcon, pressable, setText } from "../editor";
import { icons } from "../icons";
import type { Run, Step } from "../run/types";
import { drawMarkdown } from "./draw";
import { drawFollowing } from "./follow";
import { showText } from "./menu";
import { type ViewContext, viewOf } from "./view";
import { answerOf, decided, isOver, nameOf, shortCount } from "./words";

interface Part<S extends Step = Step> {
	element: HTMLElement;
	/** `live`: it is the one that is at work. */
	update(step: S, live: boolean): void;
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
	const words = drawMarkdown(latest.inside);
	latest.inside.classList.add("ya-prose");
	let wanted: boolean | null = null;
	let isOpen = false;
	let now: [Of<"thought">, boolean] | null = null;
	let timer = 0;
	const began = Date.now();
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
		const ms = goesOn ? Math.max(step.ms, Date.now() - began) : step.ms;
		const count = seconds(ms);
		setText(
			fold.text,
			!goesOn
				? t("agent.chat.thought", { count })
				: told
					? t("agent.chat.thinking")
					: t("agent.chat.thinkingFor", { count }),
		);
		if (goesOn && !told && !timer) timer = window.setInterval(draw, 1000);
		if ((!goesOn || told) && timer) {
			window.clearInterval(timer);
			timer = 0;
		}
	};
	return {
		element,
		update(step, live) {
			now = [step, live];
			draw();
		},
		destroy() {
			window.clearInterval(timer);
			latest.destroy();
		},
	};
}

function drawSaid(): Part<Of<"said">> {
	const element = make("div", "ya-step ya-prose");
	const words = drawMarkdown(element);
	return {
		element,
		update: (step, live) => words.update(step.text, live && !step.done),
	};
}

function drawDid({ t }: ViewContext): Part<Of<"did">> {
	const detail = make("div", "ya-detail");
	let isOpen = false;
	let has = false;
	const fold = drawFold("ya-did", detail, () => {
		isOpen = !isOpen;
		fold.set(isOpen, has);
	});
	const failed = make("span", "ya-hidden", t("agent.chat.didFail"));
	fold.button.prepend(make("span", "ya-dot"));
	fold.button.append(failed);
	const element = make("div", "ya-step", fold.button, detail);
	return {
		element,
		update(step, live) {
			has = Boolean(step.detail?.trim());
			element.dataset.state =
				step.state === "doing" && !live ? "stopped" : step.state;
			failed.hidden = step.state !== "failed";
			setText(fold.text, step.label);
			setText(detail, step.detail ?? "");
			fold.set(isOpen, has);
		},
	};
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
	const text = make("p", "ya-bubble");
	const element = make("div", "ya-step", text);
	element.setAttribute("role", "group");
	element.setAttribute("aria-label", t("agent.chat.you"));
	return { element, update: (step) => setText(text, step.text) };
}

const partOf = (step: Step, run: Run, context: ViewContext): Part => {
	const part =
		step.kind === "thought"
			? drawThought(context)
			: step.kind === "said"
				? drawSaid()
				: step.kind === "did"
					? drawDid(context)
					: step.kind === "asked"
						? drawAsked(run, context)
						: drawAdded(context);
	return part as Part;
};

const keyOf = (step: Step) =>
	"id" in step ? `${step.kind} ${step.id}` : step.kind;

/** How it went and what came of it, from what was said to the answer. */
export function drawRun(
	element: HTMLElement,
	run: Run,
	context: ViewContext,
): { update(): void; destroy(): void } {
	const { t, talk } = context;
	const root = make("article", "ya-run");
	root.dataset.where = run.where;

	/* What was said. */
	const ask = make("p", "ya-bubble");
	const marks = make("div", "ya-asked-marks");
	const told = make("div", "ya-told", ask, marks);
	told.setAttribute("role", "group");
	told.setAttribute("aria-label", t("agent.chat.you"));
	setText(
		ask,
		run.ask.trim() ||
			(run.marks.length > 1 || run.where === "side"
				? t("agent.chat.handled", { count: run.marks.length })
				: nameOf(run, t)),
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
	/** Between two steps, and before the first. */
	const waits = make("p", "ya-waits", make("span", "ya-dot"), make("span", ""));
	const waitsText = waits.lastElementChild as HTMLElement;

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
	const mend = pressable(make("button", "ya-soft-button"), () => {
		const edit = talk.connection() ?? undefined;
		viewOf(talk).go({ at: "connect", edit });
	});
	const troubled = make(
		"div",
		"ya-trouble",
		trouble,
		make("div", "ya-options", mend, again),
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
	const model = make("span", "ya-model");
	const after = make("div", "ya-after", copy, insert, model);

	root.append(told, steps, waits, changed, troubled, after);
	element.append(root);

	let parts: { key: string; part: Part }[] = [];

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
		steps.hidden = !parts.length;
	};

	const update = () => {
		root.dataset.state = run.state;
		updateSteps();

		const last = run.steps[run.steps.length - 1];
		const busy =
			last &&
			((last.kind === "did" && last.state === "doing") ||
				(last.kind === "asked" && last.answer === undefined) ||
				((last.kind === "thought" || last.kind === "said") && !last.done));
		waits.hidden = isOver(run) || Boolean(busy);
		if (!waits.hidden)
			setText(
				waitsText,
				run.state === "waiting"
					? run.after === undefined
						? t("agent.chat.waits")
						: t("agent.chat.waitsFor", { no: run.after })
					: t("agent.chat.working"),
			);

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
				!isLast || !failed || !(key || /^(url|model|cors)$/.test(failure));
			setText(mend, t(key ? "agent.chat.mendKey" : "agent.chat.mend"));
			again.hidden = !isLast;
		}

		const answer = answerOf(run);
		after.hidden = !isOver(run) || !answer;
		const { usage } = run;
		setText(
			model,
			usage
				? t("agent.chat.used", {
						model: run.model,
						count: shortCount(usage.read + usage.wrote),
					})
				: run.model,
		);
	};
	update();
	return {
		update,
		destroy() {
			window.clearTimeout(copied);
			for (const { part } of parts) part.destroy?.();
			parts = [];
			root.remove();
		},
	};
}

async function copyText(text: string): Promise<boolean> {
	try {
		await navigator.clipboard.writeText(text);
		return true;
	} catch {
		// Not on a page without https.
	}
	const back = document.activeElement;
	const field = make("textarea", "ya-hidden");
	field.value = text;
	document.body.append(field);
	field.select();
	const done = document.execCommand("copy");
	field.remove();
	if (back instanceof HTMLElement) back.focus({ preventScroll: true });
	return done;
}
