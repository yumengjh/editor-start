import type { ViewContext } from "./chat";
import { type AgentEditor, make, type SidePanel } from "./editor";
import { storedRuns } from "./kept";
import type { Loading } from "./loading";
import type { Session } from "./plugin";
import { isPredicting } from "./predicting";
import type { Tool } from "./run/host";
import type { SettingStore } from "./run/settings";
import type { RunStore, TalkHost } from "./run/talk";
import type { ToolUse } from "./run/tried";
import type { Command, KeyStore, Run, Talk } from "./run/types";

export interface ChatOptions {
	/** Where connections with their keys are kept. Default: the editor's `storage`. */
	keys?: KeyStore;
	/**
	 * Where conversations are kept. Default: the editor's `storage`, when it is
	 * known which document it is; else only in memory.
	 */
	runs?: RunStore;
	/**
	 * Where instructions, memory, skills and outside tools are kept, for all
	 * documents. Default: the editor's `storage`.
	 */
	settings?: SettingStore;
	/** More for the "/" menu. */
	commands?: Command[];
	/** More that the model can do. */
	tools?(editor: AgentEditor): Tool[];
	/**
	 * How agents outside got on with the tools, of the last 30 days, if the host
	 * knows of any: shown in the settings, for whoever makes the tools.
	 */
	toolUse?(): Promise<readonly ToolUse[]>;
	/**
	 * A star and light along the edges while the conversation is fetched, when
	 * that takes longer than 0.3 s. Default true; false: only words.
	 */
	loading?: boolean;
}

export const NAME = "agent";
/** The key of its button. */
export const BUTTON = "agentChat";

type Loaded = typeof import("./chat/side");
let loading: Promise<Loaded> | undefined;
/** All of the conversation is fetched when it is first wanted. */
const load = () => {
	loading ??= import("./chat/side").catch((error) => {
		// The network may be back the next time.
		loading = undefined;
		throw error;
	});
	return loading;
};

/** Quicker than that, nothing is shown. */
const QUIET_MS = 300;
/** With the star it is said in words when it takes long. */
const WORDS_MS = 3000;

/** What is seen in the panel until the conversation is there. */
function wait(element: HTMLElement, words: string, star: boolean) {
	const box = element.closest<HTMLElement>(".fo-side-box") ?? element;
	const place = make("div", "ya-loading");
	place.setAttribute("role", "status");
	const drawn = star ? import("./loading").catch(() => null) : null;
	let view: Loading | null = null;
	let over = false;
	let later: ReturnType<typeof setTimeout> | undefined;
	const say = () => place.append(make("p", "ya-loading-words", words));
	const timer = setTimeout(async () => {
		box.append(place);
		const loaded = await drawn;
		if (over) return;
		view = loaded?.drawLoading(place, box) ?? null;
		if (view) later = setTimeout(say, WORDS_MS);
		else say();
	}, QUIET_MS);
	const stop = () => {
		over = true;
		clearTimeout(timer);
		clearTimeout(later);
		place.querySelector("p")?.remove();
	};
	return {
		ready() {
			stop();
			if (view) view.ready();
			else place.remove();
		},
		end() {
			stop();
			view?.end();
			place.remove();
		},
	};
}

type Draw = (loaded: Loaded, context: ViewContext) => { destroy(): void };

/** How it stands with a mark, for its number and its card. */
export interface MarkState {
	/** Something was said there: the card goes on with that. */
	asked: boolean;
	busy: boolean;
	/** In a few words; empty: there is nothing to wait for, nor to see. */
	status: string;
	/** Something came of it while its card was closed. */
	news: boolean;
	/** Blocks with changes that are to be decided on. */
	joins: readonly string[];
}

const QUIET: MarkState = {
	asked: false,
	busy: false,
	status: "",
	news: false,
	joins: [],
};
const PRELOAD_MS = 1200;

