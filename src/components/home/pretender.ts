import type { FolioAPI } from "@folio/editor/react";
import type { Locale } from "../../i18n/routing";
import type { Asked } from "../trial/asks";

/** Its changes, apart from those of the assistant. */
const SOURCE = "pretend";

/**
 * An AI that is not one, for the home page: it proposes changes to whatever is
 * written there, so that reviewing can be tried without a key. Nothing is kept
 * but on this page. What it does is loaded when it is first asked.
 */
export function createPretender({
	locale,
	by,
	say,
}: {
	locale: Locale;
	/** Its name on the changes. */
	by: string;
	say(
		what: "wants" | "nothing" | "allDone" | "elsewhereDone",
		values?: { what: string },
	): void;
}) {
	const load = () =>
		Promise.all([import("../trial/acts"), import("../trial/asks")]);
	let asked: Asked[] = [];
	const decided = new Map<string, boolean>();
	let coming = 0;
	/** What was asked for before a stop is not done after it. */
	let round = 0;

	/** `step`: that part of the document; without it, what is on the screen. */
	async function act(editor: FolioAPI, step?: number): Promise<string | null> {
		const now = round;
		const [{ nextAct }, { dueOf, keyOf, newId }] = await load();
		if (now !== round || !editor.root) return null;
		const due = dueOf({ asked, decided });
		const show = (follow: boolean) =>
			editor.review.show(dueOf({ asked, decided }), {
				source: SOURCE,
				follow,
				onDecide({ set, changes, accepted }) {
					for (const id of changes) {
						if (accepted === null) decided.delete(keyOf(set, id));
						else decided.set(keyOf(set, id), accepted);
					}
				},
			});
		const next = nextAct(
			editor.getBlocks(),
			due.flatMap(({ changes }) => changes),
			editor.root,
			{ locale, step },
		);
		if (!next) return null;
		// Who scrolled away the last time is taken along again: it begins anew.
		if (!step && due.length) await show(false);
		asked.push({ id: newId(), by, changes: next.changes });
		await show(true);
		return next.said;
	}
	const wait = (ms: number, run: () => void) => {
		clearTimeout(coming);
		coming = window.setTimeout(run, ms);
	};
	function goOn(editor: FolioAPI, step = 0) {
		wait(step ? 3200 : 700, async function next() {
			// The one before is still being pointed out.
			if (editor.root?.querySelector(".fo-review-frame"))
				return wait(300, next);
			const now = round;
			const [{ OFTEN }] = await load();
			const what = step < OFTEN ? await act(editor, step) : null;
			if (now !== round) return;
			if (!what) return say("allDone");
			say("wants", { what });
			goOn(editor, step + 1);
		});
	}
	return {
		once(editor: FolioAPI) {
			void load();
			wait(700, async () => {
				const now = round;
				const what = await act(editor);
				if (now !== round) return;
				if (what) say("wants", { what });
				else say("nothing");
			});
		},
		often: (editor: FolioAPI) => {
			void load();
			goOn(editor);
		},
		/** Somebody else changes the document meanwhile. */
		async elsewhere(editor: FolioAPI) {
			const [{ changeElsewhere }] = await load();
			const blocks = structuredClone(editor.getBlocks());
			const first = changeElsewhere(blocks, locale);
			if (!first) return say("nothing");
			editor.setBlocks(blocks);
			editor.scrollToBlock(first);
			say("elsewhereDone");
		},
		stop(editor: FolioAPI) {
			clearTimeout(coming);
			round++;
			asked = [];
			decided.clear();
			editor.review.close(SOURCE);
		},
	};
}
export type Pretender = ReturnType<typeof createPretender>;
