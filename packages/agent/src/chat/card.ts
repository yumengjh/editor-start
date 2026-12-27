import { make } from "../editor";
import type { Command, Run, Talk } from "../run/types";
import { drawAsk } from "./ask";
import { drawFollowing } from "./follow";
import { drawRun } from "./run";
import { drawSuggest } from "./suggest";
import type { ViewContext } from "./view";
import { isOver, mentionsIn, promptOf, questionOf } from "./words";

/**
 * What was said and done at one mark, and the field to go on: the same parts
 * as in the conversation, on the mark's card.
 */
export function drawAtMark(
	element: HTMLElement,
	context: ViewContext,
	mark: string,
) {
	const { t, talk } = context;
	const latest = drawFollowing("ya-beside", t("agent.chat.latest"));
	const root = make("div", "ya-at", latest.element);
	element.append(root);
	let rows: { run: Run; update(): void; destroy(): void }[] = [];

	const last = () => {
		const runs = talk.at(mark);
		return runs[runs.length - 1];
	};
	const atWork = () => {
		const run = last();
		return run && !isOver(run) ? run : null;
	};
	const asked = () => {
		const run = atWork();
		const question = run && questionOf(run);
		return run && question ? { run, question } : null;
	};
	const ask = drawAsk(root, {
		...context,
		where: "card",
		draft: () => `card ${mark}`,
		busy: () => Boolean(atWork()),
		placeholder: () =>
			t(
				asked()
					? "agent.chat.placeAnswer"
					: atWork()
						? "agent.chat.placeMore"
						: "agent.chat.placeNext",
			),
		onSend(said) {
			latest.toEnd();
			const waits = asked();
			if (waits) talk.answer(waits.run.id, waits.question.id, said.text);
			else talk.send({ ...said, marks: undefined, at: mark });
		},
		onStop: () => talk.stop(atWork()?.id),
	});

	const draw = () => {
		const runs = talk.at(mark);
		rows = rows.filter((row, i) => {
			if (row.run === runs[i]) return true;
			row.destroy();
			return false;
		});
		for (const run of runs.slice(rows.length))
			rows.push({
				run,
				...drawRun(latest.inside, run, context, { reuse: ask.add }),
			});
	};
	draw();
	const stop = talk.subscribe((id) => {
		if (id === undefined) {
			draw();
			for (const row of rows) row.update();
		} else rows.find(({ run }) => run.id === id)?.update();
		ask.update();
	});

	return {
		focus: () => ask.focus(),
		destroy() {
			stop();
			ask.destroy();
			for (const row of rows) row.destroy();
			latest.destroy();
			root.remove();
		},
	};
}

/** Says at a mark what stands in its field. */
export function sayAt(talk: Talk, mark: string, text: string) {
	talk.send({
		at: mark,
		text,
		prompt: promptOf(talk.commands("card"), text.trim()),
		mentions: mentionsIn(talk.mentions(), text),
	});
}

/** "/" and "@" for the field of a card where nothing was asked yet. */
export function suggestIn(
	field: HTMLTextAreaElement,
	{ t, talk }: ViewContext,
	write: (text: string, caret: number) => void,
) {
	return drawSuggest(field, {
		t,
		talk,
		where: "card",
		write,
		onCommand(command: Command) {
			write("", 0);
			command.run?.(talk);
		},
	});
}
