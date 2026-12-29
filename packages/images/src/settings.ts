/** Which place is used and what it needs, as a part of a page or of a panel. */
import { Hosting, problemOf, type Storage } from "./hosting";
import { type Translate, translator } from "./locale";
import type { Field, HostingError, ImageProvider, Text } from "./types";

export const esc = (text: string) =>
	text.replace(
		/[&<>"]/g,
		(sign) =>
			({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[sign] ?? "",
	);

/** For the user, and then what the service said itself. */
export function wordsOf({ problem, detail }: HostingError, t: Translate) {
	const isShown = detail && !["field", "unreadable"].includes(problem);
	return t(`images.problem.${problem}`) + (isShown ? ` (${detail})` : "");
}

export function drawSettings(
	el: HTMLElement,
	hosting: Hosting,
	locale: string,
	t: Translate,
): () => void {
	const say = (text: Text) =>
		typeof text === "string"
			? text
			: (text[locale] ?? text[locale.split("-")[0]] ?? text.en);
	const linked = (text: string) =>
		esc(text).replace(
			/\[([^\]]+)\]\((https:[^)\s]+)\)/g,
			'<a href="$2" target="_blank" rel="noreferrer">$1</a>',
		);
	/** The one that is looked at; it is used only after it was tried. */
	let shown = "";
	let trying: AbortController | null = null;

	const field = (provider: ImageProvider, it: Field) => {
		const kept = it.secret && hosting.hasSecret(provider.id, it.key);
		const placeholder = kept
			? t("images.keyHere")
			: (it.placeholder ?? it.value ?? "");
		return `<div class="im-field">
	<label><span>${esc(say(it.label))}</span>
	<input name="${esc(it.key)}" type="${it.secret ? "password" : "text"}" value="${esc(hosting.valueOf(provider.id, it))}" placeholder="${esc(placeholder)}" autocomplete="${it.secret ? "new-password" : "off"}" autocapitalize="off" autocorrect="off" spellcheck="false"></label>
	${it.secret ? `<button type="button" class="im-eye" data-do="eye">${t("images.show")}</button>` : ""}
	${it.offers?.length ? `<div class="im-offers">${it.offers.map(({ label, value }) => `<button type="button" data-do="offer" data-value="${esc(value)}">${esc(label)}</button>`).join("")}</div>` : ""}
	${it.hint ? `<p class="im-soft">${linked(say(it.hint))}</p>` : ""}
</div>`;
	};

	const draw = () => {
		const provider = hosting.providers.find(({ id }) => id === shown);
		const { chosen } = hosting;
		const isUsed = provider && provider === chosen;
		el.innerHTML = `<div class="im-seg" role="group" aria-label="${t("images.title")}">${[
			{ id: "", name: t("images.inDocument") },
			...hosting.providers,
		]
			.map(
				({ id, name }) =>
					`<button type="button" data-do="show" data-id="${esc(id)}" aria-pressed="${id === shown}">${esc(name)}</button>`,
			)
			.join("")}</div>
${
	provider
		? `<p class="im-warning">${t("images.warning")}</p>
	${isUsed ? `<p class="im-state">${t(hosting.isOn ? "images.inUse" : "images.keyMissing")}</p>` : ""}
	<form novalidate>${provider.fields.map((it) => field(provider, it)).join("")}
	<p class="im-wrong" role="alert" hidden></p>
	<button type="submit" class="im-main">${t(isUsed ? "images.again" : "images.save")}</button></form>`
		: `<p class="im-soft">${t("images.inDocumentNote")}</p>`
}`;
	};

	const show = (id: string) => {
		if (id === shown) return;
		trying?.abort();
		shown = id;
		draw();
		// Nothing has to be filled in, so it is so at once.
		if (!id && hosting.chosen) void hosting.stop().catch(complain);
	};
	const complain = (error: unknown) => {
		const problem = problemOf(error);
		const line = el.querySelector<HTMLElement>(".im-wrong");
		if (!line) return console.error("Images: not kept", error);
		line.textContent = wordsOf(problem, t);
		line.hidden = false;
		const { fields = [] } =
			hosting.providers.find(({ id }) => id === shown) ?? {};
		const at =
			problem.problem === "field" &&
			fields.find(({ key }) => key === problem.detail);
		if (!at) return line.scrollIntoView({ block: "nearest" });
		line.textContent = `${say(at.label)}: ${wordsOf(problem, t)}`;
		el.querySelector<HTMLElement>(`[name="${at.key}"]`)?.focus();
	};

	const onClick = (e: Event) => {
		const button = (e.target as Element).closest<HTMLElement>("[data-do]");
		const input = button?.closest(".im-field")?.querySelector("input");
		if (button?.dataset.do === "show") show(button.dataset.id ?? "");
		else if (button?.dataset.do === "offer" && input) {
			input.value = button.dataset.value ?? "";
			input.focus();
		} else if (button?.dataset.do === "eye" && input) {
			const hidden = input.type === "password";
			input.type = hidden ? "text" : "password";
			button.textContent = t(hidden ? "images.hide" : "images.show");
		}
	};
	const onSubmit = async (e: Event) => {
		e.preventDefault();
		if (trying) return;
		const form = e.target as HTMLFormElement;
		const button = form.querySelector(".im-main") as HTMLButtonElement;
		const line = form.querySelector(".im-wrong") as HTMLElement;
		const words = button.textContent;
		line.hidden = true;
		button.disabled = true;
		button.textContent = t("images.saving");
		const mine = new AbortController();
		trying = mine;
		try {
			const typed = Object.fromEntries(
				[...new FormData(form)].map(([key, value]) => [key, String(value)]),
			);
			await hosting.use(shown, typed, mine.signal);
			trying = null;
			draw();
		} catch (error) {
			if (!mine.signal.aborted) {
				trying = null;
				button.disabled = false;
				button.textContent = words;
				complain(error);
			}
		}
		if (trying === mine) trying = null;
	};
	el.classList.add("im");
	el.addEventListener("click", onClick);
	el.addEventListener("submit", onSubmit);
	let was = "";
	const follow = () => {
		const now = `${hosting.chosen?.id ?? ""} ${hosting.isOn}`;
		// What is being typed stays, whatever another device chose.
		if (now === was || trying || el.contains(document.activeElement)) return;
		was = now;
		shown = hosting.chosen?.id ?? "";
		draw();
	};
	const off = hosting.subscribe(follow);
	draw();
	void hosting.ready.then(follow);
	return () => {
		off();
		trying?.abort();
		el.removeEventListener("click", onClick);
		el.removeEventListener("submit", onSubmit);
		el.replaceChildren();
	};
}

export interface ImageSettingsOptions {
	/** The same that the editors are given. */
	storage: Storage;
	providers: readonly ImageProvider[];
	/** "zh", "en". Default: of the page. */
	locale?: string;
	/** Words from elsewhere, asked for as "images.save". */
	translate?: Translate;
}

/**
 * The same settings without an editor, for an app's own page of settings. What
 * is chosen there counts in every open editor of that storage.
 */
export function imageSettings(
	el: HTMLElement,
	options: ImageSettingsOptions,
): { destroy(): void } {
	const { storage, providers } = options;
	const locale = options.locale ?? (document.documentElement.lang || "en");
	const t = options.translate ?? translator(locale);
	const hosting = new Hosting(storage, providers);
	return { destroy: drawSettings(el, hosting, locale, t) };
}
