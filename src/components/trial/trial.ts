import {
	icons as agentIcons,
	createAgent,
	type Mark,
} from "../../../packages/agent/src/index";
import { browserKeys } from "../../../packages/agent/src/run/connect";
import type { Run } from "../../../packages/agent/src/run/types";
import "../../../packages/agent/src/style.css";
import "../../../packages/agent/src/chat.css";
import "../../../packages/agent/src/markdown.css";
import "../../../packages/agent/src/usage.css";
import { clipboardPlugin } from "../../../packages/clipboard/src/index";
import { todoPlugin } from "../../../packages/todo/src/index";
import "../../../packages/todo/src/style.css";
import {
	floatGlass,
	type IconName,
	iconSvg,
} from "../../../packages/float-glass/src/index";
import {
	type Block,
	createEditor,
	type FolioInstance,
	parseMarkdown,
} from "../../../packages/folio/src/index";
import type {
	ReviewDecision,
	ReviewRecord,
} from "../../../packages/folio/src/review/types";
import { zh } from "../../i18n/locales/zh";
import { demoStickers } from "../demoStickers";
import { nextAct, OFTEN } from "./acts";
import { type Asked, dueOf, editing, keyOf, newId, propose } from "./asks";
import { notes, type TrialNote, toMark } from "./notes";
import { PRETEND, pretend } from "./pretend";
import "./trial.css";

/*
 * Reviewing what an AI proposes, and marking places for it, to try out:
 * made-up notes, made-up asks, the real editor. Nothing is kept but three
 * choices of how to show it.
 */

const HOW = { auto: "自动", open: "展开", closed: "收起" } as const;
type How = keyof typeof HOW;
const KEYS = {
	how: "trial-how",
	own: "trial-own",
	cards: "trial-cards",
	lines: "trial-lines",
};

function load(key: string): string | null {
	try {
		return localStorage.getItem(key);
	} catch {
		return null;
	}
}
function save(key: string, value: string) {
	try {
		localStorage.setItem(key, value);
	} catch {
		// Private mode: it holds until the page closes.
	}
}

interface Open {
	note: TrialNote;
	blocks: Block[];
	asked: Asked[];
	decided: Map<string, boolean>;
	records: ReviewRecord[];
	/** What the person changed later was done. */
	since?: boolean;
}

function begin(note: TrialNote): Open {
	const blocks = parseMarkdown(note.text);
	const asked = note.asks.map((ask) => propose(blocks, ask));
	return { note, blocks, asked, decided: new Map(), records: [] };
}

const isToMark = ({ note }: Open) => note === toMark;

/** By decision, not by block. */
function countsOf({ asked, decided }: Open) {
	const counts = { due: 0, yes: 0, no: 0 };
	for (const { id: set, changes } of asked) {
		const groups = new Map(
			changes.map(({ id, group }) => [group, decided.get(keyOf(set, id))]),
		);
		for (const said of groups.values())
			counts[said === undefined ? "due" : said ? "yes" : "no"]++;
	}
	return counts;
}

/* ---------------------------------- page --------------------------------- */

