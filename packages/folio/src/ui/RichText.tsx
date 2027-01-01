import {
	type ClipboardEvent,
	type KeyboardEvent,
	memo,
	useCallback,
	useEffect,
	useImperativeHandle,
	useLayoutEffect,
	useRef,
} from "react";
import {
	blocksToRuns,
	type PastePayload,
	readClipboard,
	textPayload,
} from "../dom/paste";
import { scrollRoom } from "../dom/scrollRoom";
import {
	getAnchorFocus,
	getOffsets,
	isOutside,
	lineEdge,
	type Offsets,
	offsetFromPoint,
	placeCaretAtX,
	setAnchorFocus,
	setOffsets,
	stepBack,
	stepOut,
} from "../dom/selection";
import {
	deleteRange,
	domToRuns,
	editableHtml,
	insertRuns,
	insertText,
	lengthOf,
	linkAt,
	marksAt,
	marksEqual,
	PIECE_TAG,
	pieceBeside,
	rangeHasMark,
	runsEqual,
	setMark,
	setStyleMark,
	sliceRuns,
	textBesidePieces,
	textOf,
	toggleMark,
	typingMarksAt,
} from "../model/inline";
import { pieceOf, readPiece } from "../model/pieces";
import { createBlock } from "../model/schema";
import { textStyle } from "../model/textStyles";
import {
	type FocusPosition,
	type MarkKey,
	type Marks,
	type Run,
	STYLE_MARKS,
	type StyleMark,
	type ToggleMark,
} from "../model/types";
import { writeBlocksToClipboard } from "../store/commands";
import { useRuntime } from "./context";
import {
	definePieceElement,
	handleOf,
	type PieceElement,
	pieceAtCaret,
	placePiece,
	stepAside,
} from "./pieces";
import {
	applySelectionMarks,
	hasTextSelection,
	selectionState,
	setSelectionMark,
	toggleSelectionMark,
} from "./selection/commands";
import { markOfKey } from "./selection/keys";

export interface RichApi {
	el: HTMLDivElement;
	runs(): Run[];
	offsets(): Offsets | null;
	/** Replace the content and selection, notifying `onChange`. */
	apply(runs: Run[], start: number, end?: number): void;
}

export interface RichTextHandle {
	focus(position: FocusPosition): void;
	el(): HTMLDivElement | null;
}

/**
 * What the toolbars and the cross-block selection drive. While a cross-block
 * text selection is active, the formatting methods and `state()` act on the
 * whole range (focus stays in the range's start block).
 */
export interface RichController {
	readOnly: boolean;
	/** Format chosen at the caret for the text typed next. */
	readonly pending: Marks | null;
	toggle(key: ToggleMark): void;
	setLink(href: string | null): void;
	/**
	 * Set the inline marks of the selection in one undo step: `null` clears
	 * every mark (including links), otherwise bold / italic / strike / code
	 * become exactly as given (format painter).
	 */
	applyMarks(marks: Marks | null): void;
	/** Set (or with `undefined`, remove) text color, background or font size on the selection. */
	setStyle(key: StyleMark, value: string | undefined): void;
	state(): {
		marks: Partial<Record<MarkKey, boolean>>;
		/** Color / background / size at the selection start. */
		style: Partial<Record<StyleMark, string>>;
		link?: string;
		collapsed: boolean;
	};
	/**
	 * Show `runs` and put the caret at `caret` now, without notifying
	 * `onChange`: the caller commits the same array, so the next render with
	 * it does not repaint (a cross-block deletion right before an IME
	 * composition starts in this block).
	 */
	replace(runs: Run[], caret: number): void;
	/** Insert text at the selection with the typing marks, like typing it. */
	insertText(text: string): void;
	/** Open the piece beside the caret, or a new one: see `FolioAPI.openPiece`. */
	openPiece(key: string): boolean;
	/** Paste clipboard content at the selection. */
	paste(payload: PastePayload): void;
}

/** Lets the floating toolbar reach the editable that owns the selection. */
export const richControllers = new WeakMap<HTMLElement, RichController>();

export interface ChangeInfo {
	caret: number;
	inputType?: string;
	data?: string | null;
	/** One step to undo, whatever was typed right before. */
	step?: boolean;
}

interface RichTextProps {
	value: Run[];
	/** Without any text: the size of what is typed first. */
	startSize?: string;
	onChange(runs: Run[], info: ChangeInfo): void;
	onKeyDown?(e: KeyboardEvent<HTMLDivElement>, api: RichApi): void;
	/** Enter pressed without modifiers (also mobile "insertParagraph"). */
	onEnter?(api: RichApi): void;
	/**
	 * Backspace at the start (-1) or Delete at the end (1), reported by a
	 * keyboard that sends no usable key event (Android). Return true if handled.
	 */
	onDeleteOut?(dir: -1 | 1): boolean;
	onPaste?(payload: PastePayload, api: RichApi): boolean;
	onFocus?(): void;
	onBlur?(): void;
	readOnly?: boolean;
	placeholder?: string;
	className?: string;
	/** Shift+Enter inserts a line break. */
	multiline?: boolean;
	handle?: React.Ref<RichTextHandle>;
	ariaLabel?: string;
	role?: string;
	ariaLevel?: number;
}

