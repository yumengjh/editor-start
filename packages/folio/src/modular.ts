import { readHTML, safeFragment } from "./modular/html";

export interface EditorContent {
	text: string;
	html: string;
}
export interface EditorOptions {
	extensions?: readonly EditorExtension[];
	label?: string;
	/** Hint shown while the editor is empty; `false` or "" shows none (the default). */
	placeholder?: string | false;
	readOnly?: boolean;
	text?: string;
	html?: string;
	onChange?: (content: EditorContent) => void;
}
export type EditorCommand = (value?: string) => unknown | Promise<unknown>;
export type EditorSlot = "before" | "after";
export interface EditorExtension {
	id: string;
	/** Keep native plain-text behavior unless an installed feature needs markup. */
	rich?: boolean;
	setup(
		editor: ModularEditor,
	): void | (() => void) | Promise<undefined | (() => void)>;
}
export interface ModularEditor {
	readonly element: HTMLElement;
	readonly surface: HTMLElement;
	readonly ready: Promise<void>;
	getText(): string;
	getHTML(): string;
	getContent(): EditorContent;
	setText(value: string): void;
	setHTML(value: string, options?: { notify?: boolean }): void;
	update(
		options: Pick<EditorOptions, "label" | "placeholder" | "readOnly">,
	): void;
	focus(): void;
	hasCommand(name: string): boolean;
	registerCommand(name: string, run: EditorCommand): () => void;
	run(name: string, value?: string): Promise<unknown>;
	native(command: string, value?: string): boolean;
	mount(slot: EditorSlot, node: HTMLElement): () => void;
	subscribe(listener: (content: EditorContent) => void): () => void;
	destroy(): void;
}

