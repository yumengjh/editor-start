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
import {
	makeChanges,
	type ReviewChange,
} from "../../../packages/folio/src/review";
import type {
	ReviewDecision,
	ReviewRecord,
} from "../../../packages/folio/src/review/types";
import { nextAct } from "./acts";
import { type Ask, type Editing, notes, type TrialNote } from "./notes";
import "./trial.css";

/*
 * Reviewing what an AI proposes, to try out: made-up notes, made-up asks, the
 * real editor. Nothing is kept but three choices of how to show it.
 */

const HOW = { auto: "自动", open: "展开", closed: "收起" } as const;
type How = keyof typeof HOW;
const KEYS = { how: "trial-how", own: "trial-own", cards: "trial-cards" };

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

/* ---------------------------------- asks --------------------------------- */

/** Changes a copy of the blocks; a block is found by some words in it. */
function editing(blocks: Block[]): Editing {
	const at = (text: string) => {
		const index = blocks.findIndex((block) =>
			JSON.stringify(block).includes(text),
		);
		if (index < 0) throw new Error(`There is no block with: ${text}`);
		return index;
	};
	return {
		get: (text) => blocks[at(text)],
		say(text, next) {
			blocks[at(text)].content = parseMarkdown(next)[0].content;
		},
		swap(text, from, to) {
			for (const run of blocks[at(text)].content ?? [])
				if ("text" in run && run.text) run.text = run.text.replace(from, to);
		},
		remove(text) {
			blocks.splice(at(text), 1);
		},
		after(text, markdown) {
			blocks.splice(at(text) + 1, 0, ...parseMarkdown(markdown));
		},
		move(text, behind) {
			const [block] = blocks.splice(at(text), 1);
			blocks.splice(at(behind) + 1, 0, block);
		},
	};
}

interface Asked {
	id: string;
	by: string;
	changes: ReviewChange[];
}
let made = 0;

