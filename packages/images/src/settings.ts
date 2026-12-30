/** Which place is used and what it needs, as a part of a page or of a panel. */
import { type Hosting, problemOf } from "./hosting";
import type { Translate } from "./locale";
import type { Field, HostingError, ImageProvider, Text } from "./types";

export const esc = (text: string) =>
	text.replace(
		/[&<>"]/g,
		(sign) =>
			({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[sign] ?? "",
	);

export function sizeText(bytes: number) {
	return bytes < 1e6
		? `${bytes && Math.max(1, Math.round(bytes / 1e3))} KB`
		: `${(bytes / 1e6).toFixed(1)} MB`;
}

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
	/** What is in use is only said; its fields are there for who wants to change them. */
	let isOpen = false;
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
		const isShort = isUsed && hosting.isOn && !isOpen;
		const facts = isShort
			? provider.fields
					.map((it) => ({
						label: say(it.label),
						value: it.secret ? "" : hosting.valueOf(provider.id, it),
					}))
					.filter(({ value }) => value)
			: [];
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
	${isShort ? `<dl class="im-facts">${facts.map(({ label, value }) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join("")}</dl>` : ""}
	${
		isShort
			? ""
			: `<form novalidate>${provider.fields.map((it) => field(provider, it)).join("")}
	<p class="im-wrong" role="alert" hidden></p>
	<button type="submit" class="im-main">${t(isUsed ? "images.again" : "images.save")}</button></form>`
	}
	${isUsed ? `<div class="im-more"><button type="button" class="im-row im-switch" role="switch" aria-checked="${hosting.shrinks}" data-do="shrink"><span>${t("images.shrink")}</span><i></i></button>${hosting.isOn ? `<button type="button" class="im-row im-leads" data-do="edit" aria-expanded="${isOpen}"><span>${t(isOpen ? "images.closeFields" : "images.edit")}</span></button>` : ""}</div>` : ""}`
		: `<p class="im-soft">${t("images.inDocumentNote")}</p>`
}`;
	};

	const show = (id: string) => {
		if (id === shown) return;
		trying?.abort();
		shown = id;
		isOpen = false;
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
		else if (button?.dataset.do === "edit") {
			isOpen = !isOpen;
			draw();
			el.querySelector<HTMLElement>(
				isOpen ? "form input" : '[data-do="edit"]',
			)?.focus();
		} else if (button?.dataset.do === "shrink") {
			const on = !hosting.shrinks;
			// Only the switch: what is typed above it stays.
			button.setAttribute("aria-checked", String(on));
			void hosting.setShrinks(on).catch(complain);
		} else if (button?.dataset.do === "offer" && input) {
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
			isOpen = false;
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
		const now = `${hosting.chosen?.id ?? ""} ${hosting.isOn} ${hosting.shrinks}`;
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