/** The DOM surface and extension host. No framework, CSS or preselected feature. */
export function createModularEditor(
	target: HTMLElement | string,
	options: EditorOptions = {},
): ModularEditor {
	const host =
		typeof target === "string"
			? globalThis.document?.querySelector<HTMLElement>(target)
			: target;
	if (!host)
		throw new Error(`Folio: mount target not found: ${String(target)}`);
	const document = host.ownerDocument;
	const element = document.createElement("div");
	element.className = "fo-modular";
	const before = document.createElement("div");
	before.className = "fo-m-before";
	const after = document.createElement("div");
	after.className = "fo-m-after";
	const surface = document.createElement("div");
	surface.className = "fo-m-surface";
	surface.setAttribute("role", "textbox");
	surface.setAttribute("aria-multiline", "true");
	element.append(before, surface, after);
	host.append(element);

	const extensions = options.extensions ?? [];
	const rich = extensions.some((ext) => ext.rich);
	const commands = new Map<string, EditorCommand>();
	const listeners = new Set<(content: EditorContent) => void>();
	const cleanups: (() => void)[] = [];
	const settings: {
		readOnly: boolean;
		label: string;
		placeholder: string | false;
	} = {
		readOnly: false,
		label: "Editor",
		placeholder: "",
	};
	let destroyed = false;
	let composing = false;
	let saved: Range | undefined;
	let last: EditorContent | undefined;
	let ready = Promise.resolve();

	function currentRange() {
		const selection = document.getSelection();
		if (!selection?.rangeCount) return;
		const range = selection.getRangeAt(0);
		if (surface.contains(range.commonAncestorContainer)) return range;
	}
	function restore(range?: Range) {
		if (destroyed || settings.readOnly) return;
		surface.focus({ preventScroll: true });
		const selection = document.getSelection();
		if (!selection) return;
		if (range && surface.contains(range.commonAncestorContainer)) {
			selection.removeAllRanges();
			selection.addRange(range);
		} else if (!currentRange()) {
			selection.collapse(surface, surface.childNodes.length);
		}
	}
	function notify(userOrigin = true) {
		if (destroyed || composing) return;
		const text = editor.getText();
		element.dataset.empty = String(!text.length);
		if (!listeners.size && !(userOrigin && options.onChange)) return;
		const data = { text, html: editor.getHTML() };
		if (data.text === last?.text && data.html === last?.html) return;
		last = data;
		for (const listener of listeners) listener(data);
		if (userOrigin) options.onChange?.(data);
	}
	function onInput() {
		// While composing, notify() waits for the end; the composing text is
		// already in the DOM, so hide the placeholder now.
		if (composing) element.dataset.empty = String(!surface.textContent);
		notify();
	}
	function record() {
		saved = currentRange()?.cloneRange() ?? saved;
	}
	function insertText(text: string) {
		if (!text) return;
		if (document.execCommand("insertText", false, text)) return;
		const range = currentRange();
		if (!range) return;
		range.deleteContents();
		const node = document.createTextNode(text);
		range.insertNode(node);
		range.setStartAfter(node);
		range.collapse(true);
		document.getSelection()?.collapse(range.startContainer, range.startOffset);
	}
	function onPaste(event: ClipboardEvent) {
		event.preventDefault();
		if (!settings.readOnly)
			insertText(event.clipboardData?.getData("text/plain") ?? "");
		notify();
	}
	function onDrop(event: DragEvent) {
		event.preventDefault();
	}
	function beginComposition() {
		composing = true;
	}
	function endComposition() {
		composing = false;
		notify();
	}
	function beforeInput(event: InputEvent) {
		const format = (
			{
				formatBold: "bold",
				formatItalic: "italic",
				formatStrikeThrough: "strike",
				insertOrderedList: "orderedList",
				insertUnorderedList: "bulletList",
			} as Record<string, string>
		)[event.inputType];
		if (
			(event.inputType.startsWith("format") || format) &&
			(!format || !commands.has(format))
		)
			event.preventDefault();
	}
	function keyDown(event: KeyboardEvent) {
		if (
			event.isComposing ||
			!(event.metaKey || event.ctrlKey) ||
			event.altKey ||
			event.shiftKey
		)
			return;
		const name = (
			{ b: "bold", i: "italic", u: "underline" } as Record<string, string>
		)[event.key.toLowerCase()];
		if (!name) return;
		event.preventDefault();
		if (commands.has(name) && !event.repeat) {
			void editor.run(name).catch((error: unknown) => {
				element.dispatchEvent(
					new CustomEvent("folio:error", { detail: error, bubbles: true }),
				);
			});
		}
	}
	const editor: ModularEditor = {
		element,
		surface,
		get ready() {
			return ready;
		},
		getText: () => surface.innerText.replace(/\r\n/g, "\n"),
		getHTML: () => readHTML(surface),
		getContent: () => ({ text: editor.getText(), html: editor.getHTML() }),
		setText(value) {
			surface.textContent = value;
			saved = undefined;
			notify(false);
		},
		setHTML(value, config) {
			const parsed = document.implementation
				.createHTMLDocument()
				.createElement("template");
			parsed.innerHTML = value;
			surface.replaceChildren(safeFragment(parsed.content, document));
			if (!rich) surface.textContent = editor.getText();
			saved = undefined;
			notify(config?.notify === true);
		},
		update(next) {
			Object.assign(
				settings,
				Object.fromEntries(
					Object.entries(next).filter(([, value]) => value !== undefined),
				),
			);
			surface.contentEditable = settings.readOnly
				? "false"
				: rich
					? "true"
					: "plaintext-only";
			surface.tabIndex = 0;
			surface.setAttribute("aria-label", settings.label);
			surface.setAttribute("aria-readonly", String(settings.readOnly));
			surface.dataset.placeholder = settings.placeholder || "";
			element.dataset.readonly = String(settings.readOnly);
		},
		focus: () => {
			if (!destroyed) surface.focus();
		},
		hasCommand: (name) => commands.has(name),
		registerCommand(name, run) {
			if (commands.has(name))
				throw new Error(`Folio: duplicate command "${name}"`);
			commands.set(name, run);
			return () => {
				if (commands.get(name) === run) commands.delete(name);
			};
		},
		async run(name, value) {
			if (destroyed) return;
			const command = commands.get(name);
			if (!command)
				throw new Error(`Folio: command "${name}" is not installed`);
			record();
			return await command(value);
		},
		native(command, value) {
			if (destroyed || settings.readOnly || composing) return false;
			restore(saved);
			const applied = document.execCommand(command, false, value);
			record();
			notify();
			return applied;
		},
		mount(slot, node) {
			(slot === "before" ? before : after).append(node);
			return () => node.remove();
		},
		subscribe(listener) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		destroy() {
			if (destroyed) return;
			destroyed = true;
			for (const cleanup of cleanups.reverse()) cleanup();
			listeners.clear();
			commands.clear();
			surface.removeEventListener("input", onInput);
			surface.removeEventListener("paste", onPaste);
			surface.removeEventListener("drop", onDrop);
			surface.removeEventListener("compositionstart", beginComposition);
			surface.removeEventListener("compositionend", endComposition);
			surface.removeEventListener("beforeinput", beforeInput);
			surface.removeEventListener("keydown", keyDown);
			surface.removeEventListener("focusout", record);
			element.remove();
		},
	};
	editor.update({
		readOnly: options.readOnly,
		label: options.label,
		placeholder: options.placeholder,
	});
	if (options.html !== undefined) editor.setHTML(options.html);
	else editor.setText(options.text ?? "");
	surface.addEventListener("input", onInput);
	surface.addEventListener("paste", onPaste);
	surface.addEventListener("drop", onDrop);
	surface.addEventListener("compositionstart", beginComposition);
	surface.addEventListener("compositionend", endComposition);
	surface.addEventListener("beforeinput", beforeInput);
	surface.addEventListener("keydown", keyDown);
	surface.addEventListener("focusout", record);

	ready = (async () => {
		const seen = new Set<string>();
		for (const ext of extensions) {
			if (destroyed) return;
			if (seen.has(ext.id))
				throw new Error(`Folio: duplicate extension "${ext.id}"`);
			seen.add(ext.id);
			const dispose = await ext.setup(editor);
			if (typeof dispose === "function") {
				if (destroyed) dispose();
				else cleanups.push(dispose);
			}
		}
	})();
	// Preserve a rejectable ready promise without an unhandled exception for fire-and-forget mounts.
	void ready.catch(() => editor.destroy());
	return editor;
}
