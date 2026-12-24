/**
 * Code blocks as readers see them, the same in the editor's preview, the
 * renderer, the server's HTML and exported pages. The document gives
 * `<pre><code class="language-ts">`; this adds the colors, the name of the
 * language, line numbers where they are wanted, and in a browser the buttons.
 */
import type { CodeBlockOptions } from "../code/info";
import { languageLabel } from "../code/languages";
import { type LineMark, lineColors, readMarks } from "../code/marks";
import { copyText } from "../dom/copyText";
import { escapeHtml } from "../model/inline";

export type Highlighter = (code: string, lang: string) => string;

const LANGUAGE = /language-([^\s"]+)/;

export function codeLanguage(className: string): string {
	return LANGUAGE.exec(className)?.[1] ?? "";
}

/**
 * Every line in an element of its own that carries its number, which the
 * stylesheet draws: copied text stays free of them. And its background.
 */
function splitLines(html: string, marks: LineMark[] | undefined): string {
	const lines = html.split("\n");
	const last = lines.length - 1;
	const colors = lineColors(marks, lines.length);
	return `<span class="fo-code-lines" style="--fo-digits:${String(lines.length).length}">${lines
		.map(
			(line, i) =>
				`<span class="fo-code-line" data-n="${i + 1}"${colors[i] ? ` data-line-color="${colors[i]}"` : ""}>${line}${i < last ? "\n" : ""}</span>`,
		)
		.join("")}</span>`;
}

function codeHtml(
	code: string,
	language: string,
	highlight: Highlighter | null,
	numbers: boolean,
	marks: LineMark[] | undefined,
): string {
	const html = highlight ? highlight(code, language) : escapeHtml(code);
	return numbers || marks ? splitLines(html, marks) : html;
}

/** What the block says itself, otherwise the host's option. */
const flag = (own: string | null | undefined, option: boolean | undefined) =>
	own === "true" || own === "false" ? own === "true" : (option ?? false);

const WRAP = /\sdata-wrap="(true|false)"/;
const NUMBERS = /\sdata-line-numbers="(true|false)"/;
const MARKS = /\sdata-marks="([^"]*)"/;

/** Enhance one `<pre …><code …>text` of serialized HTML; `text` is decoded. */
export function enhanceCodeHtml(
	open: string,
	text: string,
	language: string,
	highlight: Highlighter | null,
	options?: CodeBlockOptions,
): string {
	const wrap = flag(WRAP.exec(open)?.[1], options?.wrap);
	const numbers = flag(NUMBERS.exec(open)?.[1], options?.lineNumbers);
	const pre = open
		.replace(WRAP, "")
		.replace(NUMBERS, "")
		.replace(
			/^<pre/i,
			`$& data-language-name="${escapeHtml(languageLabel(language)).replace(/\$/g, "$$$$")}"${wrap ? ' data-wrap="true"' : ""}${numbers ? ' data-line-numbers="true"' : ""}`,
		);
	const marks = readMarks(MARKS.exec(open)?.[1] ?? "");
	return pre + codeHtml(text, language, highlight, numbers, marks);
}

export interface CodeToolLabels {
	wrap: string;
	copy: string;
	fold: string;
	unfold(lines: number): string;
}

/**
 * Enhance the code blocks in rendered elements. Blocks that were enhanced
 * before, here or on the server, only get what they lack. Returns whether some
 * were left for want of a highlighter (`undefined`: it is still to come).
 */
