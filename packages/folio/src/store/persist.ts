import type { Block, ViewMode } from "../model/types";
import type { Settings } from "./store";

type Theme = "light" | "dark" | "auto";

export interface Storage {
	loadDoc(): Block[] | null;
	saveDoc(blocks: Block[]): boolean;
	loadSettings(): Partial<Settings>;
	saveSettings(settings: Settings): void;
	loadMode(): ViewMode | null;
	saveMode(mode: ViewMode): void;
	loadTheme(): Theme | null;
	saveTheme(theme: Theme): void;
}

function read<T>(key: string): T | null {
	try {
		const raw = window.localStorage.getItem(key);
		return raw ? (JSON.parse(raw) as T) : null;
	} catch {
		return null;
	}
}

function write(key: string, value: unknown): boolean {
	try {
		window.localStorage.setItem(key, JSON.stringify(value));
		return true;
	} catch {
		// Quota exceeded (large embedded images) or storage disabled.
		return false;
	}
}

const MODES = ["wysiwyg", "split", "source", "preview"];
const THEMES = ["light", "dark", "auto"];

/** localStorage persistence under `${prefix}:doc:v1`, `${prefix}:settings:v1`… */
export function createStorage(prefix: string): Storage {
	const k = (name: string) => `${prefix}:${name}:v1`;
	return {
		loadDoc() {
			const doc = read<{ blocks?: Block[] }>(k("doc"));
			return doc && Array.isArray(doc.blocks) ? doc.blocks : null;
		},
		saveDoc: (blocks) => write(k("doc"), { blocks, updatedAt: Date.now() }),
		loadSettings: () => read<Partial<Settings>>(k("settings")) ?? {},
		saveSettings: (settings) => void write(k("settings"), settings),
		loadMode() {
			const mode = read<string>(k("mode"));
			return mode && MODES.includes(mode) ? (mode as ViewMode) : null;
		},
		saveMode: (mode) => void write(k("mode"), mode),
		loadTheme() {
			const theme = read<string>(k("theme"));
			return theme && THEMES.includes(theme) ? (theme as Theme) : null;
		},
		saveTheme: (theme) => void write(k("theme"), theme),
	};
}
