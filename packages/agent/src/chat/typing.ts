import { closes, isAddress, parse } from "./markdown";

/* ------------------------- what a key does, as data ---------------------- */

export interface Edit {
	/** What is there from here to there becomes `insert`. */
	from: number;
	to: number;
	insert: string;
	/** What is selected after it. */
	start: number;
	end: number;
}

const FENCE = /^\s*(`{3,}(?!.*`)|~{3,})/;
/** Its margin and quotes, its bullet, the room after that, and its box. */
const LEAD = /^(\s*(?:> ?)*)(?:([-*+]|\d{1,9}[.)])([ \t]+)(\[[ xX]\][ \t]+)?)?/;

const lineStart = (text: string, at: number) =>
	text.lastIndexOf("\n", at - 1) + 1;
const lineEnd = (text: string, at: number) => {
	const end = text.indexOf("\n", at);
	return end < 0 ? text.length : end;
};

/** Whether the caret is in code between fences; the last may be missing. */
export function isInFence(text: string, caret: number): boolean {
	let fence = "";
	for (const line of text.slice(0, caret).split("\n")) {
		if (!fence) fence = FENCE.exec(line)?.[1] ?? "";
		else if (closes(line, fence)) fence = "";
	}
	return Boolean(fence);
}

/** A caret instead of the selection, after what is put there. */
const put = (start: number, end: number, insert: string): Edit => ({
	from: start,
	to: end,
	insert,
	start: start + insert.length,
	end: start + insert.length,
});

/** Another line in code, as far in as the one before. */
export function newLineInCode(
	text: string,
	start: number,
	end: number,
): Edit | null {
	if (!isInFence(text, start)) return null;
	const line = text.slice(lineStart(text, start), start);
	return put(start, end, `\n${/^[ \t]*/.exec(line)?.[0] ?? ""}`);
}

/** Another item of the list, or of the quote; an empty one ends it. */
export function nextItem(
	text: string,
	start: number,
	end: number,
): Edit | null {
	const from = lineStart(text, start);
	const to = lineEnd(text, start);
	const line = text.slice(from, to);
	const match = LEAD.exec(line);
	if (!match) return null;
	const [all, lead, bullet, room, box] = match;
	if (!bullet && !lead.includes(">")) return null;
	// Before its words it is another line above it.
	if (start < from + all.length) return null;
	if (start === end && !line.slice(all.length).trim()) {
		const left = bullet && lead.includes(">") ? lead : "";
		return put(from, to, left);
	}
	if (!bullet) return put(start, end, `\n${lead}`);
	const next = bullet.replace(/\d+/, (number) => String(Number(number) + 1));
	return put(start, end, `\n${lead}${next}${room}${box ? "[ ] " : ""}`);
}

/** Further in, or back. Null: there is nothing to move, and Tab goes on. */
export function indent(
	text: string,
	start: number,
	end: number,
	back: boolean,
): Edit | null {
	const from = lineStart(text, start);
	const code = isInFence(text, start) && !FENCE.test(text.slice(from, start));
	if (code && !back && start === end) return put(start, end, "  ");
	const to = lineEnd(text, end);
	const lines = text.slice(from, to).split("\n");
	const item = LEAD.exec(lines[0]);
	if (!code && !item?.[2]) return null;
	// Under the words of the item before.
	const step = !code && /\d/.test(item?.[2] ?? "") ? "   " : "  ";
	const margin = new RegExp(`^(?:\\t| {1,${step.length}})`);
	let first = 0;
	const next = lines.map((line, i) => {
		const more = line.trim() ? step + line : line;
		const moved = back ? line.replace(margin, "") : more;
		if (!i) first = moved.length - line.length;
		return moved;
	});
	const insert = next.join("\n");
	const all = insert.length - (to - from);
	if (!all) return null;
	return {
		from,
		to,
		insert,
		start: Math.max(from, start + first),
		end: Math.max(from, end + all),
	};
}

const countAt = (text: string, char: string, atEnd: boolean) => {
	let count = 0;
	while (
		count < text.length &&
		text[atEnd ? text.length - 1 - count : count] === char
	)
		count++;
	return count;
};
/** One star of three is that of italics; of two, none is. */
const hasMark = (count: number, mark: string) =>
	mark === "*" ? count % 2 === 1 : count >= mark.length;

