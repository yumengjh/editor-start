/** A shortcut written like "Mod-Shift-d", ready to be compared. */
interface Shortcut {
	mod: boolean;
	ctrl: boolean;
	meta: boolean;
	alt: boolean;
	shift: boolean;
	key: string;
}

function parse(text: string): Shortcut {
	// "-" itself can be the key: "Mod--".
	const parts = text.split(/-(?!$)/).map((part) => part.toLowerCase());
	const key = parts.pop() ?? "";
	const has = (...names: string[]) => names.some((n) => parts.includes(n));
	return {
		key,
		mod: has("mod"),
		ctrl: has("ctrl", "control"),
		meta: has("meta", "cmd"),
		alt: has("alt", "option"),
		shift: has("shift"),
	};
}

/**
 * Whether `event` is the shortcut, with exactly its modifiers. Letters and
 * digits are the keys they are on: with ⌥ or ⇧ they would type something else.
 */
export function matchesKey(text: string, event: KeyboardEvent, mac: boolean) {
	const { key, mod, ctrl, meta, alt, shift } = parse(text);
	if (
		event.ctrlKey !== (ctrl || (mod && !mac)) ||
		event.metaKey !== (meta || (mod && mac)) ||
		event.altKey !== alt ||
		event.shiftKey !== shift
	)
		return false;
	if (event.key.toLowerCase() === key) return true;
	if (/^[a-z]$/.test(key)) return event.code === `Key${key.toUpperCase()}`;
	return /^\d$/.test(key) && event.code === `Digit${key}`;
}

const NAMES: Record<string, string> = {
	arrowup: "↑",
	arrowdown: "↓",
	arrowleft: "←",
	arrowright: "→",
	enter: "↵",
	escape: "Esc",
	backspace: "⌫",
};

/** As it is written in the help. */
export function keyLabel(text: string, mac: boolean) {
	const { key, mod, ctrl, meta, alt, shift } = parse(text);
	return [
		mod && (mac ? "⌘" : "Ctrl"),
		ctrl && "Ctrl",
		meta && "⌘",
		alt && (mac ? "⌥" : "Alt"),
		shift && "⇧",
		NAMES[key] ?? key.charAt(0).toUpperCase() + key.slice(1),
	]
		.filter(Boolean)
		.join(" ");
}