/** The conversation about the document of one editor, and the panel it is in. */
export class Conversation {
	private host: TalkHost | null = null;
	private loaded: Loaded | null = null;
	private readonly drawn = new Set<() => void>();
	private readonly panel: SidePanel;
	private wanted = false;
	private ended = false;
	private drawnStates = "";
	/** By a run beside the text: whether it was over when last looked at. */
	private readonly over = new Map<string, boolean>();
	private readonly unseen = new Set<string>();
	private preloading?: ReturnType<typeof setTimeout>;

	constructor(
		private readonly session: Session,
		private readonly options: ChatOptions,
	) {
		const { editor } = session;
		this.panel = {
			name: NAME,
			title: "agent.chat.title",
			onClose: () => session.tell(),
			from: () => editor.root?.querySelector(`[data-item="${BUTTON}"]`) ?? null,
			header: (element) => {
				const stop = this.draw(element, ({ drawChatHeader }, context) =>
					drawChatHeader(element, context),
				);
				element.addEventListener("keydown", this.onKey);
				return () => {
					element.removeEventListener("keydown", this.onKey);
					stop();
				};
			},
			render: (element) => {
				const waiting = this.host?.isRead()
					? null
					: wait(
							element,
							editor.t("agent.chat.loading"),
							options.loading ?? true,
						);
				const stop = this.draw(
					element,
					({ drawChat }, context) => {
						const chat = drawChat(element, context);
						if (this.wanted) chat.focus();
						this.wanted = false;
						waiting?.ready();
						return chat;
					},
					() => waiting?.end(),
				);
				element.addEventListener("keydown", this.onKey);
				return () => {
					element.removeEventListener("keydown", this.onKey);
					waiting?.end();
					stop();
				};
			},
		};
	}

	/** The document's shortcuts do not reach into the panel: the same ones. */
	private readonly onKey = (event: KeyboardEvent) => {
		const { metaKey, ctrlKey, altKey, shiftKey } = event;
		if (!(metaKey || ctrlKey) || shiftKey || event.isComposing) return;
		const key = event.key.toLowerCase();
		const { session } = this;
		if (key === "j" && !altKey) session.editor.closeSide();
		else if (key === "." && !altKey) this.stop(true);
		else if (altKey && key === "arrowdown") session.step(1);
		else if (altKey && key === "arrowup") session.step(-1);
		else return;
		event.preventDefault();
		event.stopPropagation();
	};

	/**
	 * Stops what one looks at: in the panel (`here`) the conversation, else the
	 * open card; and where that is at rest, everything that is at work.
	 */
	stop(here = false): boolean {
		const talk = this.host?.talk;
		if (!talk) return false;
		const work = talk
			.runs()
			.filter(({ state }) => state === "running" || state === "waiting");
		const open = this.session.open?.id;
		const mine = here
			? work.find(({ where }) => where === "side")
			: work.find((run) => run.id === (open && talk.worksOn(open)?.id));
		for (const { id } of mine ? [mine] : work) talk.stop(id);
		return work.length > 0;
	}

	get isOpen() {
		return this.session.editor.getSide() === NAME;
	}

	toggle() {
		const { editor } = this.session;
		if (this.isOpen) return editor.closeSide();
		// A keyboard that comes up by itself would cover half of what one opened.
		this.openPanel(!matchMedia("(pointer: coarse)").matches);
	}

	private openPanel(focus: boolean) {
		if (this.isOpen) return;
		this.wanted = focus;
		this.session.editor.openSide(this.panel);
		this.session.tell();
	}

	/* ------------------------------ at the marks ----------------------------- */

	/** As soon as it is there; null: it could not be fetched, or is over. */
	async ready(): Promise<{ loaded: Loaded; context: ViewContext } | null> {
		try {
			this.loaded ??= await load();
		} catch {
			return null;
		}
		return this.now();
	}

	/** If it is there already. */
	now(): { loaded: Loaded; context: ViewContext } | null {
		const { loaded } = this;
		if (!loaded || this.ended) return null;
		return { loaded, context: this.contextOf(loaded) };
	}

