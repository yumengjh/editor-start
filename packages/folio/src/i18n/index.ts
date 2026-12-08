import { en, type Messages } from "./en";
import { zh } from "./zh";

export type { Messages };
export { en, zh };

export type DeepPartial<T> = {
	[K in keyof T]?: T[K] extends string ? string : DeepPartial<T[K]>;
};

/** Look up a message by dotted key, e.g. `t("blocks.h1")`, with `{{name}}` interpolation. */
export type Translate = (
	key: string,
	vars?: Record<string, string | number>,
) => string;

/** Built-in locales. Register more with `registerLocale`. */
const locales: Record<string, Messages> = { en, zh };

export function registerLocale(name: string, messages: Messages) {
	locales[name.toLowerCase()] = messages;
}

/** "zh-CN" → zh, "en-US" → en; unknown locales fall back to English. */
export function resolveLocale(locale?: string): string {
	const l = (locale ?? "en").toLowerCase();
	if (locales[l]) return l;
	const base = l.split(/[-_]/)[0];
	return locales[base] ? base : "en";
}

function lookup(table: unknown, key: string): string | undefined {
	let node = table;
	for (const part of key.split(".")) {
		if (node === null || typeof node !== "object") return undefined;
		node = (node as Record<string, unknown>)[part];
	}
	return typeof node === "string" ? node : undefined;
}

const interpolate = (text: string, vars?: Record<string, string | number>) =>
	vars
		? text.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, name: string) =>
				name in vars ? String(vars[name]) : m,
			)
		: text;

export interface TranslatorOptions {
	locale?: string;
	/** Overrides merged over the locale's built-in table (any subset of keys). */
	messages?: DeepPartial<Messages> | Record<string, unknown>;
	/**
	 * Full control: called first for every key; return `undefined` to use the
	 * built-in text. Lets hosts plug in i18next, FormatJS, etc.
	 */
	translate?: (
		key: string,
		vars?: Record<string, string | number>,
	) => string | undefined;
}

/**
 * Build the translator used by the editor. Resolution order: `translate()`,
 * `messages`, the locale table, English, then the key itself (so custom
 * blocks can pass literal labels instead of keys).
 */
export function createTranslator(options: TranslatorOptions = {}): Translate {
	const table = locales[resolveLocale(options.locale)];
	return (key, vars) => {
		const custom = options.translate?.(key, vars);
		if (custom !== undefined) return custom;
		const text =
			lookup(options.messages, key) ??
			lookup(table, key) ??
			lookup(en, key) ??
			key;
		return interpolate(text, vars);
	};
}