const INLINE_SHORTCUTS: Array<{
	re: RegExp;
	mark: ToggleMark;
	delim: number;
}> = [
	{ re: /(?:^|[^`])`([^`]+)`$/, mark: "code", delim: 1 },
	{ re: /\*\*([^*\s](?:[^*]*[^*\s])?)\*\*$/, mark: "bold", delim: 2 },
	{ re: /__([^_\s](?:[^_]*[^_\s])?)__$/, mark: "bold", delim: 2 },
	{ re: /~~([^~\s](?:[^~]*[^~\s])?)~~$/, mark: "strike", delim: 2 },
	{ re: /(?:^|[^*\w])\*([^*\s](?:[^*]*[^*\s])?)\*$/, mark: "italic", delim: 1 },
	{ re: /(?:^|[^_\w])_([^_\s](?:[^_]*[^_\s])?)_$/, mark: "italic", delim: 1 },
];

/** Characters that open the block menu or complete a Markdown shortcut. */
const TRIGGERS = "/ -*_~`";

/** What was typed ends the Markdown of a piece: where that begins, and what it is. */
function pieceTyped(runs: Run[], caret: number) {
	const text = textBesidePieces(runs).slice(0, caret);
	const line = text.lastIndexOf("\n") + 1;
	for (let at = line; at < caret; at++) {
		if (text[at - 1] === "\\") continue;
		const found = readPiece(text, at);
		if (found?.end === caret && !rangeHasMark(runs, at, caret, "code"))
			return { ...found, at };
	}
	return null;
}

/** Keys that take the caret elsewhere, or end the line. */
const LEAVES = /^(Arrow|Home|End|Page|Enter|Tab|Escape)/;

/** How many units the letter before `offset` has: an emoji can have several. */
function lastLetter(runs: Run[], offset: number): number {
	const text = textOf(runs).slice(Math.max(0, offset - 32), offset);
	return lettersOf(text).pop()?.length ?? 1;
}

const lettersOf = (text: string) =>
	typeof Intl.Segmenter === "function"
		? Array.from(
				new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(
					text,
				),
				({ segment }) => segment,
			)
		: Array.from(text);

/** One letter further. */
function charBeside(text: string, offset: number, dir: -1 | 1) {
	const letters = lettersOf(
		dir < 0
			? text.slice(Math.max(0, offset - 32), offset)
			: text.slice(offset, offset + 32),
	);
	return (
		offset + dir * (letters[dir < 0 ? letters.length - 1 : 0]?.length ?? 0)
	);
}

/** Marks implied by the DOM ancestors of the caret's text node. */
function domMarksAt(root: HTMLElement): Marks | null {
	const sel = window.getSelection();
	const node = sel?.anchorNode;
	if (!node || node.nodeType !== Node.TEXT_NODE || !root.contains(node))
		return null;
	const marks: Marks = {};
	let el = node.parentElement;
	while (el && el !== root) {
		const tag = el.tagName;
		if (tag === "STRONG" || tag === "B") marks.bold = true;
		if (tag === "EM" || tag === "I") marks.italic = true;
		if (tag === "S" || tag === "DEL") marks.strike = true;
		if (tag === "U" || tag === "INS") marks.underline = true;
		if (tag === "CODE") marks.code = true;
		if (tag === "A") marks.link = el.getAttribute("href") ?? undefined;
		el = el.parentElement;
	}
	return marks;
}

function RichTextImpl(props: RichTextProps) {
	const runtime = useRuntime();
	const ref = useRef<HTMLDivElement>(null);
	const lastRuns = useRef<Run[] | null>(null);
	const composing = useRef(false);
	/**
	 * A composition ended but the browser may not have written the committed
	 * text yet (WebKit fires compositionend first): read the DOM on the next
	 * input, keydown, compositionstart, pointer press, new value or task.
	 */
	const pendingCommit = useRef(false);
	/** Block text and selection when the composition started. */
	const compStart = useRef<{
		pre: string;
		from: number;
		to: number;
		/** Format chosen for the text about to be typed. */
		marks: Marks | null;
	} | null>(null);
	const pendingMarks = useRef<Marks | null>(null);
	const propsRef = useRef(props);
	propsRef.current = props;
	/** The marks for text typed at the caret, unless others were chosen. */
	const marksToType = useCallback((runs: Run[], offset: number) => {
		const size = propsRef.current.startSize;
		return size && !lengthOf(runs) ? { size } : typingMarksAt(runs, offset);
	}, []);

	const render = useCallback((runs: Run[]) => {
		const el = ref.current;
		if (!el) return;
		definePieceElement();
		el.innerHTML = editableHtml(runs);
		el.toggleAttribute("data-empty", lengthOf(runs) === 0);
	}, []);

	const emit = useCallback((runs: Run[], info: ChangeInfo) => {
		lastRuns.current = runs;
		ref.current?.toggleAttribute("data-empty", lengthOf(runs) === 0);
		propsRef.current.onChange(runs, info);
	}, []);

	const api = useCallback((): RichApi => {
		const el = ref.current as HTMLDivElement;
		return {
			el,
			runs: () => lastRuns.current ?? propsRef.current.value,
			offsets: () => getOffsets(el),
			apply(runs, start, end = start) {
				render(runs);
				if (document.activeElement === el) setOffsets(el, start, end);
				emit(runs, { caret: end });
			},
		};
	}, [emit, render]);

	/** Another text, as one step to undo whatever was typed right before. */
	const stepTo = useCallback(
		(runs: Run[], caret: number) => {
			const el = ref.current;
			if (!el) return;
			render(runs);
			if (document.activeElement === el) setOffsets(el, caret);
			emit(runs, { caret, step: true });
		},
		[emit, render],
	);

	/** Read the DOM back into runs after a native edit. */
	const sync = useCallback(
		(inputType?: string, data?: string | null) => {
			const el = ref.current;
			if (!el || composing.current) return;
			const runs = domToRuns(el);
			const sel = getOffsets(el);
			const html = editableHtml(runs);
			if (el.innerHTML !== html) {
				render(runs);
				if (sel) setOffsets(el, sel.start, sel.end);
			}
			if (lastRuns.current && runsEqual(runs, lastRuns.current)) return;
			const caret = sel?.end ?? lengthOf(runs);
			const typed = inputType === "insertText" && data && sel?.start === caret;
			const piece = typed ? pieceTyped(runs, caret) : null;
			if (piece) {
				const { at, text, end } = piece;
				const marks = {
					...sliceRuns(runs, at, end)[0]?.marks,
					[piece.piece.key]: true,
				};
				const next = insertRuns(deleteRange(runs, at, end), at, [
					{ text, marks },
				]);
				const after = lengthOf(next) - (lengthOf(runs) - end);
				// Undoing brings back what was typed.
				emit(runs, { caret });
				render(next);
				setOffsets(el, after);
				emit(next, { caret: after, step: true });
				return;
			}
			// Inline Markdown: **bold**, *italic*, `code`, ~~strike~~
			if (
				inputType === "insertText" &&
				data &&
				/[*_~`]/.test(data) &&
				sel &&
				sel.start === sel.end
			) {
				const before = textBesidePieces(runs).slice(0, caret);
				for (const { re, mark, delim } of INLINE_SHORTCUTS) {
					const m = before.match(re);
					if (!m) continue;
					const inner = m[1];
					const start = caret - inner.length - delim * 2;
					if (rangeHasMark(runs, start, caret, "code") && mark !== "code")
						continue;
					let next = deleteRange(runs, caret - delim, caret);
					next = deleteRange(next, start, start + delim);
					next = setMark(next, start, start + inner.length, mark, true);
					render(next);
					setOffsets(el, start + inner.length);
					pendingMarks.current = {};
					if (mark === "code") stepOut(el);
					emit(next, { caret: start + inner.length, inputType, data });
					return;
				}
			}
			emit(runs, { caret, inputType, data });
		},
		[emit, render],
	);

	/** Read an ended composition's text into the model (see `pendingCommit`). */
	const flushComposition = useCallback(() => {
		if (!pendingCommit.current) return;
		pendingCommit.current = false;
		const start = compStart.current;
		compStart.current = null;
		const el = ref.current;
		if (!el) return;
		const external = propsRef.current.value;
		const base = lastRuns.current;
		if (!start || !base || external === base || runsEqual(external, base)) {
			// Phone keyboards compose nearly everything: a trailing "/", space or
			// Markdown mark triggers what it does when typed.
			const typed = textOf(domToRuns(el));
			const at = getOffsets(el)?.end ?? typed.length;
			const last = typed[at - 1] ?? "";
			const grew = start && typed.length > start.pre.length;
			if (start?.marks && at > start.from) {
				let next = domToRuns(el);
				// Code last: applying it strips the other marks.
				for (const key of [
					...STYLE_MARKS,
					"bold",
					"italic",
					"underline",
					"strike",
					"code",
				] as const)
					next = setMark(
						next,
						start.from,
						at,
						key,
						start.marks[key] || undefined,
					);
				render(next);
				if (document.activeElement === el) setOffsets(el, at);
			}
			if (grew && (TRIGGERS.includes(last) || pieceTyped(domToRuns(el), at)))
				sync("insertText", last);
			else sync("insertCompositionText");
			return;
		}
		// The value changed during the composition: insert the composed text
		// (what the DOM gained between the old head and tail) into it.
		const dom = textOf(domToRuns(el));
		const head = start.pre.slice(0, start.from);
		const tail = start.pre.slice(start.to);
		const composed =
			dom.length >= head.length + tail.length &&
			dom.startsWith(head) &&
			dom.endsWith(tail)
				? dom.slice(head.length, dom.length - tail.length)
				: "";
		const at = Math.min(start.from, lengthOf(external));
		const next = composed
			? insertText(external, at, composed, marksToType(external, at))
			: external;
		render(next);
		if (document.activeElement === el) setOffsets(el, at + composed.length);
		if (next === external) lastRuns.current = external;
		else
			emit(next, {
				caret: at + composed.length,
				inputType: "insertCompositionText",
				data: composed,
			});
	}, [emit, render, sync, marksToType]);

	// Sync external value changes into the DOM. Never while composing:
	// repainting the composing block restarts the composition. The new value
	// is merged when the composition's text is read (flushComposition).
	useLayoutEffect(() => {
		const el = ref.current;
		if (!el) return;
		const value = props.value;
		if (lastRuns.current === value) return;
		if (composing.current) return;
		if (pendingCommit.current) {
			flushComposition();
			return;
		}
		if (lastRuns.current && runsEqual(lastRuns.current, value)) {
			lastRuns.current = value;
			return;
		}
		const focused = document.activeElement === el;
		const sel = focused ? getOffsets(el) : null;
		lastRuns.current = value;
		render(value);
		if (sel) {
			const len = lengthOf(value);
			setOffsets(el, Math.min(sel.start, len), Math.min(sel.end, len));
		}
	}, [props.value, render, flushComposition]);

	const toggle = useCallback(
		(key: ToggleMark) => {
			if (hasTextSelection(runtime.store)) {
				toggleSelectionMark(runtime.store, key);
				return;
			}
			const el = ref.current;
			if (!el) return;
			const sel = getOffsets(el);
			const runs = lastRuns.current ?? [];
			if (!sel) return;
			if (sel.start === sel.end) {
				const base = pendingMarks.current ?? marksToType(runs, sel.start) ?? {};
				const next = { ...base };
				if (next[key]) delete next[key];
				else next[key] = true;
				pendingMarks.current = next;
				return;
			}
			api().apply(
				toggleMark(runs, sel.start, sel.end, key),
				sel.start,
				sel.end,
			);
		},
		[api, runtime, marksToType],
	);

	const setLink = useCallback(
		(href: string | null) => {
			if (hasTextSelection(runtime.store)) {
				setSelectionMark(runtime.store, "link", href || undefined);
				return;
			}
			const el = ref.current;
			if (!el) return;
			const sel = getOffsets(el);
			if (!sel || sel.start === sel.end) return;
			const runs = lastRuns.current ?? [];
			api().apply(
				setMark(runs, sel.start, sel.end, "link", href || undefined),
				sel.start,
				sel.end,
			);
		},
		[api, runtime],
	);

	const applyMarks = useCallback(
		(marks: Marks | null) => {
			if (hasTextSelection(runtime.store)) {
				applySelectionMarks(runtime.store, marks);
				return;
			}
			const el = ref.current;
			if (!el) return;
			const sel = getOffsets(el);
			if (!sel) return;
			if (sel.start === sel.end) {
				const { link: _link, ...rest } = marks ?? {};
				pendingMarks.current = rest;
				return;
			}
			let next = lastRuns.current ?? [];
			const keys = ["bold", "italic", "underline", "strike", "code"] as const;
			if (!marks) {
				for (const key of [...keys, ...STYLE_MARKS, "link"] as const)
					next = setMark(next, sel.start, sel.end, key, undefined);
			} else {
				// Code last: applying it strips the other marks.
				for (const key of [...STYLE_MARKS, ...keys])
					next = setMark(
						next,
						sel.start,
						sel.end,
						key,
						marks[key] || undefined,
					);
			}
			api().apply(next, sel.start, sel.end);
		},
		[api, runtime],
	);

	const setStyle = useCallback(
		(key: StyleMark, value: string | undefined) => {
			if (hasTextSelection(runtime.store)) {
				setSelectionMark(runtime.store, key, value);
				return;
			}
			const el = ref.current;
			if (!el) return;
			const sel = getOffsets(el);
			if (!sel) return;
			const runs = lastRuns.current ?? [];
			// A heading is as heavy as one wants it, all of it: no need to select it.
			const block = el.closest<HTMLElement>("[data-block-id]")?.dataset.blockId;
			if (
				key === "weight" &&
				sel.start === sel.end &&
				lengthOf(runs) &&
				block &&
				runtime.store.get(block)?.type === "heading"
			) {
				const next = setStyleMark(runs, 0, lengthOf(runs), key, value);
				api().apply(next, sel.start, sel.end);
				return;
			}
			if (sel.start === sel.end) {
				const base = {
					...(pendingMarks.current ?? marksToType(runs, sel.start) ?? {}),
				};
				const chosen =
					value && (textStyle(key)?.merge?.(base[key], value) ?? value);
				if (chosen) base[key] = chosen;
				else delete base[key];
				if (key === "weight" && chosen) delete base.bold;
				pendingMarks.current = base;
				return;
			}
			api().apply(
				setStyleMark(runs, sel.start, sel.end, key, value),
				sel.start,
				sel.end,
			);
		},
		[api, runtime, marksToType],
	);

	/** Paste clipboard content at the selection (also used after a cross-block deletion). */
	const pastePayload = useCallback(
		(payload: PastePayload) => {
			const a = api();
			const props = propsRef.current;
			if (props.onPaste?.(payload, a)) return;
			const sel = a.offsets();
			if (!sel) return;
			const runs = a.runs();
			if (payload.kind === "text") {
				let text = payload.text;
				if (!props.multiline) text = text.replace(/\n+/g, " ");
				// Pasting a URL over a selection turns it into a link.
				if (sel.start !== sel.end && /^https?:\/\/\S+$/.test(text.trim())) {
					a.apply(
						setMark(runs, sel.start, sel.end, "link", text.trim()),
						sel.start,
						sel.end,
					);
					return;
				}
				const next = insertText(
					deleteRange(runs, sel.start, sel.end),
					sel.start,
					text,
					marksToType(runs, sel.start),
				);
				a.apply(next, sel.start + text.length);
				return;
			}
			if (payload.kind === "blocks") {
				const inserted = blocksToRuns(
					payload.plain ?? payload.blocks,
					props.multiline ? "\n" : " ",
				);
				const next = insertRuns(
					deleteRange(runs, sel.start, sel.end),
					sel.start,
					inserted,
				);
				a.apply(next, sel.start + lengthOf(inserted));
			}
		},
		[api, marksToType],
	);

	/** What a plugin opens for a piece in here. */
	const open = useCallback(
		(piece: PieceElement, wrote: boolean) => {
			const el = ref.current;
			const own = runtime.extras.pieces.get(piece.dataset.piece ?? "");
			if (!el || !own?.open) return false;
			const host = {
				el,
				runs: () => lastRuns.current ?? propsRef.current.value,
				step: stepTo,
			};
			own.open(runtime.api, handleOf(host, piece, wrote));
			return true;
		},
		[runtime, stepTo],
	);

	const openPiece = useCallback(
		(key: string) => {
			const el = ref.current;
			if (!el || propsRef.current.readOnly || !runtime.extras.pieces.has(key))
				return false;
			flushComposition();
			const runs = lastRuns.current ?? propsRef.current.value;
			const sel = getOffsets(el);
			if (!sel) return false;
			const beside = pieceAtCaret(el, runs, key);
			if (beside) return open(beside, true);
			const text = textOf(sliceRuns(runs, sel.start, sel.end));
			const source = text.replace(/\s+/g, " ").trim();
			if (!source) return open(placePiece(el, key, sel.end), true);
			const marks = {
				...typingMarksAt(runs, sel.start),
				[key]: true,
			};
			const from = sel.start + text.length - text.trimStart().length;
			const next = insertRuns(
				deleteRange(runs, from, from + text.trim().length),
				from,
				[{ text: source, marks }],
			);
			render(next);
			setOffsets(el, from + source.length);
			emit(next, { caret: from + source.length, step: true });
			const made = pieceAtCaret(el, next, key);
			return Boolean(made && open(made, true));
		},
		[emit, flushComposition, open, render, runtime],
	);

	// Native listeners: beforeinput gives us inputType + preventDefault.
	useEffect(() => {
		const el = ref.current;
		if (!el) return;
		richControllers.set(el, {
			get readOnly() {
				return Boolean(propsRef.current.readOnly);
			},
			get pending() {
				return pendingMarks.current;
			},
			toggle,
			setLink,
			applyMarks,
			setStyle,
			replace(runs, caret) {
				pendingMarks.current = null;
				lastRuns.current = runs;
				if (el.innerHTML !== editableHtml(runs)) render(runs);
				else el.toggleAttribute("data-empty", lengthOf(runs) === 0);
				if (document.activeElement !== el) el.focus({ preventScroll: true });
				setOffsets(el, Math.min(caret, lengthOf(runs)));
			},
			insertText(text) {
				const sel = getOffsets(el);
				if (!sel || !text) return;
				const runs = lastRuns.current ?? [];
				const marks =
					pendingMarks.current ??
					(sel.start === sel.end
						? marksToType(runs, sel.start)
						: marksAt(runs, sel.start + 1));
				pendingMarks.current = null;
				api().apply(
					insertText(
						deleteRange(runs, sel.start, sel.end),
						sel.start,
						text,
						marks,
					),
					sel.start + text.length,
				);
			},
			openPiece,
			paste: pastePayload,
			state() {
				const cross = selectionState(runtime.store);
				if (cross) return cross;
				const sel = getOffsets(el);
				const runs = lastRuns.current ?? [];
				const s = sel?.start ?? 0;
				const e = sel?.end ?? 0;
				const marks: Partial<Record<MarkKey, boolean>> = {};
				for (const key of [
					"bold",
					"italic",
					"underline",
					"strike",
					"code",
				] as const) {
					marks[key] =
						s === e && pendingMarks.current
							? Boolean(pendingMarks.current[key])
							: rangeHasMark(runs, s, e, key);
				}
				const at =
					(e > s
						? sliceRuns(runs, s, e)[0]?.marks
						: lengthOf(runs)
							? marksAt(runs, s)
							: marksToType(runs, s)) ?? {};
				const style: Partial<Record<StyleMark, string>> = {};
				for (const key of STYLE_MARKS) {
					const value = (pendingMarks.current ?? at)[key];
					if (value) style[key] = value;
				}
				return { marks, style, link: linkAt(runs, s, e), collapsed: s === e };
			},
		});

		const onBeforeInput = (e: InputEvent) => {
			if (propsRef.current.readOnly) return;
			// Phone keyboards end a line while the last word is still composing,
			// or right after: read that word first.
			const breaks =
				e.inputType === "insertParagraph" ||
				e.inputType === "insertLineBreak" ||
				(e.data === "\n" && e.cancelable);
			if (breaks && composing.current) {
				composing.current = false;
				pendingCommit.current = true;
			}
			if (!composing.current) flushComposition();
			const runs = lastRuns.current ?? [];
			if (
				!composing.current &&
				e.inputType.startsWith("delete") &&
				isOutside(el)
			) {
				stepBack(el);
				const sel = getOffsets(el);
				if (
					e.cancelable &&
					e.inputType === "deleteContentBackward" &&
					sel?.start === sel?.end &&
					sel?.start
				) {
					// It would take away the place, and nothing of the text.
					e.preventDefault();
					pendingMarks.current = null;
					const from = sel.start - lastLetter(runs, sel.start);
					api().apply(deleteRange(runs, from, sel.start), from);
					return;
				}
			}
			if (breaks && e.data === "\n" && propsRef.current.onEnter) {
				e.preventDefault();
				propsRef.current.onEnter(api());
				return;
			}
			if (/^delete.*(Backward|Forward)$/.test(e.inputType)) {
				const dir = e.inputType.endsWith("Backward") ? -1 : 1;
				const sel = getOffsets(el);
				// As a whole; some browsers do nothing here in one of the directions.
				const piece =
					sel?.start === sel?.end &&
					!composing.current &&
					e.cancelable &&
					pieceBeside(runs, sel?.start ?? -1, dir);
				if (piece) {
					e.preventDefault();
					pendingMarks.current = null;
					stepTo(deleteRange(runs, piece.start, piece.end), piece.start);
					return;
				}
				if (
					sel &&
					sel.start === sel.end &&
					sel.start === (dir < 0 ? 0 : lengthOf(runs)) &&
					!composing.current &&
					propsRef.current.onDeleteOut?.(dir)
				) {
					e.preventDefault();
					return;
				}
			}
			switch (e.inputType) {
				case "historyUndo":
				case "historyRedo":
					e.preventDefault();
					return;
				case "formatBold":
				case "formatItalic":
				case "formatUnderline":
				case "formatStrikeThrough": {
					e.preventDefault();
					toggle(
						e.inputType === "formatBold"
							? "bold"
							: e.inputType === "formatItalic"
								? "italic"
								: e.inputType === "formatUnderline"
									? "underline"
									: "strike",
					);
					return;
				}
				case "insertParagraph": {
					e.preventDefault();
					propsRef.current.onEnter?.(api());
					return;
				}
				case "insertLineBreak": {
					e.preventDefault();
					if (!propsRef.current.multiline) return;
					const sel = getOffsets(el);
					if (!sel) return;
					const marks = marksToType(runs, sel.start);
					api().apply(
						insertText(
							deleteRange(runs, sel.start, sel.end),
							sel.start,
							"\n",
							marks,
						),
						sel.start + 1,
					);
					return;
				}
				case "insertFromPaste": {
					// Only without a paste event: some phone keyboards and WebViews.
					const payload = e.dataTransfer
						? readClipboard(e.dataTransfer, runtime.store.readPasted)
						: textPayload(e.data ?? "", runtime.store.readPasted);
					if (!payload) return;
					e.preventDefault();
					pastePayload(payload);
					return;
				}
				case "insertText": {
					if (e.isComposing || composing.current || !e.data) return;
					// Phone keyboards insert from their own clipboard as typed text.
					if (/\n[^\n]/.test(e.data)) {
						const payload = textPayload(e.data, runtime.store.readPasted);
						if (!payload) return;
						e.preventDefault();
						pastePayload(payload);
						return;
					}
					const sel = getOffsets(el);
					if (!sel) return;
					const wanted =
						pendingMarks.current ??
						(sel.start === sel.end
							? marksToType(runs, sel.start)
							: marksAt(runs, sel.start + 1));
					const actual = domMarksAt(el);
					if (sel.start === sel.end && actual && marksEqual(actual, wanted))
						return; // native fast path
					e.preventDefault();
					pendingMarks.current = null;
					const next = insertText(
						deleteRange(runs, sel.start, sel.end),
						sel.start,
						e.data,
						wanted,
					);
					const caret = sel.start + e.data.length;
					render(next);
					setOffsets(el, caret);
					// Re-read through sync() so inline shortcuts apply here too.
					lastRuns.current = runs;
					sync("insertText", e.data);
					return;
				}
				default:
					pendingMarks.current = null;
			}
		};

		const onCompositionStart = () => {
			flushComposition();
			composing.current = true;
			const sel = getOffsets(el);
			const pre = textOf(domToRuns(el));
			compStart.current = {
				pre,
				from: sel?.start ?? pre.length,
				to: sel?.end ?? pre.length,
				marks:
					pendingMarks.current ??
					// The browser gives the text the marks of what is next to it.
					(pre ? null : (marksToType([], 0) ?? null)),
			};
		};
		let timer = 0;
		const onCompositionEnd = () => {
			composing.current = false;
			pendingCommit.current = true;
			window.clearTimeout(timer);
			timer = window.setTimeout(flushComposition, 0);
		};
		// The model is only updated after a composition, but the composing text
		// is already in the DOM: hide the placeholder as soon as there is any.
		const onDomInput = () => {
			el.toggleAttribute("data-empty", !el.textContent);
		};
		el.addEventListener("input", onDomInput);
		el.addEventListener("beforeinput", onBeforeInput);
		el.addEventListener("compositionstart", onCompositionStart);
		el.addEventListener("compositionend", onCompositionEnd);
		el.addEventListener("pointerdown", flushComposition);
		const onPress = () => {
			if (composing.current || !isOutside(el)) return;
			stepBack(el);
			pendingMarks.current = null;
		};
		el.addEventListener("pointerdown", onPress);
		const pieceOfEvent = (e: Event) =>
			e.target instanceof Element && !propsRef.current.readOnly
				? e.target.closest<PieceElement>(PIECE_TAG)
				: null;
		let touch = false;
		const onPointer = (e: PointerEvent) => {
			touch = e.pointerType === "touch";
		};
		// A tap is for the piece: the keyboard would come up for the text first.
		const onMouse = (e: MouseEvent) => {
			const piece = pieceOfEvent(e);
			if (touch && piece) e.preventDefault();
			if (piece || e.button || e.shiftKey || e.detail > 1) return;
			if (!el.querySelector(PIECE_TAG)) return;
			// As soon as the browser has put the caret somewhere.
			const { clientX, clientY } = e;
			const place = () => {
				window.clearTimeout(soon);
				el.removeEventListener("click", place);
				const at = getOffsets(el);
				if (!at || at.start !== at.end || composing.current) return;
				const meant = offsetFromPoint(el, clientX, clientY);
				if (meant !== null && meant !== at.start) setOffsets(el, meant);
			};
			const soon = window.setTimeout(place);
			el.addEventListener("click", place);
		};
		const onClick = (e: MouseEvent) => {
			const piece = pieceOfEvent(e);
			if (!piece || e.shiftKey || e.metaKey || e.ctrlKey) return;
			// The end of a drag that selected text.
			if (!touch && getSelection()?.isCollapsed === false) return;
			if (!open(piece, document.activeElement === el)) return;
			e.preventDefault();
			e.stopPropagation();
		};
		el.addEventListener("pointerdown", onPointer);
		el.addEventListener("mousedown", onMouse);
		el.addEventListener("click", onClick);
		return () => {
			el.removeEventListener("pointerdown", onPointer);
			el.removeEventListener("mousedown", onMouse);
			el.removeEventListener("click", onClick);
			window.clearTimeout(timer);
			el.removeEventListener("input", onDomInput);
			el.removeEventListener("beforeinput", onBeforeInput);
			el.removeEventListener("compositionstart", onCompositionStart);
			el.removeEventListener("compositionend", onCompositionEnd);
			el.removeEventListener("pointerdown", flushComposition);
			el.removeEventListener("pointerdown", onPress);
			richControllers.delete(el);
		};
	}, [
		api,
		render,
		setLink,
		sync,
		toggle,
		applyMarks,
		setStyle,
		flushComposition,
		pastePayload,
		marksToType,
		runtime,
		open,
		openPiece,
		stepTo,
	]);

	useImperativeHandle(
		props.handle,
		() => ({
			el: () => ref.current,
			focus(position) {
				const el = ref.current;
				if (!el) return;
				if (runtime.keyboard.hidden) el.inputMode = "none";
				const len = lengthOf(lastRuns.current ?? []);
				if (typeof position === "object" && "edge" in position) {
					placeCaretAtX(el, position.x, position.edge);
				} else {
					el.focus({ preventScroll: true });
					if (position === "start") setOffsets(el, 0);
					else if (position === "end") setOffsets(el, len);
					else if (typeof position === "number")
						setOffsets(el, Math.min(position, len));
					else
						setOffsets(
							el,
							Math.min(position.start, len),
							Math.min(position.end, len),
						);
				}
				scrollCaretIntoView(el);
			},
		}),
		[runtime],
	);

	const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
		flushComposition();
		if (props.readOnly || e.nativeEvent.isComposing || composing.current)
			return;
		// Safari sends Enter as keyCode 229 after an IME commits with it: not a new line.
		if (e.key === "Enter" && e.keyCode === 229) return;
		const mod = e.metaKey || e.ctrlKey;
		const key = e.key.toLowerCase();
		stepAside();
		// Behind the code only as long as one goes on writing there.
		if (ref.current && (mod || LEAVES.test(e.key)) && isOutside(ref.current)) {
			stepBack(ref.current);
			if (e.key.startsWith("Arrow")) pendingMarks.current = null;
		}
		if (mod && !e.altKey) {
			const mark = markOfKey(e);
			if (mark) {
				e.preventDefault();
				return toggle(mark);
			}
			if (key === "k" && !e.shiftKey) {
				e.preventDefault();
				runtime.requestLink();
				return;
			}
		}
		if (
			(key === "arrowleft" || key === "arrowright") &&
			!mod &&
			!e.altKey &&
			ref.current
		) {
			// Over a piece in one step, and up to one: each browser goes astray in
			// a way of its own.
			const dir = key === "arrowleft" ? -1 : 1;
			const runs = lastRuns.current ?? [];
			const at = getAnchorFocus(ref.current);
			if (at && (e.shiftKey || at.anchor === at.focus)) {
				const piece = pieceBeside(runs, at.focus, dir);
				const next = charBeside(textOf(runs), at.focus, dir);
				const to = piece
					? piece[dir < 0 ? "start" : "end"]
					: pieceBeside(runs, next, dir) && next;
				if (typeof to === "number") {
					e.preventDefault();
					pendingMarks.current = null;
					setAnchorFocus(ref.current, e.shiftKey ? at.anchor : to, to);
					return;
				}
			}
		}
		const edge = e.metaKey
			? { arrowleft: "start", arrowright: "end" }[key]
			: !mod && { home: "start", end: "end" }[key];
		if (edge && ref.current?.querySelector(PIECE_TAG)) {
			// Browsers stop at a piece on the way.
			const at = getAnchorFocus(ref.current);
			const to = at && lineEdge(ref.current, at.focus, edge as "start" | "end");
			if (at && to !== null) {
				e.preventDefault();
				pendingMarks.current = null;
				setAnchorFocus(ref.current, e.shiftKey ? at.anchor : to, to);
				return;
			}
		}
		if (e.key === "Enter" && !mod && !e.altKey) {
			if (e.shiftKey) {
				// handled through beforeinput "insertLineBreak"
				if (!props.multiline) e.preventDefault();
			} else if (props.onEnter) {
				e.preventDefault();
				props.onEnter(api());
				return;
			}
		}
		props.onKeyDown?.(e, api());
	};

	const onPaste = (e: ClipboardEvent<HTMLDivElement>) => {
		if (props.readOnly) return;
		const payload = readClipboard(e.clipboardData, runtime.store.readPasted);
		e.preventDefault();
		if (payload) pastePayload(payload);
	};

	/** The browser would copy the source without saying what it is. */
	const onCopy = (e: ClipboardEvent<HTMLDivElement>) => {
		const el = ref.current;
		const sel = el && getOffsets(el);
		if (!sel || e.defaultPrevented) return;
		const runs = lastRuns.current ?? [];
		const content = sliceRuns(runs, sel.start, sel.end);
		if (!content.some(({ marks }) => pieceOf(marks))) return;
		e.preventDefault();
		writeBlocksToClipboard(
			runtime.store,
			[createBlock("paragraph", {}, content)],
			e.clipboardData,
		);
		if (e.type === "cut" && !props.readOnly)
			api().apply(deleteRange(runs, sel.start, sel.end), sel.start);
	};

	const onInput = (e: React.FormEvent<HTMLDivElement>) => {
		const native = e.nativeEvent as InputEvent;
		if (pendingCommit.current) {
			flushComposition();
			return;
		}
		if (native.isComposing) return;
		sync(native.inputType, native.data);
	};

	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: contenteditable text box
		// biome-ignore lint/a11y/useAriaPropsSupportedByRole: role (e.g. heading) is set by the block type
		<div
			ref={ref}
			className={props.className ? `fo-rich ${props.className}` : "fo-rich"}
			contentEditable={!props.readOnly}
			style={props.startSize ? { fontSize: props.startSize } : undefined}
			suppressContentEditableWarning
			spellCheck
			role={props.role ?? "textbox"}
			aria-level={props.ariaLevel}
			aria-multiline={props.multiline ? true : undefined}
			aria-label={props.ariaLabel}
			data-placeholder={props.placeholder}
			data-rich=""
			onInput={onInput}
			onKeyDown={onKeyDown}
			onPaste={onPaste}
			onCopy={onCopy}
			onCut={onCopy}
			onFocus={props.onFocus}
			onBlur={(e) => {
				pendingMarks.current = null;
				if (!composing.current) stepBack(e.currentTarget, false);
				props.onBlur?.();
			}}
		/>
	);
}

export function scrollCaretIntoView(el: HTMLElement) {
	const scroller = el.closest<HTMLElement>("[data-scroller]");
	if (!scroller) return;
	const sel = window.getSelection();
	const rect =
		sel?.rangeCount && el.contains(sel.anchorNode)
			? sel.getRangeAt(0).getBoundingClientRect()
			: el.getBoundingClientRect();
	const box = scroller.getBoundingClientRect();
	const top = rect.top || el.getBoundingClientRect().top;
	const bottom = rect.bottom || el.getBoundingClientRect().bottom;
	const room = scrollRoom(scroller);
	const above = Math.max(80, room.top);
	const below = Math.max(80, room.bottom);
	if (top < box.top + above) scroller.scrollTop -= box.top + above - top;
	else if (bottom > box.bottom - below)
		scroller.scrollTop += bottom - (box.bottom - below);
}

export const RichText = memo(RichTextImpl);
