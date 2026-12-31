import { type Editor, make, type PanelContext, type Target } from "./editor";
import { draw, type MermaidError } from "./engine";
import { bare } from "./format";
import { loadFor } from "./load";
import { SAMPLES } from "./samples";
import { say } from "./say";

/** While one still writes, half a line is always wrong. */
const PATIENCE = 900;
const TAB = "    ";

const isMac = () => /Mac|iP(hone|ad|od)/.test(navigator.platform);

/** The source of one diagram. The block itself shows how it comes out. */
export function mermaidPanel(host: HTMLElement, first: PanelContext) {
	let { editor, close } = first;
	const target = first.data as Target;
	const t: Editor["t"] = (key, vars) => editor.t(key, vars);
	const root = make("div", "fo-mermaid-panel");
	const samples = make("div", "fo-mermaid-samples");
	samples.setAttribute("role", "toolbar");
	samples.setAttribute("aria-label", t("mermaid.samples"));
	const field = make("textarea", "fo-mermaid-source");
	field.rows = 4;
	field.value = target.text;
	field.placeholder = t("mermaid.sample");
	field.setAttribute("aria-label", t("mermaid.source"));
	field.spellcheck = false;
	field.wrap = "off";
	for (const name of ["autocapitalize", "autocorrect", "autocomplete"])
		field.setAttribute(name, "off");
	const wrong = make("button", "fo-mermaid-error");
	wrong.setAttribute("role", "status");
	const done = make("button", "fo-mermaid-done", t("mermaid.done"));
	const hint = make(
		"span",
		"fo-mermaid-hint",
		t("mermaid.howTo", { key: isMac() ? "⌘↵" : "Ctrl+↵" }),
	);
	const foot = make("div", "fo-mermaid-foot", hint, done);
	root.append(samples, field, wrong, foot);
	host.append(root);

	const value = () => bare(field.value);
	/** The last that could be drawn, which stays while one writes on. */
	let good: string | null = null;
	let error: MermaidError | null = null;
	let timer = 0;
	let over = false;

	const showError = () => {
		wrong.textContent = error ? say(editor, error) : "";
		field.setAttribute("aria-invalid", String(Boolean(error)));
	};
	const look = (now = false) => {
		const code = value();
		samples.hidden = Boolean(code);
		window.clearTimeout(timer);
		const drawn = code ? draw(code) : undefined;
		if (drawn === null) {
			// The view says so meanwhile, or that it did not work.
			target.draft(good ?? code);
			loadFor(code)?.then(
				() => !over && code === value() && look(now),
				() => !over && code === value() && target.draft(code),
			);
			return;
		}
		error = drawn?.error ?? null;
		if (!error) good = code;
		target.draft(error && good ? good : code);
		if (!error || now) showError();
		else timer = window.setTimeout(showError, PATIENCE);
	};

	/** Written at the end, whoever closes it; `left`: by who is done here. */
	const finish = (left: boolean) => {
		if (over) return;
		over = true;
		window.clearTimeout(timer);
		target.write(value());
		if (!left) return;
		close();
		target.leave();
	};

	/** With the field's own undo, where the browser can do that. */
	const put = (text: string) => {
		field.focus({ preventScroll: true });
		if (document.execCommand?.("insertText", false, text)) return;
		field.setRangeText(text, field.selectionStart, field.selectionEnd, "end");
		look();
	};

	for (const sample of SAMPLES) {
		const button = make(
			"button",
			"fo-mermaid-sample",
			t(`mermaid.kinds.${sample.key}`),
		);
		// The field keeps the focus, and a phone its keyboard.
		button.addEventListener("mousedown", (e) => e.preventDefault());
		button.addEventListener("click", () => {
			field.select();
			put(t("mermaid.sampleLanguage") === "zh" ? sample.zh : sample.en);
			look(true);
		});
		samples.append(button);
	}

	field.addEventListener("input", () => look());
	/** The lines that the selection touches, moved in or out. */
	const indent = (out: boolean) => {
		const { value: text, selectionStart: from, selectionEnd: to } = field;
		if (from === to && !out) return put(TAB);
		const start = text.lastIndexOf("\n", from - 1) + 1;
		const lines = text.slice(start, to).split("\n");
		const next = lines.map((line) =>
			out ? line.replace(/^(?: {1,4}|\t)/, "") : line && TAB + line,
		);
		const moved = next.join("\n");
		if (moved === text.slice(start, to)) return;
		field.setSelectionRange(start, to);
		put(moved);
		const shift = next[0].length - lines[0].length;
		field.setSelectionRange(
			Math.max(start, from + shift),
			start + moved.length,
		);
	};
	/** The next line begins where this one does. */
	const newLine = () => {
		const { value: text, selectionStart: at } = field;
		const line = text.slice(text.lastIndexOf("\n", at - 1) + 1, at);
		put(`\n${/^[ \t]*/.exec(line)?.[0] ?? ""}`);
	};
	field.addEventListener("keydown", (e) => {
		// Undo and the rest are the field's own here, not the document's.
		e.stopPropagation();
		if (e.isComposing || e.keyCode === 229) return;
		const mod = e.metaKey || e.ctrlKey;
		if (e.key === "Escape" || (e.key === "Enter" && mod)) finish(true);
		else if (e.key === "Enter" && !e.shiftKey && !e.altKey) newLine();
		else if (e.key === "Tab" && !mod && !e.altKey) indent(e.shiftKey);
		else return;
		e.preventDefault();
	});
	done.addEventListener("click", () => finish(true));
	wrong.addEventListener("mousedown", (e) => e.preventDefault());
	wrong.addEventListener("click", () => {
		if (!error) return;
		const from = Math.max(0, field.value.indexOf(value())) + error.at;
		field.focus({ preventScroll: true });
		field.setSelectionRange(from, from + error.length);
		// A field scrolls to the caret only when something is typed.
		const line = field.value.slice(0, from).split("\n").length - 1;
		const height = field.scrollHeight / field.value.split("\n").length;
		field.scrollTop = Math.max(0, line * height - field.clientHeight / 2);
	});
	/** A phone may never come back to the page. */
	const keep = () => {
		if (document.visibilityState === "hidden") target.write(value());
	};
	document.addEventListener("visibilitychange", keep);
	look(true);
	field.setSelectionRange(field.value.length, field.value.length);

	return {
		update(ctx: PanelContext) {
			({ editor, close } = ctx);
		},
		destroy() {
			document.removeEventListener("visibilitychange", keep);
			finish(false);
		},
	};
}
