/**
 * The parts of the editor that are used here. Only their shape matters: marks
 * by themselves need nothing of the editor's package.
 */
import type { Cut, MeasureOptions, PageLayout } from "@yumg/yueditor/edit";
import type { ReviewChange } from "@yumg/yueditor/review";
import type { EditorStorage } from "@yumg/yueditor/storage";
import type { DocBlock, Place } from "./types";

/** Asked by the editor for what could come next, as one stops writing. */
export interface Suggester {
	pause(): number;
	suggest(
		place: {
			blockId: string;
			text: string;
			/** The user pressed a button for it. */
			wanted?: { insteadOf?: string };
		},
		signal: AbortSignal,
	): Promise<string | null> | string | null;
	arrow?(): boolean;
	goesOn?(): boolean;
	/** Others were asked for, on the phone's toolbar. */
	another?(): void;
	onAccept?(part: string, whole: boolean): void;
	onDismiss?(why: "written" | "left"): void;
}

/** What came of asking for it with a button. */
export type Suggested = "shown" | "nothing" | "failed" | "nowhere" | "left";

/** What was decided about changes that were shown. */
export interface Decision {
	/** The id of the set. */
	set: string;
	/** The ids of the changes. */
	changes: string[];
	/** Null: undone, it is to be decided on again. */
	accepted: boolean | null;
}

export interface Side {
	readonly look: "docked" | "floating" | "sheet";
	close(): void;
}

export interface SidePanel {
	name: string;
	title: string;
	render(element: HTMLElement, side: Side): (() => void) | undefined;
	header?(element: HTMLElement, side: Side): (() => void) | undefined;
	from?(): Element | null;
	onClose?(): void;
}

export interface EditorRange {
	places: Place[];
	rect: DOMRect | null;
}

export interface CardContext {
	editor: AgentEditor;
	/** Beside the text, or at the bottom where there is no room for that. */
	where: "beside" | "below";
}

export interface AnnotationCard {
	render(
		element: HTMLElement,
		context: CardContext,
	): { update?(): void; destroy?(): void } | undefined;
}

export interface Annotation {
	id: string;
	places: readonly Place[];
	look?: "mark" | "hint" | "none";
	label?: string;
	title?: string;
	current?: boolean;
	line?: boolean;
	news?: boolean;
	busy?: boolean;
	status?: string;
	joins?: readonly string[];
	onOpen?(): void;
	card?: AnnotationCard;
}

export interface Picking {
	onPoint(place: Place): void;
	onSelect(range: EditorRange): void;
	onLeave(): void;
}

export interface AgentEditor {
	readonly store: { subscribe(listener: () => void): () => unknown };
	readonly root: HTMLElement | null;
	t(key: string, vars?: Record<string, string | number>): string;
	/** As in `Intl`: "zh-CN". */
	readonly locale: string;
	readonly review: {
		show(
			sets: readonly {
				id: string;
				by?: string;
				why?: string;
				changes: readonly ReviewChange[];
			}[],
			options?: {
				source?: string;
				stay?: boolean;
				follow?: boolean;
				busy?: readonly string[];
				onDecide?(decision: Decision): void;
			},
		): Promise<void>;
		goTo(blockId: string, scroll?: boolean): boolean;
		setOpen(open: boolean): void;
		close(source?: string): void;
	};
	/** Of an editor before it had one: undefined. */
	readonly storage?: EditorStorage;
	/** Which document it is; undefined: the editor does not keep it. */
	readonly storageKey?: string;
	getBlocks(): DocBlock[];
	scrollToBlock(id: string, align?: "center" | "start"): void;
	openSide(panel: SidePanel): Side;
	closeSide(): void;
	getSide(): string | null;
	getMode(): string;
	isReadOnly(): boolean;
	setSelection(selection: null): void;
	refresh(): void;
	getRange(): EditorRange | null;
	annotate(owner: string, annotations: readonly Annotation[]): void;
	pick(picking: Picking | null): void;
	/** Of an editor before it could: undefined. */
	suggestWith?(suggester: Suggester): () => void;
	suggestNow?(): Promise<Suggested>;
	/** The stickers of the user, where the application has some. */
	readonly stickers?: {
		packs(): Promise<StickerPack[]> | StickerPack[];
		rename?(id: string, name: string): Promise<void> | void;
	};
	/** Where words are on the page. Of an editor before it could: undefined. */
	measure?(options?: MeasureOptions): Promise<PageLayout>;
	/** A part of a picture as a new file. Rejects with a `reason`. */
	cropImage?(src: string, cut: Cut): Promise<File>;
	/** Whether it keeps earlier versions. The rest is only asked then. */
	readonly hasVersions?: boolean;
	listVersions?(): Promise<EditorVersion[]>;
	getVersion?(id: string): Promise<DocBlock[] | undefined>;
	saveVersion?(name?: string): Promise<EditorVersion>;
	updateVersion?(id: string, patch: { note?: string }): Promise<unknown>;
}

export interface StickerPack {
	id: string;
	label: string;
	stickers: { id: string; src: string; name: string }[];
}

/** An earlier version of the document. */
export interface EditorVersion {
	id: string;
	createdAt: number;
	kind: "manual" | "auto";
	name?: string;
	note?: string;
	trigger?: string;
	characters: number;
}

/** An element with a class name, text or children. */
export function make<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	className: string,
	...children: (string | Node)[]
): HTMLElementTagNameMap[K] {
	const el = document.createElement(tag);
	el.className = className;
	el.append(...children);
	if (el instanceof HTMLButtonElement) el.type = "button";
	return el;
}

/** Icons are markup of this package, never of a document. */
export function makeIcon(svg: string): HTMLElement {
	const el = make("span", "ya-icon");
	el.innerHTML = svg;
	return el;
}

/** Pressing it takes the caret from nowhere, and leaves the keyboard as it is. */
export function pressable(
	button: HTMLButtonElement,
	press: () => void,
): HTMLButtonElement {
	button.addEventListener("mousedown", (event) => event.preventDefault());
	button.addEventListener("click", () => {
		if (button.getAttribute("aria-disabled") !== "true") press();
	});
	return button;
}

/** A button that is only an icon. */
export function iconButton(
	icon: string,
	label: string,
	press: () => void,
): HTMLButtonElement {
	const button = make("button", "ya-tool", makeIcon(icon));
	button.setAttribute("aria-label", label);
	button.title = label;
	return pressable(button, press);
}

/** Off, but still where the focus is: a `disabled` button would lose it. */
export const setOff = (button: HTMLButtonElement, off: boolean) =>
	button.setAttribute("aria-disabled", String(off));

/** Only what is new, or a screen reader says it again. */
export function setText(el: HTMLElement, text: string) {
	if (el.textContent !== text) el.textContent = text;
}