function propose(blocks: Block[], ask: Ask): Asked {
	const wanted = structuredClone(blocks);
	ask.edit(editing(wanted));
	const changes = makeChanges(blocks, wanted).map((change) => {
		const words = JSON.stringify(change.after ?? change.before);
		const said = ask.why?.find(([part]) => words.includes(part));
		const group = (ask.together ?? []).findIndex((parts) =>
			parts.some((part) => words.includes(part)),
		);
		return {
			...change,
			...(said && { why: said[1] }),
			...(group >= 0 && { group: `together-${group}` }),
		};
	});
	return { id: `ask-${++made}`, by: ask.by, changes };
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

const keyOf = (set: string, change: string) => `${set}/${change}`;
const dueOf = ({ asked, decided }: Open): Asked[] =>
	asked
		.map((set) => ({
			...set,
			changes: set.changes.filter(({ id }) => !decided.has(keyOf(set.id, id))),
		}))
		.filter(({ changes }) => changes.length);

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
		<div class="ui-top-right"><div class="ui-glass ui-round"><button type="button" class="ui-btn" data-part="more" aria-label="更多" aria-expanded="false"></button></div></div>
	</div>
</div>
<div class="ui-toast-place" aria-live="polite"><div class="ui-toast" data-part="toast"></div></div>`;

/** What the three ways to see changes are. */
const LOOKS = [
	[
		"编辑",
		"笔记现在的样子，不是改之前：AI 的改动还没进来，你自己写的已经存在里面。页边的彩条是还没决定的地方。在这里写字不标记。",
	],
	[
		"对照",
		"红绿黄蓝标出每一处改动，一处一处接受或拒绝；按住 ✓ 或 ✕ 处理全部。AI 写的也能改：选中后再点一下。自己写的字也会标出来，要看原来的字，看划掉的红字。",
	],
	[
		"改后",
		"预览全部接受以后的样子，笔记还没有变。点「全部接受」或「全部拒绝」才算数。",
	],
];
const LOOKS_NOTE =
	"切换只是换个看法，不会接受或拒绝任何一处。有的要你来选：提出之后那一段又被改过或删掉了，或者同一段有几种合不到一起的改法。这种不会自动接受，「改后」里先不变，下面用虚线框写明原因，点「去选」就到「对照」的那一处。";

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
	let all = notes.map(begin);
	let editor: FolioInstance | null = null;
	let open: Open | null = null;
	/** The next thing the AI does. */
	let coming = 0;
	let hiding = 0;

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

	function drawList() {
		part("rows").replaceChildren(
			...all.map((state) => {
				const { note } = state;
				const row = element("button", "ui-row");
				row.type = "button";
				const words = element("span", "words");
				const by = [...new Set(note.asks.map((ask) => ask.by))].join("、");
				words.append(
					element("b", "", note.title),
					element("small", "", `${by} · ${note.about}`),
				);
				const { due, yes, no } = countsOf(state);
				const value = due ? `${due} 处` : `接受 ${yes} · 拒绝 ${no}`;
				row.append(
					words,
					element("span", `ui-row-value${due ? " due" : ""}`, value),
				);
				row.addEventListener("click", () => {
					location.hash = note.id;
				});
				return row;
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

	function show(state: Open) {
		close();
		open = state;
		const place = element("div");
		page.replaceChildren(place);
		editor = createEditor(place, {
			locale: "zh",
			theme: theme(),
			skin: floatGlass,
			header: false,
			statusbar: false,
			toolbar: false,
			versions: false,
			touchZoom: false,
			settings: { outline: false, width: "narrow" },
			defaultBlocks: state.blocks,
			review: {
				own,
				cards,
				records: {
					list: async () => state.records,
					add: async (more) => {
						state.records = [...state.records, ...more];
					},
					remove: async (ids) => {
						state.records = state.records.filter(({ id }) => !ids.includes(id));
					},
				},
			},
		});
		const wide = matchMedia("(hover: hover) and (min-width: 700px)").matches;
		editor.review.show(dueOf(state), {
			open: how === "open" || (how === "auto" && wide),
			look: "auto",
			onDecide: decide,
		});
	}

	function startAgain(state: Open) {
		const next = begin(state.note);
		all = all.map((each) => (each === state ? next : each));
		show(next);
	}

	/* the AI, and the person */

	function act(): string | null {
		if (!editor || !open) return null;
		const due = dueOf(open).flatMap(({ changes }) => changes);
		const next = nextAct(editor.getBlocks(), due, page);
		if (!next) return null;
		const { by } = open.note.asks[0];
		open.asked.push({ id: `ask-${++made}`, by, changes: next.changes });
		editor.review.show(dueOf(open), { onDecide: decide });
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
	function actOften(left = 7) {
		wait(left === 7 ? 700 : 3200, function next() {
			// The one before is still being pointed out.
			if (page.querySelector(".fo-review-frame")) return wait(300, next);
			const said = left ? act() : null;
			toast(said ? `AI 想${said}` : "改完了，等你决定");
			if (said) actOften(left - 1);
		});
	}
	/** After the ask: in front of one's eyes, not beforehand. */
	function changeSince() {
		if (!editor || !open?.note.since) return;
		open.since = true;
		const blocks = structuredClone(editor.getBlocks());
		open.note.since(editing(blocks));
		editor.setBlocks(blocks);
		toast("替你改了「纸箱」，删了「冰箱」");
	}

	/* the menu */

	type Item = [label: string, icon: IconName, run: () => void, off?: boolean];
	function menu() {
		if (!editor || !open) return;
		const now = editor;
		const state = open;
		const shown = now.review.getState()?.open;
		const none = !countsOf(state).due;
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
					show(state);
				},
			]);
		items.push(
			["撤销", "restore", () => now.undo(), !now.store.state.canUndo],
			null,
			["模拟 AI 改一处", "bell", actOnce],
		);
		if (state.note.since)
			items.push([
				"模拟我后来又改了",
				"edit",
				changeSince,
				state.since || none,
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
		scrim.addEventListener("keydown", (e) => {
			if (e.key !== "Escape") return;
			shut();
			part("more").focus({ preventScroll: true });
		});
		host.append(scrim);
		part("more").setAttribute("aria-expanded", "true");
		// Two frames, for the way it opens to begin from closed.
		requestAnimationFrame(() =>
			requestAnimationFrame(() => {
				box.dataset.open = "";
				box
					.querySelector<HTMLElement>("button:not(:disabled)")
					?.focus({ preventScroll: true });
			}),
		);
	}

	function help() {
		const over = element("div", "ui-overlay");
		over.dataset.modal = "";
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
		for (const [name, what] of LOOKS) {
			const each = element("div");
			each.append(element("dt", "", name), element("dd", "", what));
			list.append(each);
		}
		sheet.append(head, list, element("p", "review-help-note", LOOKS_NOTE));
		place.append(sheet);
		const backdrop = element("div", "ui-backdrop");
		over.append(backdrop, place);
		const end = () => {
			over.remove();
			part("more").focus({ preventScroll: true });
		};
		backdrop.addEventListener("click", end);
		shut.addEventListener("click", end);
		over.addEventListener("keydown", (e) => {
			if (e.key === "Escape") end();
		});
		host.append(over);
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
	part("back").addEventListener("click", () => {
		location.hash = "list";
	});
	part("more").addEventListener("click", menu);
	part("reset").addEventListener("click", () => {
		all = notes.map(begin);
		drawList();
		toast("都放回去了");
	});
	window.addEventListener("hashchange", go);
	go();

	return () => {
		window.removeEventListener("hashchange", go);
		clearTimeout(hiding);
		close();
		host.replaceChildren();
	};
}