export function enhanceCode(
	root: ParentNode,
	{
		highlight,
		options,
		tools,
	}: {
		highlight: Highlighter | null | undefined;
		options?: CodeBlockOptions;
		tools?: CodeToolLabels;
	},
): boolean {
	let waiting = false;
	for (const code of root.querySelectorAll<HTMLElement>("pre > code")) {
		const pre = code.parentElement as HTMLElement;
		const language = codeLanguage(code.className);
		if (pre.dataset.languageName === undefined) {
			pre.dataset.languageName = languageLabel(language);
			const { wrap, lineNumbers } = pre.dataset;
			if (flag(wrap, options?.wrap)) pre.dataset.wrap = "true";
			else delete pre.dataset.wrap;
			if (flag(lineNumbers, options?.lineNumbers))
				pre.dataset.lineNumbers = "true";
			else delete pre.dataset.lineNumbers;
		}
		if (tools && !pre.querySelector(":scope > .fo-code-tools"))
			pre.append(codeTools(pre, code, tools));
		if (code.firstElementChild) continue;
		if (highlight === undefined) {
			waiting = true;
			continue;
		}
		const numbers = pre.dataset.lineNumbers === "true";
		const marks = readMarks(pre.dataset.marks ?? "");
		if (highlight || numbers || marks)
			code.innerHTML = codeHtml(
				code.textContent ?? "",
				language,
				highlight,
				numbers,
				marks,
			);
	}
	return waiting;
}

const svg = (paths: string) =>
	`<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
// The same drawings as `Wrap`, `Copy`, `Check` and the chevrons in ui/icons.tsx.
const WRAP_ICON = svg(
	'<path d="M4 6h16M4 12h12.5a3 3 0 0 1 0 6H12M14 15.5 11.5 18l2.5 2.5M4 18h3.5"/>',
);
const COPY_ICON = svg(
	'<rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2.5"/><path d="M15.5 5.5a2 2 0 0 0-2-1.5H6a2 2 0 0 0-2 2v7.5a2 2 0 0 0 1.5 2"/>',
);
const FOLD_ICON = svg('<path d="M7 14l5-5 5 5"/>');
const UNFOLD_ICON = svg('<path d="M7 10l5 5 5-5"/>');
const CHECK_ICON = svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>');

/** Wrap, copy and fold. What a reader turns on is theirs, the document stays as it is. */
function codeTools(
	pre: HTMLElement,
	code: HTMLElement,
	labels: CodeToolLabels,
): HTMLElement {
	const doc = pre.ownerDocument;
	const tools = doc.createElement("span");
	tools.className = "fo-code-tools";
	const button = (label: string, icon: string) => {
		const el = doc.createElement("button");
		el.type = "button";
		el.className = "fo-icon-btn sm";
		el.title = label;
		el.setAttribute("aria-label", label);
		el.innerHTML = icon;
		tools.append(el);
		return el;
	};
	const wrap = button(labels.wrap, WRAP_ICON);
	wrap.classList.add("fo-code-wrap");
	const show = () => {
		const on = pre.dataset.wrap === "true";
		wrap.classList.toggle("on", on);
		wrap.setAttribute("aria-pressed", String(on));
	};
	show();
	wrap.addEventListener("click", () => {
		if (pre.dataset.wrap === "true") delete pre.dataset.wrap;
		else pre.dataset.wrap = "true";
		show();
	});
	const copy = button(labels.copy, COPY_ICON);
	let timer = 0;
	copy.addEventListener("click", async () => {
		if (!(await copyText(code.textContent ?? "", doc))) return;
		copy.innerHTML = CHECK_ICON;
		clearTimeout(timer);
		timer = window.setTimeout(() => {
			copy.innerHTML = COPY_ICON;
		}, 1200);
	});
	const fold = button(labels.fold, FOLD_ICON);
	fold.classList.add("fo-code-fold");
	const setFolded = (folded: boolean) => {
		if (folded) pre.dataset.folded = "true";
		else delete pre.dataset.folded;
		const label = folded
			? labels.unfold((code.textContent ?? "").split("\n").length)
			: labels.fold;
		fold.setAttribute("aria-label", label);
		fold.title = folded ? "" : label;
		fold.innerHTML = folded ? UNFOLD_ICON : FOLD_ICON;
		if (!folded) return;
		const text = doc.createElement("span");
		text.textContent = label;
		fold.prepend(text);
	};
	// Only with a button to open it: without a script all of the code is there.
	setFolded(pre.dataset.collapsed === "true");
	fold.addEventListener("click", () =>
		setFolded(pre.dataset.folded !== "true"),
	);
	return tools;
}
