import { isFontId } from "../bodyFont";
import { TABLE_BORDERS } from "../model/table";
import { TEXT_WEIGHTS } from "../model/weight";
import type { FolioAPI } from "../options";
import { defaultSettings, type Settings } from "../store/store";
import { versionDatabaseName } from "../versions/integration/kv";
import type { DocumentSource, OwnPart } from "./transfer";

/**
 * The document of one editor that saves it itself (`storageKey`). It is read
 * and changed through the editor, which would else save over what was imported.
 * An application with documents of its own writes a `DocumentSource` instead.
 */
export function documentsOf(editor: FolioAPI): DocumentSource {
	const { storageKey, storage } = editor;
	return {
		list: async () =>
			storageKey ? [{ id: storageKey, title: editor.getTitle() }] : [],
		read: async (id) => (id === storageKey ? editor.getBlocks() : null),
		async write(id, blocks) {
			if (id !== storageKey)
				throw new Error("Folio: this editor has only one document");
			// Undo brings it back as well.
			editor.setBlocks(blocks);
		},
		remove: async () => {},
		async versions(id) {
			if (id !== storageKey || !editor.hasVersions) return null;
			const store = await storage.database(versionDatabaseName(id));
			return { store, close: () => store.close?.() };
		},
	};
}

const CHOICES: Partial<Record<keyof Settings, readonly unknown[]>> = {
	width: ["narrow", "wide"],
	emoji: ["font", "system"],
	paragraphIndent: ["first", "all"],
	headingWeight: TEXT_WEIGHTS,
	tableBorders: TABLE_BORDERS,
};

/** How the editor is set: width, font, theme and so on. */
export function settingsOf(editor: FolioAPI): OwnPart {
	return {
		id: "editor/settings",
		title: "transfer.settings",
		read: async () => ({
			settings: editor.getSettings(),
			theme: editor.getTheme(),
		}),
		async write(value) {
			const { settings, theme } = (value ?? {}) as Record<string, unknown>;
			if (theme === "light" || theme === "dark" || theme === "auto")
				editor.setTheme(theme);
			if (!settings || typeof settings !== "object") return;
			// Only what there is, and as what it is.
			const known = Object.keys(defaultSettings).flatMap((name) => {
				const next = (settings as Record<string, unknown>)[name];
				// The app it comes from may have more of them; "sans" stands in.
				if (name === "font") return isFontId(next) ? [[name, next]] : [];
				const choices = CHOICES[name as keyof Settings] ?? [true, false];
				return choices.includes(next) ? [[name, next]] : [];
			});
			editor.setSettings(Object.fromEntries(known) as Partial<Settings>);
		},
	};
}