/** Around the selection, which stays selected. */
export function surround(
	text: string,
	start: number,
	end: number,
	opens: string,
	ends = opens,
): Edit {
	const inside = text.slice(start, end);
	return {
		from: start,
		to: end,
		insert: opens + inside + ends,
		start: start + opens.length,
		end: end + opens.length,
	};
}

/** Puts the marks there, or takes them away. */
export function toggleMark(
	text: string,
	start: number,
	end: number,
	mark: string,
): Edit {
	const [char] = mark;
	const { length } = mark;
	const inside = text.slice(start, end);
	const around = Math.min(
		countAt(text.slice(0, start), char, true),
		countAt(text.slice(end), char, false),
	);
	if (hasMark(around, mark))
		return {
			from: start - length,
			to: end + length,
			insert: inside,
			start: start - length,
			end: end - length,
		};
	const within = Math.min(
		countAt(inside, char, false),
		countAt(inside, char, true),
	);
	if (inside.length > 2 * length && hasMark(within, mark))
		return {
			from: start,
			to: end,
			insert: inside.slice(length, -length),
			start,
			end: end - 2 * length,
		};
	if (mark === "`" && inside.includes("\n"))
		return fenced(text, start, end, inside);
	// Marks beside a space mean nothing.
	const left = inside.length - inside.trimStart().length;
	const right = inside.length - inside.trimEnd().length;
	return inside.trim()
		? surround(text, start + left, end - right, mark)
		: surround(text, start, end, mark);
}

/** The words of a link, or its address: the caret goes to what is missing. */
export function makeLink(text: string, start: number, end: number): Edit {
	const inside = text.slice(start, end);
	const url = isUrl(inside);
	const insert = url ? `[](${inside.trim()})` : `[${inside}]()`;
	const caret = start + (url || !inside ? 1 : insert.length - 1);
	return { from: start, to: end, insert, start: caret, end: caret };
}

