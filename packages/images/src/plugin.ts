/** Pictures in a place of the user's own, as a plugin of the editor. */
import { isEmbedded, isHosted } from "./bytes";
import { hostingFor, problemOf, type Records, type Storage } from "./hosting";
import { icons } from "./icons";
import { messages, type Translate } from "./locale";
import { drawManager } from "./manager";
import { type Change, type Editor as Parts, Session } from "./session";
import { drawSettings, esc, sizeText, wordsOf } from "./settings";
import type { HostingError, ImageProvider } from "./types";
import type { Documents } from "./usage";

export interface ImageEditor extends Parts {
	readonly storage: Storage;
	openSide(panel: {
		name: string;
		title: string;
		render(element: HTMLElement): () => void;
		header(element: HTMLElement): () => void;
	}): unknown;
}

/** Written as a method, so that one that asks for the whole editor fits as well. */
type DocumentsOf = { of(editor: ImageEditor): Documents }["of"];

export interface ImageHostingOptions {
	/** In the order they are offered in: `[github(), s3()]`, or your own. */
	providers: readonly ImageProvider[];
	/**
	 * Rows for it in the editor's settings: where pictures go, and those that are
	 * there. Default true; false for a host with settings of its own
	 * (`imageSettings`, `imageManager`) or buttons (`openSettings`, `openManager`).
	 */
	settings?: boolean;
	/**
	 * All documents, also those in the trash, or how to get at them from an
	 * editor (`documentsOf`). Without them pictures that nobody uses are not
	 * known, and cannot be removed.
	 */
	documents?: Documents | DocumentsOf;
}

const NAME = "images";

/** What the line below a picture is given. */
export interface SlotContext {
	block: { id: string; props: Record<string, unknown> };
	editor: ImageEditor;
	readOnly: boolean;
}

/** Below a picture: what the service said is only for where one can do something. */
const shortly = (error: HostingError, t: Translate) =>
	error.problem === "other"
		? wordsOf(error, t)
		: t(`images.problem.${error.problem}`);

export type ImageHostingPlugin = ReturnType<typeof imageHosting>;

/**
 * ```ts
 * createEditor("#editor", { plugins: [imageHosting({ providers: [github(), s3()] })] });
 * ```
 */
