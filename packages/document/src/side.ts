import { type DocEditor, make, makeIcon } from "./editor";
import type { LeftOut } from "./fromDocx";
import { icons } from "./icons";
import { OldWord, WORD } from "./office";
import { type AdjustView, adjustStyle } from "./panels";
import { FOOTERS, MARGINS, PAPERS, pageOf } from "./setup";
import type { DocumentState } from "./state";
import { STYLE_IDS, type StyleId } from "./styles";
import { isBlank, type PageSetup, textOf } from "./types";

const TABS = ["page", "numbering", "style", "check"] as const;
type Tab = (typeof TABS)[number];
export const SIDE = "document";

/** What is about the whole document, beside it. */
export function documentSide(
	state: DocumentState,
	editor: DocEditor,
	preview: () => void,
	saveWord: () => Promise<string[]>,
	openWord: (
		file: File,
		replace: boolean,
	) => Promise<ReadonlyMap<LeftOut, number>>,
) {
	/** Kept while the editor is there: it opens again where it was left. */
	let tab: Tab = "page";
	let adjusting: StyleId | null = null;
	const view: AdjustView = {};
	let working = false;
	/** What there is to say about the last file. */
	let said = "";
	/** A file that was chosen while something is written already. */
	let asked: File | null = null;
	let redraw = () => {};

	const onOff = (label: string, on: boolean, change: (on: boolean) => void) => {
		const toggle = make("button", "yd-switch");
		toggle.setAttribute("role", "switch");
		toggle.setAttribute("aria-checked", String(on));
		toggle.setAttribute("aria-label", label);
		toggle.onclick = () => change(!on);
		return make("div", "yd-line", make("span", "", label), toggle);
	};
	const choice = <T extends string>(
		label: string,
		all: readonly T[],
		now: T,
		name: (each: T) => string,
		pick: (each: T) => void,
	) =>
		make(
			"div",
			"yd-stack",
			make("span", "", label),
			tabs(all, now, name, pick),
		);

	const page = () => {
		const { t } = editor;
		const { page: setup } = state.settings();
		const now = pageOf(setup);
		// What is as it would be anyway is not written down.
		const change = (patch: PageSetup) => {
			const usual = pageOf(undefined);
			const next = Object.fromEntries(
				Object.entries({ ...setup, ...patch }).filter(
					([key, value]) => value !== usual[key as keyof typeof usual],
				),
			);
			state.change({ page: Object.keys(next).length ? next : undefined });
		};
		const open = make(
			"button",
			"yd-main",
			makeIcon(icons.document),
			t("doc.preview"),
		);
		open.onclick = preview;
		/** One at a time, and what there is to say about it below. */
		const busy = async (work: () => Promise<string>, failed: string) => {
			working = true;
			said = "";
			asked = null;
			redraw();
			try {
				said = await work();
			} catch (error) {
				console.error("[document]", error);
				said = t(error instanceof OldWord ? "doc.wordOld" : failed);
			}
			working = false;
			redraw();
		};
		const word = make("button", "yd-main", makeIcon(icons.word), t("doc.word"));
		word.disabled = working;
		word.onclick = () =>
			busy(async () => {
				const left = await saveWord();
				return left.length ? t("doc.wordLeft", { list: left.join(", ") }) : "";
			}, "doc.wordFailed");
		const from = make(
			"button",
			"yd-main",
			makeIcon(icons.openWord),
			t("doc.wordOpen"),
		);
		from.disabled = working || editor.isReadOnly();
		const read = (file: File, replace: boolean) =>
			busy(async () => {
				const left = [...(await openWord(file, replace))];
				return left.length
					? t("doc.wordChanged", {
							list: left
								.map(([what, n]) => `${t(`doc.wordParts.${what}`)} × ${n}`)
								.join(", "),
						})
					: "";
			}, "doc.wordUnread");
		from.onclick = () => {
			const input = document.createElement("input");
			input.type = "file";
			input.accept = `.docx,${WORD}`;
			input.onchange = () => {
				const [file] = input.files ?? [];
				if (!file) return;
				if (isBlank(editor.getBlocks())) return void read(file, true);
				asked = file;
				said = "";
				redraw();
			};
			input.click();
		};
		const ask = (file: File) => {
			const instead = make("button", "yd-main", t("doc.wordReplace"));
			instead.onclick = () => read(file, true);
			const behind = make("button", "yd-main", t("doc.wordBehind"));
			behind.onclick = () => read(file, false);
			return [
				make("p", "yd-note yd-asked", t("doc.wordAsk", { name: file.name })),
				make("div", "yd-pair", instead, behind),
			];
		};
		return [
			open,
			make("div", "yd-pair", from, word),
			...(asked ? ask(asked) : []),
			...(said ? [make("p", "yd-note yd-said", said)] : []),
			choice(
				t("doc.paper"),
				Object.keys(PAPERS) as (keyof typeof PAPERS)[],
				now.paper,
				(each) => each,
				(paper) => change({ paper }),
			),
			choice(
				t("doc.margin"),
				Object.keys(MARGINS) as (keyof typeof MARGINS)[],
				now.margin,
				(each) => t(`doc.margins.${each}`),
				(margin) => change({ margin }),
			),
			choice(
				t("doc.footer"),
				FOOTERS,
				now.footer,
				(each) => t(`doc.footers.${each}`),
				(footer) => change({ footer }),
			),
			onOff(t("doc.header"), now.header, (header) => change({ header })),
			onOff(t("doc.landscape"), now.landscape, (landscape) =>
				change({ landscape }),
			),
			onOff(t("doc.frame"), now.frame, (frame) => change({ frame })),
			make("p", "yd-note", t("doc.frameHint")),
		];
	};

	const numbering = () => {
		const { t } = editor;
		const { numbering: now = {} } = state.settings();
		const from = now.from === 2 ? 2 : 1;
		const change = (next: typeof now) =>
			state.change({
				numbering: next.headings || next.from || next.format ? next : undefined,
			});
		const rows: HTMLElement[] = [
			onOff(t("doc.numberHeadings"), Boolean(now.headings), (on) =>
				change({ ...now, headings: on || undefined }),
			),
		];
		if (now.headings)
			rows.push(
				choice(
					t("doc.format"),
					["decimal", "chinese", "chapter"] as const,
					now.format ?? "decimal",
					(each) => t(`doc.formats.${each}`),
					(format) =>
						change({
							...now,
							format: format === "decimal" ? undefined : format,
						}),
				),
				make(
					"div",
					"yd-line",
					make("span", "", t("doc.numberFrom")),
					tabs(
						[1, 2],
						from,
						(level) => t(`doc.styles.heading${level}`),
						(level) =>
							change({ ...now, from: level === 1 ? undefined : level }),
					),
				),
				make("p", "yd-note", t("doc.numberFromHint")),
			);
		return rows;
	};

	const styles = (again: () => void) => {
		if (adjusting)
			return adjustStyle(
				state,
				editor,
				adjusting,
				view,
				() => {
					adjusting = null;
					again();
				},
				again,
			);
		return STYLE_IDS.map((id) => {
			const row = make("button", "yd-row", editor.t(`doc.styles.${id}`));
			row.append(makeIcon(icons.next));
			row.onclick = () => {
				adjusting = id;
				again();
			};
			return row;
		});
	};

	const check = () => {
		const { problems } = state.resolved;
		if (!problems.length) return [make("p", "yd-note", editor.t("doc.fine"))];
		return problems.map(({ kind, block }) => {
			const found = editor.getBlock(block);
			const row = make(
				"button",
				"yd-row yd-problem",
				make("span", "", editor.t(`doc.problems.${kind}`)),
				make("small", "", found ? textOf(found).replace(/@/g, "…") : ""),
			);
			row.onclick = () => editor.scrollToBlock(block);
			return row;
		});
	};

	return {
		name: SIDE,
		title: "doc.document",
		render(host: HTMLElement) {
			const root = make("div", "yd-side");
			host.append(root);
			const draw = () => {
				root.replaceChildren(
					tabs(
						TABS,
						tab,
						(name) => editor.t(`doc.${name}`),
						(name) => {
							tab = name;
							adjusting = null;
							draw();
						},
					),
					...(tab === "page"
						? page()
						: tab === "numbering"
							? numbering()
							: tab === "style"
								? styles(draw)
								: check()),
				);
			};
			redraw = draw;
			asked = null;
			draw();
			return state.subscribe(draw);
		},
		from: () => editor.root?.querySelector('[data-item="docDocument"]') ?? null,
	};
}

function tabs<T extends string | number>(
	all: readonly T[],
	now: T,
	name: (each: T) => string,
	pick: (each: T) => void,
) {
	const list = make("div", "yd-tabs");
	list.setAttribute("role", "tablist");
	for (const each of all) {
		const button = make("button", "", name(each));
		button.setAttribute("role", "tab");
		button.setAttribute("aria-selected", String(each === now));
		button.onclick = () => pick(each);
		list.append(button);
	}
	return list;
}