const PAGE = `<div data-part="list" class="ui-screen trial-list">
	<div class="ui-scroll">
		<h1 class="ui-title">AI 的请求</h1>
		<p class="ui-title-note">试用：笔记和 AI 的申请都是编的，改动只留在这个页面里，刷新就没有了</p>
		<h2 class="ui-heading">标记</h2>
		<div class="ui-card ask" data-part="marks"></div>
		<p class="ui-hint">指出哪里要改，附一句话；再打开右上角的对话让 AI 来做。先用一个假的模型，不花钱、什么都不会发出去；也可以在对话顶上换成自己的密钥。</p>
		<h2 class="ui-heading">审阅改动</h2>
		<div class="ui-card ask" data-part="rows"></div>
		<h2 class="ui-heading">打开笔记时</h2>
		<div class="ui-card"><div class="ui-row open">
			<span class="ui-row-label">显示改动</span>
			<div class="ui-segments" data-part="how" role="group" aria-label="打开笔记时怎样显示改动"></div>
		</div></div>
		<p class="ui-hint">自动：手机上先收起，只在边上画彩条；电脑上直接展开。</p>
		<div class="ui-card ui-apart"><div class="ui-row open">
			<span class="ui-row-label">标出自己的修改</span>
			<div class="ui-segments" data-part="own" role="group" aria-label="标出自己的修改"></div>
		</div></div>
		<p class="ui-hint">改动展开时，自己写的也标成红绿黄，可以加备注，和 AI 的一起决定。字马上写进笔记，不会丢。</p>
		<h2 class="ui-heading">可以试试</h2>
		<div class="ui-card"><ul class="tips">
			<li>底部的“编辑、对照、改后”随时可以换，写字时它在键盘工具栏上面</li>
			<li>按住底部的勾或叉，弹出全部接受或全部拒绝</li>
			<li>点别的段落接着写，在最后加一行；写完点一下它，可以加备注</li>
			<li>在“⋯”里看“修改记录”：谁改的、为什么、怎么改的</li>
			<li>接受以后，在“⋯”里撤销，会重新问你</li>
			<li>在“⋯”里点“模拟 AI 连着改几处”：改字、插入、删除、换位置轮着来，可以边看边写</li>
		</ul></div>
		<div class="ui-card again"><button type="button" class="ui-row" data-part="reset">全部重来</button></div>
	</div>
</div>
<div data-part="note" class="ui-screen trial-note" hidden>
	<div class="trial-page" data-part="page"></div>
	<div class="ui-layer">
		<div class="ui-top-left"><div class="ui-glass ui-round"><button type="button" class="ui-btn" data-part="back" aria-label="返回"></button></div></div>
		<div class="ui-top-right"><div class="ui-glass ui-round" data-part="mark-place" hidden><button type="button" class="ui-btn" data-part="mark" aria-label="标记" aria-pressed="false"></button></div><div class="ui-glass ui-round"><button type="button" class="ui-btn" data-part="more" aria-label="更多" aria-expanded="false"></button></div></div>
	</div>
</div>
<div class="ui-toast-place" aria-live="polite"><div class="ui-toast" data-part="toast"></div></div>`;

/** What the three ways to see changes are. */
const LOOKS = zh.app.home.looks;

function element<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	className = "",
	text = "",
) {
	const made = document.createElement(tag);
	if (className) made.className = className;
	if (text) made.textContent = text;
	return made;
}