	private contextOf(loaded: Loaded): ViewContext {
		const { t, locale } = this.session.editor;
		return {
			t,
			locale,
			talk: this.talkOf(loaded),
			showMarks: () => this.session.toggleList(() => this.openPanel(false)),
		};
	}

	/** What was said at marks before is there when one opens them. */
	preload() {
		clearTimeout(this.preloading);
		this.preloading = setTimeout(() => {
			// Small, and too late when it is fetched along with the conversation.
			if (!this.loaded && (this.options.loading ?? true))
				void import("./loading").catch(() => null);
			const { list, editor } = this.session;
			if (list.marks.length || isPredicting(editor.storage?.device))
				void this.ready();
		}, PRELOAD_MS);
	}

	/** Says something at a mark, or works through several, and helps with a key. */
	async say(what: { at: string; text: string } | { marks: string[] }) {
		const ready = await this.ready();
		const { editor, bottom } = this.session;
		if (!ready) {
			if (this.ended) return;
			bottom.notice({
				text: editor.t("agent.chat.fail.offline"),
				action: editor.t("agent.chat.again"),
				run: () => void this.say(what),
				end() {},
			});
			return;
		}
		const { talk } = ready.context;
		if ("at" in what) ready.loaded.sayAt(talk, what.at, what.text);
		else {
			talk.send({ text: "", marks: what.marks });
			// On a phone it would cover them: there each says how far it is.
			if (!matchMedia("(pointer: coarse)").matches) this.openPanel(false);
		}
		const { host } = this;
		void host?.whenRead.then(() => {
			if (this.host === host && !talk.connection()) this.openPanel(true);
		});
	}

	/** Its page in the panel, from elsewhere. */
	async show(page: "settings" | "predict") {
		this.openPanel(false);
		const ready = await this.ready();
		if (ready) ready.loaded.viewOf(ready.context.talk).go({ at: page });
	}

	/** Words that could come next, at once: pressed again, others. */
	async predict() {
		const { editor, bottom } = this.session;
		const say = (key: string, page?: boolean) =>
			bottom.notice({
				text: editor.t(`agent.predict.${key}`),
				action: editor.t(page ? "agent.predict.set" : "agent.predict.again"),
				run: () => void (page ? this.show("predict") : this.predict()),
				end() {},
			});
		const ready = await this.ready();
		if (this.ended) return;
		if (!ready) return say("failed");
		await this.host?.whenRead;
		const came = await ready.context.talk.predict.now();
		if (this.ended || came === "shown" || came === "left") return;
		say(came, came === "none");
	}

	/** Something is asked in the conversation from elsewhere on the page. */
	async ask(what: { text: string; prompt?: string }) {
		this.openPanel(false);
		const ready = await this.ready();
		// Else the panel itself says that it could not be fetched.
		ready?.context.talk.send(what);
	}

	/** Its card was opened. */
	seen(mark: string) {
		this.unseen.delete(mark);
		void this.ready();
	}

	stateOf(mark: string): MarkState {
		const { loaded } = this;
		const talk = this.host?.talk;
		if (!talk || !loaded) return QUIET;
		const { t } = this.session.editor;
		const line = (run: Run) => loaded.lineOf(run, talk.tally(run), t);
		const runs = talk.at(mark);
		const run = talk.worksOn(mark);
		const joins = talk.waitsFor(mark);
		const last = runs[runs.length - 1];
		const news = this.unseen.has(mark);
		return {
			asked: runs.length > 0,
			busy: run?.state === "running",
			status: run
				? line(run)
				: joins.length
					? t("agent.chat.toSee", { count: joins.length })
					: news && last
						? line(last)
						: "",
			news,
			joins,
		};
	}

