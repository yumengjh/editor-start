import { type Editor, make, type PanelContext, type Target } from "./editor";
import { type MathError, mathError, mathHtml } from "./engine";
import { bare } from "./format";
import { SIGNS, type Sign } from "./signs";

/** While one still writes, half a formula is always wrong. */
const PATIENCE = 700;

const say = (editor: Editor, { kind, name, at }: MathError) =>
	editor.t(`math.error.${kind}`, { name, at: at + 1 });

/** The source of one formula. The formula itself shows how it comes out. */
export function mathPanel(host: HTMLElement, first: PanelContext) {
	let { editor, close } = first;
	const target = first.data as Target;
	const { display } = target;
	const t = editor.t;
	const root = make("div", "fo-math-panel");
	const field = make("textarea", "fo-math-source");
	field.rows = 1;
	field.value = target.text;
	field.placeholder = t("math.sample");
	field.setAttribute("aria-label", t("math.source"));
	field.spellcheck = false;
	field.setAttribute("autocapitalize", "off");
	field.setAttribute("autocorrect", "off");
	field.setAttribute("autocomplete", "off");
	field.setAttribute("enterkeyhint", "done");
	const done = make("button", "fo-math-done", t("math.done"));
	const wrong = make("button", "fo-math-error");
	wrong.setAttribute("role", "status");
	const signs = make("div", "fo-math-signs");
	signs.setAttribute("role", "toolbar");
	signs.setAttribute("aria-label", t("math.keys"));
	const foot = make("div", "fo-math-foot");
	const row = make("div", "fo-math-row", field, done);
	root.append(row, wrong, signs, foot);
	host.append(root);

	const value = () => bare(field.value);
	/** The last that could be drawn, which stays while one writes on. */
	let good = mathError(target.text, display) ? null : target.text;
	let error: MathError | null = null;
	let timer = 0;
	let over = false;

	const showError = () => {
		wrong.textContent = error ? say(editor, error) : "";
		field.setAttribute("aria-invalid", String(Boolean(error)));
	};
	const fit = () => {
		field.style.height = "auto";
		field.style.height = `${field.scrollHeight}px`;
	};
	const look = (now = false) => {
		const tex = value();
		error = mathError(tex, display);
		if (!error) good = tex;
		// What was there last, until the source makes sense again.
		target.draft(error && good !== null ? good : tex);
		window.clearTimeout(timer);
		if (!error || now) showError();
		else timer = window.setTimeout(showError, PATIENCE);
		if (turn) turn.disabled = !tex;
		fit();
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

	const put = ({ puts }: Sign) => {
		const { selectionStart: from, selectionEnd: to } = field;
		const chosen = field.value.slice(from, to);
		const [before, after = ""] = puts.split("|");
		// Taken back with the field's own undo where the browser can do that.
		const text = `${before}${chosen}${after}`;
		field.focus({ preventScroll: true });
		if (!document.execCommand?.("insertText", false, text)) {
			field.setRangeText(text, from, to, "end");
			look();
		}
		// With what was chosen in the first place, one goes on in the next.
		const at = from + before.length + chosen.length;
		field.setSelectionRange(at, at);
		if (chosen && after.includes("{}")) next();
	};

	/** To the next place that is still empty; whether there is one. */
	const next = () => {
		const at = field.value.indexOf("{}", field.selectionEnd);
		if (at < 0) return false;
		field.setSelectionRange(at + 1, at + 1);
		return true;
	};

	for (const sign of SIGNS) {
		const button = make("button", "fo-math-sign");
		button.title = sign.puts.replace("|", "").trim();
		button.setAttribute("aria-label", button.title);
		if (sign.shows) button.innerHTML = mathHtml(sign.shows);
		else button.textContent = sign.types ?? "";
		button.tabIndex = -1;
		// The field keeps the focus, and a phone its keyboard.
		button.addEventListener("mousedown", (e) => e.preventDefault());
		button.addEventListener("click", () => put(sign));
		signs.append(button);
	}

	let turn: HTMLButtonElement | null = null;
	if (target.turn) {
		turn = make(
			"button",
			"fo-math-turn",
			t(display ? "math.toInline" : "math.toBlock"),
		);
		turn.addEventListener("click", () => {
			over = true;
			window.clearTimeout(timer);
			const tex = value();
			target.draft(null);
			close();
			target.turn?.(tex);
		});
		foot.append(turn);
	}
	foot.append(
		make(
			"span",
			"fo-math-hint",
			t(display ? "math.howTo" : "math.howToInline"),
		),
	);

	field.addEventListener("input", (e) => {
		// Whoever types the signs around it is done with the last of them.
		const { inputType, data } = e as InputEvent;
		const typed = inputType === "insertText" && data === "$";
		if (
			typed &&
			/[^\\]\$\$$/.test(field.value) &&
			!/^\s*\$/.test(field.value)
		) {
			field.value = field.value.slice(0, -2);
			return finish(true);
		}
		look();
	});
	field.addEventListener("keydown", (e) => {
		if (e.isComposing || e.keyCode === 229) return;
		const alone = !(e.shiftKey || e.altKey || e.metaKey || e.ctrlKey);
		if (
			e.key === "Escape" ||
			(e.key === "Enter" && (!e.shiftKey || !display))
		) {
			e.preventDefault();
			finish(true);
		} else if (!(e.key === "Tab" && alone && next())) {
			// Undo and the rest are the field's own here, not the document's.
			return e.stopPropagation();
		} else e.preventDefault();
		e.stopPropagation();
	});
	done.addEventListener("click", () => finish(true));
	wrong.addEventListener("mousedown", (e) => e.preventDefault());
	wrong.addEventListener("click", () => {
		if (!error) return;
		// The source may have had signs around it that are not counted.
		const from = Math.max(0, field.value.indexOf(value())) + error.at;
		field.focus({ preventScroll: true });
		field.setSelectionRange(from, Math.min(from + 1, field.value.length));
	});
	/** A phone may never come back to the page. */
	const keep = () => {
		if (document.visibilityState === "hidden") target.write(value());
	};
	document.addEventListener("visibilitychange", keep);
	const watch = new ResizeObserver(fit);
	watch.observe(row);
	look(true);
	field.setSelectionRange(field.value.length, field.value.length);

	return {
		update(ctx: PanelContext) {
			({ editor, close } = ctx);
		},
		destroy() {
			document.removeEventListener("visibilitychange", keep);
			watch.disconnect();
			finish(false);
		},
	};
}