/** Shows the page in `host`; the result ends it. */
export function startTrial(host: HTMLElement): () => void {
	host.innerHTML = PAGE;
	const part = (name: string) =>
		host.querySelector<HTMLElement>(`[data-part="${name}"]`) as HTMLElement;
	const page = part("page");
	/** What opens over all: a panel that floats is beside the page, not in it. */
	const over = element("div", "trial-over");
	document.body.append(over);
	const root = document.documentElement;
	const theme = () =>
		root.dataset.theme === "light" || root.dataset.theme === "dark"
			? root.dataset.theme
			: "auto";
	const stored = load(KEYS.how);
	let how: How = stored && stored in HOW ? (stored as How) : "auto";
	/** Mark what the person writes as well. */
	let own = load(KEYS.own) !== "no";
	/** Every reason beside the text, or only the current one. */
	let cards: "all" | "current" =
		load(KEYS.cards) === "current" ? "current" : "all";
	const beginAll = () => [toMark, ...notes].map(begin);
	let all = beginAll();
	let editor: FolioInstance | null = null;
	let open: Open | null = null;
	/** The next thing the AI does. */
	let coming = 0;
	let hiding = 0;
	/** What a real host would write to its database. */
	const marked = new Map<string, Mark[]>();
	const without = (doc: string, ids: string[]) =>
		(marked.get(doc) ?? []).filter(({ id }) => !ids.includes(id));
	const stopPretending = pretend();
	const { stickers: names } = zh.app;
	const stickers = demoStickers(
		(key) => names[key.replace("app.stickers.", "") as keyof typeof names],
	);
	const todo = todoPlugin();
	const clipboard = clipboardPlugin();
	const keys = browserKeys("trial-connections");
	/** What was said, by the note. */
	const said = new Map<string, Run[]>();
	const agent = createAgent({
		chat: {
			keys: {
				read: async () => {
					const own = await keys.read();
					return own.some(({ id }) => id === PRETEND.id)
						? own
						: [PRETEND, ...own];
				},
				write: (all) => keys.write(all.filter(({ id }) => id !== PRETEND.id)),
			},
			runs: {
				load: (doc) => said.get(doc) ?? [],
				put: (doc, run) => {
					said.set(doc, [...(said.get(doc) ?? []), run]);
				},
				remove: (doc, ids) => {
					said.set(
						doc,
						(said.get(doc) ?? []).filter(({ id }) => !ids.includes(id)),
					);
				},
			},
		},
		lines: load(KEYS.lines) === "all" ? "all" : "current",
		doc: () => open?.note.id ?? "",
		store: {
			load: (doc) => marked.get(doc) ?? [],
			put: (doc, marks) => {
				const ids = marks.map(({ id }) => id);
				marked.set(doc, [...without(doc, ids), ...marks]);
			},
			remove: (doc, ids) => void marked.set(doc, without(doc, ids)),
		},
	});

	function toast(words: string) {
		part("toast").textContent = words;
		part("toast").dataset.open = "true";
		clearTimeout(hiding);
		hiding = window.setTimeout(() => {
			part("toast").dataset.open = "false";
		}, 2600);
	}

	/* the list */

	function choose<T>(
		place: string,
		options: [T, string][],
		now: T,
		change: (value: T) => void,
	) {
		part(place).replaceChildren(
			...options.map(([value, label]) => {
				const button = element("button", "ui-segment", label);
				button.type = "button";
				button.setAttribute("aria-pressed", String(value === now));
				button.addEventListener("click", () => {
					change(value);
					drawList();
				});
				return button;
			}),
		);
	}

	function rowOf(note: TrialNote, about: string, value: string, due: boolean) {
		const row = element("button", "ui-row");
		row.type = "button";
		const words = element("span", "words");
		words.append(element("b", "", note.title), element("small", "", about));
		row.append(
			words,
			element("span", `ui-row-value${due ? " due" : ""}`, value),
		);
		row.addEventListener("click", () => {
			location.hash = note.id;
		});
		return row;
	}

	function drawList() {
		const marks = marked.get(toMark.id)?.length ?? 0;
		part("marks").replaceChildren(
			rowOf(toMark, toMark.about, marks ? `标了 ${marks} 处` : "试一试", true),
		);
		part("rows").replaceChildren(
			...all
				.filter((state) => !isToMark(state))
				.map((state) => {
					const { note } = state;
					const by = [...new Set(note.asks.map((ask) => ask.by))].join("、");
					const { due, yes, no } = countsOf(state);
					const value = due ? `${due} 处` : `接受 ${yes} · 拒绝 ${no}`;
					return rowOf(note, `${by} · ${note.about}`, value, Boolean(due));
				}),
		);
		choose("how", Object.entries(HOW) as [How, string][], how, (value) => {
			how = value;
			save(KEYS.how, value);
		});
		const onOff: [boolean, string][] = [
			[true, "打开"],
			[false, "关闭"],
		];
		choose("own", onOff, own, (value) => {
			own = value;
			save(KEYS.own, value ? "yes" : "no");
		});
	}

	/* a note */

	function decide({ set, changes, accepted }: ReviewDecision) {
		// What the person wrote is not an ask.
		if (set === "own" || !open) return;
		for (const id of changes) {
			if (accepted === null) open.decided.delete(keyOf(set, id));
			else open.decided.set(keyOf(set, id), accepted);
		}
		const { due, yes, no } = countsOf(open);
		// Otherwise the editor says that one is back to writing.
		if (!due && !own) toast(`都处理完了：接受 ${yes} 处，拒绝 ${no} 处`);
	}

	function close() {
		clearTimeout(coming);
		if (editor && open) open.blocks = editor.getBlocks();
		editor?.destroy();
		editor = null;
		open = null;
		page.replaceChildren();
	}

	/* The window may become a phone's while a note is open. */
	const hovers = matchMedia("(hover: hover)");
	const isWide = () => hovers.matches && window.innerWidth >= 700;
	let fits: boolean | null = null;
	/** The toolbar has the button to mark; without one the page has it. */
	function fit() {
		const marking = Boolean(open && isToMark(open));
		const wide = isWide();
		part("mark-place").hidden = !marking || wide;
		if (marking && wide !== fits) editor?.update({ toolbar: wide });
		fits = wide;
	}

	const reviewOf = (state: Open) => ({
		own,
		cards,
		records: {
			list: async () => state.records,
			add: async (more: ReviewRecord[]) => {
				state.records = [...state.records, ...more];
			},
			remove: async (ids: string[]) => {
				state.records = state.records.filter(({ id }) => !ids.includes(id));
			},
		},
	});

	function show(state: Open) {
		close();
		open = state;
		const place = element("div");
		page.replaceChildren(place);
		const wide = isWide();
		const marking = isToMark(state);
		part("mark").setAttribute("aria-pressed", "false");
		editor = createEditor(place, {
			locale: "zh",
			theme: theme(),
			skin: floatGlass,
			header: false,
			statusbar: false,
			toolbar: marking && wide,
			// Between the page's own buttons: the bottom is for what is reviewed.
			toolbarPlacement: "top",
			// Everything that the AI has a tool for, as on the home page.
			plugins: marking ? [todo, clipboard, agent] : [clipboard],
			stickers,
			versions: marking,
			touchZoom: false,
			onSide(width) {
				for (const each of [host, over])
					each.style.setProperty("--trial-side", `${width}px`);
			},
			settings: { outline: false, width: "narrow" },
			defaultBlocks: state.blocks,
			review: reviewOf(state),
		});
		fit();
		if (marking && !dueOf(state).length) return;
		editor.review.show(dueOf(state), {
			open: how === "open" || (how === "auto" && wide),
			look: "auto",
			onDecide: decide,
		});
	}

	function startAgain(state: Open) {
		const next = begin(state.note);
		// Closed first: it writes down what it still has.
		close();
		marked.delete(state.note.id);
		said.delete(state.note.id);
		all = all.map((each) => (each === state ? next : each));
		show(next);
	}

	/* the AI, and the person */

	/** `step`: that part of the note; without it, what is on the screen. */
	function act(step?: number): string | null {
		if (!editor || !open) return null;
		const due = dueOf(open).flatMap(({ changes }) => changes);
		const next = nextAct(editor.getBlocks(), due, page, { step });
		if (!next) return null;
		const by = open.note.asks[0]?.by ?? "另一个 AI";
		// Who scrolled away the last time is taken along again: it begins anew.
		if (!step && due.length)
			void editor.review.show(dueOf(open), { onDecide: decide });
		open.asked.push({ id: newId(), by, changes: next.changes });
		void editor.review.show(dueOf(open), { onDecide: decide, follow: true });
		return next.said;
	}
	const wait = (ms: number, run: () => void) => {
		clearTimeout(coming);
		coming = window.setTimeout(run, ms);
	};
	const actOnce = () =>
		wait(700, () => {
			const said = act();
			toast(said ? `AI 想${said}` : "这一篇没有可以再改的了");
		});
	/** One after the other, as a real one would. */
	function actOften(step = 0) {
		wait(step ? 3200 : 700, function next() {
			// The one before is still being pointed out.
			if (page.querySelector(".fo-review-frame")) return wait(300, next);
			const said = step < OFTEN ? act(step) : null;
			toast(said ? `AI 想${said}` : "改完了，等你决定");
			if (said) actOften(step + 1);
		});
	}
	/** After the ask: in front of one's eyes, not beforehand. */
	function changeSince(said = "替你改了「纸箱」，删了「冰箱」") {
		if (!editor || !open?.note.since) return;
		open.since = true;
		const blocks = structuredClone(editor.getBlocks());
		open.note.since(editing(blocks));
		editor.setBlocks(blocks);
		toast(said);
	}

	/* the menu */

	type Item = [label: string, icon: IconName, run: () => void, off?: boolean];
	function menu() {
		if (!editor || !open) return;
		const now = editor;
		const state = open;
		const review = now.review.getState();
		const shown = review?.open;
		// Also those of the AI beside the text, which are not in `state`.
		const none = !review?.count;
		const marking = isToMark(state);
		const items: (Item | null)[] = [
			[
				shown ? "收起改动" : "显示改动",
				"copy",
				() => now.review.setOpen(!shown),
				none,
			],
			["修改记录", "list", () => void now.review.openRecords()],
			["编辑、对照、改后是什么", "read", help, none],
		];
		// Beside the text there is only room for them on a wide screen.
		if (window.innerWidth >= 1000)
			items.push([
				cards === "all" ? "只显示当前备注" : "显示全部备注",
				"read",
				() => {
					cards = cards === "all" ? "current" : "all";
					save(KEYS.cards, cards);
					now.update({ review: reviewOf(state) });
				},
			]);
		const lines = agent.getLines() === "all" ? "current" : "all";
		if (marking && window.innerWidth >= 1000)
			items.push([
				lines === "all" ? "显示全部连线" : "只显示点开的连线",
				"read",
				() => {
					agent.setLines(lines);
					save(KEYS.lines, lines);
				},
			]);
		items.push(["撤销", "restore", () => now.undo(), !now.store.state.canUndo]);
		const copy = (format: "rich" | "markdown") => () =>
			void now
				.copy({ format })
				.then((done) => toast(done ? "已经复制" : "没有复制成功"));
		items.push(
			["复制全文", "copy", copy("rich")],
			["复制全文 Markdown", "copy", copy("markdown")],
		);
		if (hovers.matches)
			items.push(["快捷键", "keyboard", () => now.openHelp()]);
		items.push(null, ["模拟 AI 改一处", "bell", actOnce]);
		if (state.note.since)
			items.push([
				marking ? "模拟别处改了前两段" : "模拟我后来又改了",
				"edit",
				() =>
					changeSince(
						marking ? "改了前两段：看看标在那里的还在不在" : undefined,
					),
				state.since || (none && !marking),
			]);
		items.push(
			["模拟 AI 连着改几处", "history", () => actOften()],
			["这一篇重新来", "sync", () => startAgain(state)],
		);

		const scrim = element("div", "scrim");
		const box = element("div", "ui-glass ui-popover ui-menu");
		box.setAttribute("role", "menu");
		const shut = () => {
			part("more").setAttribute("aria-expanded", "false");
			delete box.dataset.open;
			window.removeEventListener("keydown", onKey, true);
			scrim.style.pointerEvents = "none";
			window.setTimeout(() => scrim.remove(), 220);
		};
		for (const item of items) {
			if (!item) {
				box.append(element("hr"));
				continue;
			}
			const [label, icon, run, off] = item;
			const button = element("button", "ui-item");
			button.type = "button";
			button.setAttribute("role", "menuitem");
			button.disabled = Boolean(off);
			button.innerHTML = iconSvg(icon);
			button.append(element("span", "", label));
			button.addEventListener("click", () => {
				shut();
				run();
			});
			box.append(button);
		}
		scrim.append(box);
		scrim.addEventListener("click", (e) => {
			if (e.target === scrim) shut();
		});
		// Of the window: also before the focus is in it.
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== "Escape") return;
			e.preventDefault();
			e.stopPropagation();
			shut();
			part("more").focus({ preventScroll: true });
		};
		window.addEventListener("keydown", onKey, true);
		over.append(scrim);
		part("more").setAttribute("aria-expanded", "true");
		// Two frames, for the way it opens to begin from closed.
		requestAnimationFrame(() =>
			requestAnimationFrame(() => {
				if (scrim.style.pointerEvents) return;
				box.dataset.open = "";
				box
					.querySelector<HTMLElement>("button:not(:disabled)")
					?.focus({ preventScroll: true });
			}),
		);
	}

	function help() {
		const layer = element("div", "ui-overlay");
		layer.dataset.modal = "";
		const place = element("div", "ui-overlay-place");
		const sheet = element("div", "ui-glass ui-sheet");
		sheet.setAttribute("role", "dialog");
		sheet.setAttribute("aria-modal", "true");
		sheet.setAttribute("aria-label", "三种看法");
		sheet.tabIndex = -1;
		const head = element("div", "ui-sheet-head");
		const shut = element("button", "ui-btn");
		shut.type = "button";
		shut.setAttribute("aria-label", "关闭");
		shut.innerHTML = iconSvg("close");
		head.append(element("strong", "", "三种看法"), shut);
		const list = element("dl", "review-help");
		for (const { name, what } of LOOKS.list) {
			const each = element("div");
			each.append(element("dt", "", name), element("dd", "", what));
			list.append(each);
		}
		sheet.append(head, list, element("p", "review-help-note", LOOKS.note));
		place.append(sheet);
		const backdrop = element("div", "ui-backdrop");
		layer.append(backdrop, place);
		const end = () => {
			layer.remove();
			part("more").focus({ preventScroll: true });
		};
		backdrop.addEventListener("click", end);
		shut.addEventListener("click", end);
		layer.addEventListener("keydown", (e) => {
			if (e.key === "Escape") end();
		});
		over.append(layer);
		sheet.focus({ preventScroll: true });
	}

	/* going about: `#meeting` is a note, so that the back button works */

	function go() {
		const state = all.find(({ note }) => `#${note.id}` === location.hash);
		part("list").hidden = Boolean(state);
		part("note").hidden = !state;
		if (state) show(state);
		else {
			close();
			drawList();
		}
	}
	part("back").innerHTML = iconSvg("back");
	part("more").innerHTML = iconSvg("more");
	part("mark").innerHTML = agentIcons.mark;
	// The words that are selected stay so, and the keyboard stays up.
	part("mark").addEventListener("mousedown", (e) => e.preventDefault());
	part("mark").addEventListener("click", () => editor && agent.mark(editor));
	const offMarks = agent.subscribe((on) => {
		part("mark").setAttribute("aria-pressed", String(agent.isPicking(on)));
	});
	part("back").addEventListener("click", () => {
		location.hash = "list";
	});
	part("more").addEventListener("click", menu);
	part("reset").addEventListener("click", () => {
		all = beginAll();
		marked.clear();
		drawList();
		toast("都放回去了");
	});
	window.addEventListener("resize", fit);
	hovers.addEventListener("change", fit);
	window.addEventListener("hashchange", go);
	go();

	return () => {
		window.removeEventListener("hashchange", go);
		window.removeEventListener("resize", fit);
		hovers.removeEventListener("change", fit);
		clearTimeout(hiding);
		close();
		offMarks();
		stopPretending();
		host.replaceChildren();
		over.remove();
	};
}