export function imageHosting({
	providers,
	settings = true,
	documents,
}: ImageHostingOptions) {
	const sessions = new WeakMap<object, Session>();
	const sessionOf = (editor: ImageEditor) => sessions.get(editor.store);
	const hostingOf = ({ storage }: ImageEditor) =>
		hostingFor(storage, providers);
	const target = (editor: ImageEditor) => {
		const [block] = editor.getTargets();
		return block?.type === "image" ? block : undefined;
	};

	const documentsFor = (editor: ImageEditor) =>
		typeof documents !== "function"
			? documents
			: // It is not kept, so nobody knows what is in the others.
				editor.storageKey
				? documents(editor)
				: undefined;

	/** What this document has, and whether it is left out. */
	function drawDocument(el: HTMLElement, session: Session) {
		const { editor, hosting } = session;
		const { t } = editor;
		const draw = () => {
			const { left, total, isLeftOut } = session;
			const pictures = session.embedded();
			const count = new Set(pictures.map(({ src }) => src)).size;
			const size = sizeText(session.size());
			// Without a place to go to there is nothing to do.
			el.hidden = !hosting.isOn || editor.isReadOnly();
			el.innerHTML = `<h3>${t("images.thisDocument")}</h3>
	<div class="im-row"><span role="status">${
		left
			? t("images.progress", { done: total - left, total })
			: count
				? t(count === 1 ? "images.count_one" : "images.count", { count, size })
				: t("images.none")
	}</span>${left ? `<button type="button" data-do="stop">${t("images.stop")}</button>` : count ? `<button type="button" data-do="all">${t("images.sendAll")}</button>` : ""}</div>
	${session.knowsDocument ? `<button type="button" class="im-row im-switch" role="switch" aria-checked="${isLeftOut}" data-do="out"><span>${t("images.leaveOut")}</span><i></i></button>` : ""}`;
		};
		el.addEventListener("click", (e) => {
			const button = (e.target as Element).closest<HTMLElement>("[data-do]");
			if (button?.dataset.do === "all") session.sendAll();
			else if (button?.dataset.do === "stop") session.stop();
			else if (button?.dataset.do === "out")
				void session.leaveOut(!session.isLeftOut).catch(console.error);
		});
		draw();
		return session.subscribe(draw);
	}

	const openPanel = (
		editor: ImageEditor,
		name: string,
		title: string,
		fill: (page: HTMLElement) => (() => void)[],
	) =>
		editor.openSide({
			name,
			title,
			header(element) {
				const words = document.createElement("h2");
				words.className = "im-title";
				words.textContent = editor.t(title);
				element.append(words);
				return () => words.remove();
			},
			render(element) {
				const page = document.createElement("div");
				page.className = "im-panel";
				element.append(page);
				const ends = fill(page);
				return () => {
					for (const end of ends) end();
					page.remove();
				};
			},
		});

	const open = (editor: ImageEditor) => {
		const session = sessionOf(editor);
		if (session)
			openPanel(editor, NAME, "images.title", (page) => {
				const settings = document.createElement("div");
				const here = document.createElement("section");
				here.className = "im";
				page.append(settings, here);
				const { hosting } = session;
				return [
					drawSettings(settings, hosting, editor.locale, editor.t),
					drawDocument(here, session),
				];
			});
	};

	const openManager = async (editor: ImageEditor) => {
		const hosting = hostingOf(editor);
		// Asked for as the page opens: what is kept may not be read yet.
		await hosting.ready;
		if (hosting.canManage)
			openPanel(editor, `${NAME}/manage`, "images.manage", (page) => [
				drawManager(page, {
					hosting,
					storage: editor.storage,
					documents: documentsFor(editor),
					locale: editor.locale,
					t: editor.t,
				}),
			]);
	};

	/** What went wrong with taking one back; it goes with the next change of it. */
	const notTaken = new Map<string, { src: unknown; words: string }>();
	const takeBack = async (editor: ImageEditor) => {
		const block = target(editor);
		if (!block) return;
		notTaken.delete(block.id);
		try {
			await sessionOf(editor)?.takeBack(block.id);
		} catch (error) {
			const why = shortly(problemOf(error), editor.t);
			const words = editor.t("images.notTaken", { why });
			notTaken.set(block.id, { src: block.props.src, words });
		}
		editor.refresh();
	};

	const troubleOf = ({ block, editor, readOnly }: SlotContext) => {
		if (readOnly) return null;
		const { src } = block.props;
		const back = notTaken.get(block.id);
		if (back?.src === src) return { words: back?.words ?? "", retry: false };
		const error = sessionOf(editor)?.errorOf(src);
		if (!error) return null;
		const why = shortly(error, editor.t);
		return { words: editor.t("images.failed", { why }), retry: true };
	};

	/** Of the picture that is selected, while it is on its way. */
	const wayOf = (editor: ImageEditor) =>
		sessionOf(editor)?.wayOf(target(editor)?.props.src);

	return {
		name: NAME,
		messages,
		data: [
			{
				id: "images/settings",
				title: "images.title",
				records: [
					{ name: "images/settings" },
					{ name: "images/notes" },
					{ name: "images/waiting" },
					{ name: "images/sent" },
					{ name: "images/cleaned" },
					{ name: "images/seen" },
				],
			},
			{
				id: "images/keys",
				title: "images.keys",
				secret: true,
				records: [{ name: "images/secrets" }],
			},
		],
		extend: {
			image: {
				slots: {
					/** Only where something went wrong: what works needs no words. */
					below: {
						render(el: HTMLElement, first: SlotContext) {
							let ctx = first;
							const draw = () => {
								const trouble = troubleOf(ctx);
								el.innerHTML = trouble
									? `<p class="im-trouble" role="status">${esc(trouble.words)}${trouble.retry ? ` <button type="button">${ctx.editor.t("images.retry")}</button>` : ""}</p>`
									: "";
							};
							const press = (e: Event) => {
								if ((e.target as Element).closest("button"))
									sessionOf(ctx.editor)?.again();
							};
							el.addEventListener("click", press);
							draw();
							return {
								update(next: SlotContext) {
									ctx = next;
									draw();
								},
								destroy: () => el.removeEventListener("click", press),
							};
						},
						watch(
							editor: ImageEditor,
							block: { id: string; props: Record<string, unknown> },
						) {
							const readOnly = editor.isReadOnly();
							return troubleOf({ block, editor, readOnly })?.words ?? "";
						},
					},
				},
			},
		},
		buttons: [
			{
				key: "imageSend",
				title: "images.sendAll",
				icon: icons.send,
				in: { image: { before: "download" } },
				visible: (editor: ImageEditor) =>
					hostingOf(editor).isOn && isEmbedded(target(editor)?.props.src),
				disabled: (editor: ImageEditor) => Boolean(wayOf(editor)),
				/** A ring in place of the cloud: how much of it is there. */
				state(editor: ImageEditor) {
					const way = wayOf(editor);
					if (!way) return null;
					if (way.at !== "sending" || way.done === undefined)
						return {
							title: editor.t(`images.${way.at}`),
							progress: true as const,
						};
					const percent = Math.round(way.done * 100);
					return {
						title: editor.t("images.sent", { percent }),
						progress: way.done,
					};
				},
				onClick(editor: ImageEditor) {
					const block = target(editor);
					hostingOf(editor).retry();
					if (block) sessionOf(editor)?.send([block.id], true);
				},
			},
			{
				key: "imageTakeBack",
				title: "images.takeBack",
				icon: icons.back,
				in: { image: { before: "download" } },
				visible: (editor: ImageEditor) =>
					hostingOf(editor).isOn && isHosted(target(editor)?.props.src),
				onClick: (editor: ImageEditor) => void takeBack(editor),
			},
		],
		// Nothing that is put into a document: so not in the menu for that.
		settings: settings
			? [
					{
						label: "images.title",
						value: (editor: ImageEditor) => {
							const { chosen } = hostingOf(editor);
							return chosen ? chosen.name : editor.t("images.inDocument");
						},
						open,
					},
					{
						label: "images.manage",
						visible: (editor: ImageEditor) => hostingOf(editor).canManage,
						value: (editor: ImageEditor) => {
							const { count } = hostingOf(editor).state;
							return count === undefined ? "" : String(count);
						},
						open: (editor: ImageEditor) => void openManager(editor),
					},
				]
			: undefined,
		onChange(change: Change, editor: ImageEditor) {
			sessionOf(editor)?.changed(change);
		},
		setup(editor: ImageEditor) {
			const session = new Session(
				editor,
				hostingOf(editor),
				<T>(name: string, doc: string): Records<T> =>
					editor.storage.collection<T>(name, { doc }),
			);
			sessions.set(editor.store, session);
			const end = session.begin();
			return () => {
				end();
				sessions.delete(editor.store);
			};
		},

		/** Where pictures go, and those of this document: for a button of your own. */
		openSettings: open,
		/** The pictures that are there; nothing where one cannot look at them. */
		openManager,
		/** All that are in the document itself, to the place that was chosen. */
		sendAll: (editor: ImageEditor) => sessionOf(editor)?.sendAll(),
	};
}
