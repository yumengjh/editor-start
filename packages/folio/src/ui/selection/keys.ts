/**
 * Key classification for a cross-block selection (docs/design/ime-spike.md,
 * recommendations 1 and 9).
 */
import type { ToggleMark } from "../../model/types";

/**
 * Keys an IME may report as keyCode 229 / "Process" without ever starting a
 * composition: modifiers (Windows IMEs switch Chinese/English with Shift),
 * Caps Lock, Esc, Tab, arrows and paging keys, F-keys, language keys.
 */
const NO_TEXT_CODE =
	/^(Shift|Control|Alt|Meta|OS|CapsLock|Escape|Tab|Arrow|Home$|End$|Page|F\d+$|Lang\d)/;

const MARK_KEYS: Record<string, ToggleMark> = {
	b: "bold",
	i: "italic",
	u: "underline",
	e: "code",
};

/** The mark that a format shortcut toggles. */
export function markOfKey(
	e: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">,
): ToggleMark | undefined {
	if (!(e.metaKey || e.ctrlKey) || e.altKey) return undefined;
	const key = e.key.toLowerCase();
	if (e.shiftKey) return key === "x" || key === "s" ? "strike" : undefined;
	return MARK_KEYS[key];
}

/** True for Cmd/Ctrl shortcuts; Ctrl+Alt is AltGr on Windows and types text. */
export function isShortcut(e: KeyboardEvent) {
	return e.metaKey || (e.ctrlKey && !e.altKey);
}

/**
 * The first key of an IME composition (or a dead key): delete the
 * selection at keydown, without preventDefault, so the composition starts in
 * a block that already has its final DOM.
 */
export function isImeKey(e: KeyboardEvent) {
	return (
		(e.keyCode === 229 || e.key === "Process" || e.key === "Dead") &&
		!isShortcut(e) &&
		!NO_TEXT_CODE.test(e.code)
	);
}

/** A key that types one character. */
export function isPrintable(e: KeyboardEvent) {
	return !isShortcut(e) && [...e.key].length === 1;
}

/**
 * Block-level shortcuts that would act on the start block only (duplicate,
 * todo toggle, heading and list conversion): ignored on a cross-block
 * selection.
 */
export function isBlockShortcut(e: KeyboardEvent) {
	const key = e.key.toLowerCase();
	if (key === "d" || key === "enter") return true;
	if (e.altKey && (/^[0-6]$/.test(e.key) || /^Digit[0-6]$/.test(e.code)))
		return true;
	return e.shiftKey && /^Digit[789]$/.test(e.code);
}
