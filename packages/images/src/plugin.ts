/** Pictures in a place of the user's own, as a plugin of the editor. */
import { isEmbedded, isHosted } from "./bytes";
import { Hosting, problemOf, type Records, type Storage } from "./hosting";
import { icons } from "./icons";
import { messages, type Translate } from "./locale";
import { type Change, type Editor as Parts, Session } from "./session";
import { drawSettings, esc, wordsOf } from "./settings";
import type { HostingError, ImageProvider } from "./types";

export interface ImageEditor extends Parts {
	readonly storage: Storage;
	openSide(panel: {
		name: string;
		title: string;
		render(element: HTMLElement): () => void;
		header(element: HTMLElement): () => void;
	}): unknown;
}

export interface ImageHostingOptions {
	/** In the order they are offered in: `[github(), s3()]`, or your own. */
	providers: readonly ImageProvider[];
	/**
	 * A row for it in the editor's settings. Default true; false for a host that
	 * has a page of its own (`drawSettings`), or a button (`openSettings`).
	 */
	settings?: boolean;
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

function sizeText(bytes: number) {
	return bytes < 1e6
		? `${Math.max(1, Math.round(bytes / 1e3))} KB`
		: `${(bytes / 1e6).toFixed(1)} MB`;
}

export type ImageHostingPlugin = ReturnType<typeof imageHosting>;

/**
 * ```ts
 * createEditor("#editor", { plugins: [imageHosting({ providers: [github(), s3()] })] });
 * ```
 */
export function imageHosting({
	providers,
	settings = true,
}: ImageHostingOptions) {
	const hostings = new WeakMap<object, Hosting>();
	const sessions = new WeakMap<object, Session>();
	const sessionOf = (editor: ImageEditor) => sessions.get(editor.store);
	const hostingOf = ({ storage }: ImageEditor) => {
		const hosting = hostings.get(storage) ?? new Hosting(storage, providers);
		hostings.set(storage, hosting);
		return hosting;
	};
	const target = (editor: ImageEditor) => {
		const [block] = editor.getTargets();
		return block?.type === "image" ? block : undefined;
	};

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

	const open = (editor: ImageEditor) => {
		const session = sessionOf(editor);
		if (!session) return;
		editor.openSide({
			name: NAME,
			title: "images.title",
			header(element) {
				const title = document.createElement("h2");
				title.className = "im-title";
				title.textContent = editor.t("images.title");
				element.append(title);
				return () => title.remove();
			},
			render(element) {
				const page = document.createElement("div");
				page.className = "im-panel";
				const settings = document.createElement("div");
				const here = document.createElement("section");
				here.className = "im";
				page.append(settings, here);
				element.append(page);
				const { hosting } = session;
				const ends = [
					drawSettings(settings, hosting, editor.locale, editor.t),
					drawDocument(here, session),
				];
				return () => {
					for (const end of ends) end();
					page.remove();
				};
			},
		});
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
		const state = sessionOf(editor)?.stateOf(src);
		if (!state || state === "sending") return null;
		const why = shortly(state, editor.t);
		return { words: editor.t("images.failed", { why }), retry: true };
	};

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
				disabled: (editor: ImageEditor) =>
					sessionOf(editor)?.stateOf(target(editor)?.props.src) === "sending",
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
		/** All that are in the document itself, to the place that was chosen. */
		sendAll: (editor: ImageEditor) => sessionOf(editor)?.sendAll(),
	};
}