/** Code in lines of its own, between fences that are longer than any in it. */
function fenced(text: string, start: number, end: number, code: string): Edit {
	const longest = Math.max(
		0,
		...(code.match(/`+/g) ?? []).map((ticks) => ticks.length),
	);
	const fence = "`".repeat(Math.max(3, longest + 1));
	const before = start > lineStart(text, start) ? "\n" : "";
	const after = end < lineEnd(text, end) || end === text.length ? "\n" : "";
	return put(
		start,
		end,
		`${before}${fence}\n${code.replace(/\s+$/, "")}\n${fence}${after}`,
	);
}

const isUrl = (text: string) =>
	isAddress(text.trim()) && !/\s/.test(text.trim());

/** So a line looks only in code. */
const CODE_LINE = new RegExp(
	[
		String.raw`[;{}]\s*$`,
		String.raw`^\s*[}\])]+[;,)]*\s*$`,
		String.raw`\)\s*=>|=>\s*[{(]`,
		String.raw`^\s*(?:import|export|const|let|var|function|def|class|return|if|for|while|from|async|public|private|static|fn|func|package|use|pub|impl|struct|enum|type|interface|SELECT|INSERT|UPDATE|CREATE)\b.*[;:{(=]`,
		String.raw`^\s*<\/?[a-z][^>]*>`,
		String.raw`^\s*(?:\/\/|\/\*|#!|#include\b)`,
		String.raw`^\s*[\w.$[\]]+\s*[-+*/]?=\s*\S`,
		String.raw`^\s*[\w.]+\(.*\)\s*$`,
		String.raw`^\s*"[^"]*"\s*:`,
	]
		.map((one) => `(?:${one})`)
		.join("|"),
);

/** Three lines of it and more; in doubt it is text. */
export function isCode(text: string): boolean {
	const lines = text.split("\n").filter((line) => line.trim());
	if (lines.length < 3 || lines.some((line) => FENCE.test(line))) return false;
	let sure = 0;
	let further = 0;
	for (const line of lines) {
		if (CODE_LINE.test(line)) sure++;
		else if (/^(?: {2,}|\t)/.test(line) && !LEAD.exec(line)?.[2]) further++;
	}
	return sure >= lines.length * 0.4 && sure + further >= lines.length * 0.7;
}

/** What is pasted, where it should not just be put there as it is. */
export function pasteInto(
	text: string,
	start: number,
	end: number,
	pasted: string,
): Edit | null {
	if (isInFence(text, start)) return null;
	const inside = text.slice(start, end);
	if (inside.trim() && !inside.includes("\n") && isUrl(pasted)) {
		if (isUrl(inside)) return null;
		return put(start, end, `[${inside}](${pasted.trim()})`);
	}
	const code = pasted.replace(/\r\n?/g, "\n");
	return isCode(code) ? fenced(text, start, end, code) : null;
}

/* ------------------------------ how it looks ----------------------------- */

/** Whether it has marks that will look like something else once it is sent. */
export const showsAs = (text: string): boolean =>
	parse(text).some(
		({ block }) =>
			block.kind !== "text" ||
			block.inside.some(
				(part) =>
					typeof part !== "string" &&
					part.kind !== "break" &&
					// An address is one with or without this.
					!(part.kind === "link" && !part.label),
			),
	);

export interface Typed {
	text: string;
	look: "mark" | "code" | "link" | "command" | "mention" | null;
}

/** More than that is not looked at with every key. */
const MOST_TYPED = 10_000;

/** Code, strong or struck, in italics, a link, an address, a name. */
const INLINE =
	/(`{1,3})([^`]+)\1|(\*\*|~~)(?=\S)(.+?)\3|\*(?=[^\s*])([^*]+)\*|\[([^\][]+)\]\(([^\s()]*)\)|(https?:\/\/[^\s<>"'`，。；：！？、（）【】《》「」]+)|([@＠][^\s@＠，。；：！？、]+)/g;

/**
 * What is typed, in pieces that say what they are. Together they are the same
 * text, letter for letter: it lies behind the field.
 */
export function typedOf(
	text: string,
	/** The names that can be meant; without them, whatever looks like one. */
	mentions?: readonly string[],
): Typed[] {
	const pieces: Typed[] = [];
	const push = (piece: string, look: Typed["look"]) => {
		if (!piece) return;
		const last = pieces[pieces.length - 1];
		if (last?.look === look) last.text += piece;
		else pieces.push({ text: piece, look });
	};
	if (text.length > MOST_TYPED) {
		push(text, null);
		return pieces;
	}
	const known = mentions && [...mentions].sort((a, b) => b.length - a.length);

	const words = (line: string) => {
		let done = 0;
		for (const match of line.matchAll(INLINE)) {
			const from = match.index ?? 0;
			// It is in a name that was longer than it looked.
			if (from < done) continue;
			const [all, ticks, code, mark, marked, em, label, url, web, name] = match;
			let length = all.length;
			if (name) {
				if (/[a-z0-9._-]/i.test(line[from - 1] ?? "")) continue;
				if (known) {
					const rest = line.slice(from + 1);
					const meant = known.find((one) => one && rest.startsWith(one));
					if (!meant) continue;
					length = meant.length + 1;
				}
			}
			push(line.slice(done, from), null);
			done = from + length;
			if (ticks) {
				push(ticks, "mark");
				push(code, "code");
				push(ticks, "mark");
			} else if (mark || em) {
				push(mark ?? "*", "mark");
				words(marked ?? em);
				push(mark ?? "*", "mark");
			} else if (label) {
				push("[", "mark");
				push(label, "link");
				push(`](${url})`, "mark");
			} else push(line.slice(from, done), web ? "link" : "mention");
		}
		push(line.slice(done), null);
	};

	let fence = "";
	text.split("\n").forEach((line, i) => {
		if (i) push("\n", null);
		if (fence) {
			const over = closes(line, fence);
			push(line, over ? "mark" : "code");
			if (over) fence = "";
			return;
		}
		fence = FENCE.exec(line)?.[1] ?? "";
		if (fence) {
			push(line, "mark");
			return;
		}
		const command = i ? null : /^[/／][^\s/／]+(?=\s|$)/.exec(line);
		const lead = /^ {0,3}#{1,6}(?=\s)/.exec(line) ?? LEAD.exec(line);
		const start = (command ?? lead)?.[0] ?? "";
		push(start, command ? "command" : start.trim() ? "mark" : null);
		words(line.slice(start.length));
	});
	return pieces;
}

/** The same, to be drawn behind the field. */
export function drawTyped(
	text: string,
	mentions?: readonly string[],
): DocumentFragment {
	const all = document.createDocumentFragment();
	for (const piece of typedOf(text, mentions)) {
		if (!piece.look) {
			all.append(piece.text);
			continue;
		}
		const span = document.createElement("span");
		span.className = `ya-typed-${piece.look}`;
		span.textContent = piece.text;
		all.append(span);
	}
	return all;
}

/* -------------------------------- the field ------------------------------ */

const isApple = () => /mac|iphone|ipad/i.test(navigator.platform);

/** As if it was typed, for the browser to be able to undo it. */
function apply(field: HTMLTextAreaElement, edit: Edit) {
	const { value } = field;
	const { from, to, insert } = edit;
	if (from !== to || insert) {
		field.setSelectionRange(from, to);
		try {
			if (insert) document.execCommand("insertText", false, insert);
			else document.execCommand("delete");
		} catch {
			// Then as below.
		}
		if (field.value === value && value.slice(from, to) !== insert) {
			field.setRangeText(insert, from, to, "end");
			field.dispatchEvent(new Event("input", { bubbles: true }));
		}
	}
	field.setSelectionRange(edit.start, edit.end);
}

/**
 * Markdown is easier to type: lists go on, marks come in twos, and what is
 * pasted is what it was. Add it before other listeners for keys: one that is
 * used here does not get to them.
 */
export function attachTyping(
	field: HTMLTextAreaElement,
	onChange: () => void,
): () => void {
	/** It is this that changes the field. */
	let busy = false;
	const now = () => {
		const { value, selectionStart, selectionEnd } = field;
		return [value, selectionStart, selectionEnd] as const;
	};
	const use = (event: Event, edit: Edit | null) => {
		if (!edit) return;
		event.preventDefault();
		event.stopImmediatePropagation();
		busy = true;
		try {
			apply(field, edit);
		} finally {
			busy = false;
		}
		onChange();
	};
	const canType = () => !field.readOnly && !field.disabled;

	const onKey = (event: KeyboardEvent) => {
		// An input method closes its list with the same keys.
		if (event.isComposing || event.keyCode === 229 || !canType()) return;
		const { key, altKey, shiftKey, metaKey, ctrlKey } = event;
		if (altKey) return;
		if (metaKey || ctrlKey) {
			// On a Mac, Ctrl with these moves the caret.
			const right = isApple() ? metaKey && !ctrlKey : ctrlKey && !metaKey;
			if (!right || shiftKey) return;
			const letter = key.toLowerCase();
			if (letter === "b") use(event, toggleMark(...now(), "**"));
			else if (letter === "i") use(event, toggleMark(...now(), "*"));
			else if (letter === "e") use(event, toggleMark(...now(), "`"));
			else if (letter === "k") use(event, makeLink(...now()));
			return;
		}
		// Commands or places are chosen with them.
		if (field.getAttribute("aria-expanded") === "true") return;
		if (key === "Enter")
			use(
				event,
				newLineInCode(...now()) ?? (shiftKey ? nextItem(...now()) : null),
			);
		else if (key === "Tab") use(event, indent(...now(), shiftKey));
	};

	/** Not a key: on a phone there is none that says what it types. */
	const onInput = (event: InputEvent) => {
		if (busy || event.isComposing || event.inputType !== "insertText") return;
		const { data } = event;
		if (data !== "`" && data !== "*" && data !== "(") return;
		const [value, start, end] = now();
		if (!canType() || !value.slice(start, end).trim()) return;
		use(event, surround(value, start, end, data, data === "(" ? ")" : data));
	};

	const onPaste = (event: ClipboardEvent) => {
		const { clipboardData } = event;
		if (!clipboardData || clipboardData.files.length || !canType()) return;
		use(event, pasteInto(...now(), clipboardData.getData("text/plain")));
	};

	field.addEventListener("keydown", onKey);
	field.addEventListener("beforeinput", onInput);
	field.addEventListener("paste", onPaste);
	return () => {
		field.removeEventListener("keydown", onKey);
		field.removeEventListener("beforeinput", onInput);
		field.removeEventListener("paste", onPaste);
	};
}