	/** Draws the marks anew, if it stands otherwise with one of them. */
	private readonly look = () => {
		const { session, host } = this;
		if (this.ended || !host) return;
		const { marks } = session.list;
		for (const { id } of marks)
			for (const { id: run, state } of host.talk.at(id)) {
				const over = state !== "waiting" && state !== "running";
				if (over && this.over.get(run) === false && session.open?.id !== id)
					this.unseen.add(id);
				this.over.set(run, over);
			}
		const states = JSON.stringify(marks.map(({ id }) => this.stateOf(id)));
		if (states === this.drawnStates) return;
		this.drawnStates = states;
		session.redraw();
	};

	/**
	 * Draws now, or as soon as it is there and the connections are read; and anew
	 * for another document. With `onFail` it is said there when it could not be
	 * fetched.
	 */
	private draw(
		element: HTMLElement,
		make_: Draw,
		onFail?: () => void,
	): () => void {
		let view: { destroy(): void } | null = null;
		let over = false;
		const again = () => {
			view?.destroy();
			view = null;
			element.replaceChildren();
			if (over || !this.loaded) return;
			const context = this.contextOf(this.loaded);
			const { host } = this;
			// Else one is asked for a key that is there already, for a moment.
			if (host && !host.isRead()) {
				void host.whenRead.then(() => {
					if (!over && !view && this.host === host) again();
				});
				return;
			}
			view = make_(this.loaded, context);
		};
		this.drawn.add(again);
		if (this.loaded) again();
		else
			load().then(
				(loaded) => {
					this.loaded = loaded;
					if (!over && !view) again();
				},
				() => {
					if (over || !onFail) return;
					onFail();
					const words = this.session.editor.t("agent.chat.fail.offline");
					element.replaceChildren(make("p", "ya-chat-away", words));
				},
			);
		return () => {
			over = true;
			this.drawn.delete(again);
			view?.destroy();
		};
	}

	private talkOf({
		createTalk,
		browserKeys,
		storedKeys,
		storedSettings,
		engine,
	}: Loaded): Talk {
		if (this.host) return this.host.talk;
		const { session, options } = this;
		const { editor } = session;
		const { doc } = session.list;
		const { storage } = editor;
		this.host = createTalk({
			editor,
			doc,
			keys: options.keys ?? (storage ? storedKeys(storage) : browserKeys()),
			runs: options.runs ?? (storage && doc ? storedRuns(storage) : undefined),
			settings: options.settings ?? (storage && storedSettings(storage)),
			isLocal: !options.settings && storage?.isLocal !== false,
			commands: options.commands,
			tools: options.tools,
			toolUse: options.toolUse,
			engine,
			marks: {
				all: () => session.list.marks,
				add: (places, note) => session.addAs("ai", places, note),
				change: (id, to) => session.changeAs(id, to),
				remove: (ids) => session.removeAs(ids),
				isWriting: (id) => session.isWriting(id),
				settle: (id) => session.settle(id),
				open: (id) => session.openMark(id),
			},
			onAnother: () => void this.predict(),
			// The buttons at the bottom are about what one has open.
			onShown: (mark) => {
				const [block] = this.host?.talk.waitsFor(mark) ?? [];
				if (block && session.open?.id === mark) editor.review.goTo(block);
			},
			onGo: () => {
				// Where the caret is, the text is shown without what is proposed.
				const active = document.activeElement;
				if (
					active instanceof HTMLElement &&
					active.closest("[data-rich]") &&
					editor.root?.contains(active)
				)
					active.blur();
				// From below it covers what one wants to see.
				if (editor.root?.dataset.side === "sheet") editor.closeSide();
			},
		});
		this.host.talk.subscribe(this.look);
		this.look();
		return this.host.talk;
	}

	/** Marks changed. */
	changed() {
		this.host?.changed();
	}

	/** Another document is there. */
	turn() {
		this.host?.end();
		this.host = null;
		this.over.clear();
		this.unseen.clear();
		this.drawnStates = "";
		this.preload();
		for (const again of [...this.drawn]) again();
	}

	end() {
		if (this.ended) return;
		this.ended = true;
		clearTimeout(this.preloading);
		if (this.isOpen) this.session.editor.closeSide();
		this.host?.end();
		this.host = null;
	}
}
