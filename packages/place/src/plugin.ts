import type { Editor } from "./editor";
import { type Follower, follow } from "./follow";
import {
	forgetPlaces,
	KEEPS,
	type Keep,
	RECORDS,
	readKeep,
	writeKeep,
} from "./kept";
import { messages } from "./locale";

export interface PlaceOptions {
	/** What the document is called where things are kept. Default: the editor's `storageKey`. */
	doc?: string;
	/**
	 * For a host with settings of its own: what is chosen there. The editor's
	 * settings have no row for it then. After a change call `forgetPlaces`.
	 */
	keep?: () => Keep;
}

export type PlacePlugin = ReturnType<typeof placePlugin>;

/**
 * ```ts
 * createEditor("#editor", { storageKey: "trip", plugins: [placePlugin()] });
 * ```
 */
export function placePlugin({ doc, keep }: PlaceOptions = {}) {
	const followers = new WeakMap<object, Follower>();
	return {
		name: "place",
		messages,
		// In a file with everything: only for who asks for it.
		data: [
			{
				id: RECORDS,
				title: "place.data",
				records: [{ name: RECORDS }],
				optional: true,
			},
		],
		settings: keep
			? []
			: [
					{
						label: "place.title",
						visible: (editor: Editor) => Boolean(doc ?? editor.storageKey),
						choices: KEEPS.map((value) => ({ value, label: `place.${value}` })),
						value: (editor: Editor): string => readKeep(editor.storage),
						choose(editor: Editor, value: string) {
							writeKeep(editor.storage, value as Keep);
							editor.refresh();
							forgetPlaces(editor.storage, value as Keep).catch((error) =>
								console.error("[yueplace]", error),
							);
						},
					},
				],
		onChange({ origin }: { origin: string }, { store }: Editor) {
			const follower = followers.get(store);
			if (origin === "load" || origin === "remote") follower?.loaded();
			else follower?.wrote();
		},
		setup(editor: Editor) {
			const name = doc ?? editor.storageKey;
			if (!name) return;
			const follower = follow(
				editor,
				name,
				keep ?? (() => readKeep(editor.storage)),
			);
			followers.set(editor.store, follower);
			return () => {
				followers.delete(editor.store);
				follower.stop();
			};
		},
	};
}
