import { make, makeIcon, pressable, setOff, setText } from "../editor";
import { icons } from "../icons";
import type { Failure } from "../run/fetch";
import { checkUrl, detect, type Service, services } from "../run/services";
import type { Connection } from "../run/types";
import { drawTitle } from "./history";
import { drawChoices, showText } from "./menu";
import { type ViewContext, viewOf } from "./view";

const OWN = "custom";
const FORMATS: Service["format"][] = [
	"openai",
	"responses",
	"anthropic",
	"gemini",
];
/** Of a service with hundreds of models; the rest is found by typing. */
const MOST_MODELS = 80;

const newId = () =>
	`c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

const hostOf = (url: string) => {
	try {
		return new URL(url).hostname;
	} catch {
		return "";
	}
};
const isLocal = (url: string) =>
	/^(localhost|127\.0\.0\.1|\[::1\])$/.test(hostOf(url));

function drawLine(label: string, field: HTMLElement, id: string) {
	const name = make("label", "ya-label", label);
	name.htmlFor = id;
	field.id = id;
	return name;
}

const quiet = (field: HTMLInputElement) => {
	field.autocomplete = "off";
	field.spellcheck = false;
	field.setAttribute("autocapitalize", "off");
	field.setAttribute("autocorrect", "off");
	// Managers of passwords offer to keep it otherwise.
	field.setAttribute("data-1p-ignore", "");
	field.setAttribute("data-lpignore", "true");
	field.setAttribute("data-bwignore", "");
};

let last = 0;

/** A key first; what can be told from it is filled in. */
export function drawConnect(
	element: HTMLElement,
	context: ViewContext,
	edit?: Connection,
) {
	const { t, talk } = context;
	const view = viewOf(talk);
	const id = `ya-connect-${++last}`;
	const back = () => view.go({ at: "chat" });
	const draftId = edit?.id ?? newId();

	/* ---------------------------------- key ---------------------------------- */

	const key = make("input", "ya-input");
	key.type = "password";
	quiet(key);
	key.placeholder = t("agent.chat.keyPlace");
	key.value = edit?.key ?? "";
	const peek = pressable(make("button", "ya-tool ya-peek"), () => {
		key.type = key.type === "password" ? "text" : "password";
		drawPeek();
	});
	const drawPeek = () => {
		const hidden = key.type === "password";
		peek.replaceChildren(makeIcon(hidden ? icons.show : icons.hide));
		const label = t(hidden ? "agent.chat.showKey" : "agent.chat.hideKey");
		peek.setAttribute("aria-label", label);
		peek.title = label;
	};
	drawPeek();
	const keyLabel = drawLine(t("agent.chat.key"), key, `${id}-key`);
	const keyLine = make(
		"div",
		"ya-line",
		keyLabel,
		make("div", "ya-with", key, peek),
	);

	/* -------------------------------- service -------------------------------- */

	const service = make("select", "ya-input ya-select");
	const choice = (value: string, text: string) => {
		const option = make("option", "", text);
		option.value = value;
		return option;
	};
	const none = choice("", t("agent.chat.pickService"));
	none.disabled = true;
	service.append(
		none,
		...services.map((each) =>
			choice(
				each.id,
				each.direct === "no"
					? t("agent.chat.notDirect", { service: each.name })
					: each.name,
			),
		),
		choice(OWN, t("agent.chat.own")),
	);
	service.value = edit?.service ?? "";
	const serviceNote = make("p", "ya-note-line");
	const serviceLine = make(
		"div",
		"ya-line",
		drawLine(t("agent.chat.serviceLabel"), service, `${id}-service`),
		make("div", "ya-with", service, makeIcon(icons.unfold)),
		serviceNote,
	);

	/* --------------------------- address and format -------------------------- */

	const url = make("input", "ya-input");
	url.type = "url";
	url.inputMode = "url";
	quiet(url);
	url.placeholder = "https://…/v1";
	url.value = edit?.service === OWN ? edit.url : "";
	const urlNote = make("p", "ya-note-line");
	const format = make("select", "ya-input ya-select");
	format.append(
		...FORMATS.map((each) => choice(each, t(`agent.chat.format.${each}`))),
	);
	format.value = edit?.format ?? "openai";
	const own = make(
		"div",
		"ya-own",
		make(
			"div",
			"ya-line",
			drawLine(t("agent.chat.url"), url, `${id}-url`),
			url,
			urlNote,
		),
		make(
			"div",
			"ya-line",
			drawLine(t("agent.chat.formatLabel"), format, `${id}-format`),
			make("div", "ya-with", format, makeIcon(icons.unfold)),
		),
	);

	/* --------------------------------- model --------------------------------- */

	const model = make("input", "ya-input");
	model.type = "text";
	quiet(model);
	model.value = edit?.model ?? "";
	model.setAttribute("role", "combobox");
	model.setAttribute("aria-expanded", "false");
	model.setAttribute("aria-autocomplete", "list");
	const modelNote = make("p", "ya-note-line");
	modelNote.setAttribute("role", "status");
	let models: string[] = [];
	let shown: string[] = [];
	const list = drawChoices(model, {
		label: t("agent.chat.model"),
		choose(index) {
			model.value = shown[index] ?? model.value;
			list.close();
			update();
		},
	});
	const showModels = (all: boolean) => {
		const typed = all ? "" : model.value.trim().toLowerCase();
		shown = models
			.filter((name) => name.toLowerCase().includes(typed))
			.slice(0, MOST_MODELS);
		list.show(
			shown.map((name) => ({ id: name, label: name })),
			shown.indexOf(model.value.trim()),
		);
	};
	const modelLine = make(
		"div",
		"ya-line",
		drawLine(t("agent.chat.model"), model, `${id}-model`),
		make("div", "ya-with ya-with-list", model, list.element),
		modelNote,
	);
	model.addEventListener("focus", () => showModels(true));
	model.addEventListener("click", () => {
		if (!list.isOpen) showModels(true);
	});
	model.addEventListener("blur", () => list.close());
	model.addEventListener("input", () => {
		showModels(false);
		update();
	});

	/* ---------------------------------- rest --------------------------------- */

	const forget = make("input", "ya-switch");
	forget.type = "checkbox";
	forget.setAttribute("role", "switch");
	forget.checked = Boolean(edit?.forget);
	const forgetLine = make(
		"label",
		"ya-switch-line",
		make("span", "", t("agent.chat.forgetLater")),
		forget,
	);
	const trouble = make("p", "ya-trouble-text");
	trouble.setAttribute("role", "alert");
	const connect = pressable(make("button", "ya-main ya-connect-button"), () =>
		tryIt(),
	);
	const privacy = make("p", "ya-soft ya-privacy");
	const remove = pressable(make("button", "ya-text-button ya-remove"), () => {
		if (!edit) return;
		if (!sure) {
			sure = window.setTimeout(() => {
				sure = 0;
				update();
			}, 4000);
			return update();
		}
		window.clearTimeout(sure);
		sure = 0;
		talk.forget(edit.id);
		back();
	});
	/** A key cannot be brought back: it takes a second press. */
	let sure = 0;

	const fields = make(
		"div",
		"ya-form",
		keyLine,
		serviceLine,
		own,
		modelLine,
		forgetLine,
		trouble,
		connect,
		privacy,
		remove,
	);
	const root = make(
		"section",
		"ya-page ya-page-connect",
		drawTitle(
			context,
			t(edit ? "agent.chat.editTitle" : "agent.chat.connectTitle"),
			talk.connection() ? back : null,
		),
		make("p", "ya-soft", t("agent.chat.connectText")),
		fields,
	);
	element.append(root);

	/* --------------------------------- state --------------------------------- */

	const known = () => services.find((each) => each.id === service.value);
	const isOwn = () => service.value === OWN;
	const isBarred = () => known()?.direct === "no";
	const address = () =>
		(isOwn() ? url.value.trim().replace(/\/+$/, "") : known()?.url) ?? "";
	const needsKey = () => !isOwn() && !isLocal(address());
	const badUrl = () =>
		isOwn() && url.value.trim() ? checkUrl(address(), location) : "ok";
	const nameOf = () => known()?.name ?? hostOf(address());
	const draftNow = (): Connection => ({
		id: draftId,
		service: service.value,
		name: nameOf(),
		format: known()?.format ?? (format.value as Service["format"]),
		url: address(),
		key: key.value.trim(),
		model: model.value.trim(),
		...(forget.checked && { forget: true }),
	});
	const canAsk = () =>
		Boolean(address()) &&
		!isBarred() &&
		badUrl() === "ok" &&
		(!needsKey() || Boolean(key.value.trim()));

	let trying = 0;
	let isTrying = false;
	let failure: Failure | null = null;
	/** What the names of the models were asked with. */
	let askedWith = "";
	let asking = 0;
	let modelState: "none" | "asking" | "there" | "write" = "none";
	let timer = 0;
	let isGone = false;

	const askModels = () => {
		const draft = draftNow();
		const now = canAsk()
			? JSON.stringify([draft.url, draft.format, draft.key])
			: "";
		if (now === askedWith) return;
		askedWith = now;
		window.clearTimeout(timer);
		asking++;
		models = [];
		list.close();
		if (!now) {
			modelState = "none";
			return;
		}
		const mine = asking;
		modelState = "asking";
		// Not for every letter of a key or an address.
		timer = window.setTimeout(async () => {
			const answer = await talk.models(draft).catch((): Failure => "other");
			if (mine !== asking || isGone) return;
			models = typeof answer === "string" ? [] : answer;
			modelState = models.length ? "there" : "write";
			// What is wrong with the key is known already.
			if (answer === "key") failure = "key";
			if (document.activeElement === model) showModels(!model.value);
			draw();
		}, 450);
	};

	const draw = () => {
		const barred = isBarred();
		const bad = badUrl();
		const service = nameOf();
		own.hidden = !isOwn();
		setText(
			keyLabel,
			needsKey() ? t("agent.chat.key") : t("agent.chat.keyMaybe"),
		);
		showText(
			serviceNote,
			barred
				? t("agent.chat.barred", { service })
				: known() && isLocal(address())
					? t("agent.chat.local", { service })
					: known()?.direct === "silent"
						? t("agent.chat.silent", { service })
						: "",
		);
		serviceNote.toggleAttribute("data-bad", barred);
		showText(urlNote, bad === "ok" ? "" : t(`agent.chat.url.${bad}`));
		modelLine.hidden = barred || !address();
		model.placeholder = t(
			modelState === "there" ? "agent.chat.pickModel" : "agent.chat.writeModel",
		);
		showText(
			modelNote,
			modelState === "asking"
				? t("agent.chat.askingModels")
				: modelState === "write"
					? t("agent.chat.noModels")
					: "",
		);
		forgetLine.hidden = barred;
		showText(
			trouble,
			failure && failure !== "stopped"
				? t(`agent.chat.fail.${failure}`, {
						service,
						model: model.value.trim(),
					})
				: "",
		);
		connect.hidden = barred;
		setText(connect, t(isTrying ? "agent.chat.trying" : "agent.chat.connect"));
		setOff(connect, isTrying || !canAsk() || !model.value.trim());
		showText(
			privacy,
			barred || !address()
				? ""
				: isLocal(address())
					? t("agent.chat.privacyLocal")
					: t("agent.chat.privacy", { service }),
		);
		remove.hidden = !edit;
		setText(remove, t(sure ? "agent.chat.forgetSure" : "agent.chat.forget"));
	};
	const update = () => {
		askModels();
		draw();
	};
	/** What was wrong is about something else now, and so is an answer on its way. */
	const changed = () => {
		failure = null;
		trying++;
		isTrying = false;
		update();
	};

	const tryIt = async () => {
		if (isTrying) return;
		const mine = ++trying;
		isTrying = true;
		failure = null;
		list.close();
		draw();
		const wrong = await talk.connect(draftNow()).catch((): Failure => "other");
		if (mine !== trying || isGone) return;
		isTrying = false;
		if (!wrong) return back();
		failure = wrong;
		draw();
		if (wrong === "key") key.focus({ preventScroll: true });
	};

	key.addEventListener("input", () => {
		const found = detect(key.value.trim());
		if (found && !isOwn() && service.value !== found.id) {
			service.value = found.id;
			model.value = "";
		}
		changed();
	});
	service.addEventListener("change", () => {
		model.value = "";
		changed();
	});
	url.addEventListener("input", changed);
	format.addEventListener("change", changed);
	model.addEventListener("input", () => {
		if (failure === "model") failure = null;
	});
	fields.addEventListener("keydown", (event) => {
		if (event.isComposing || event.keyCode === 229) return;
		if (event.target === model && list.onKey(event)) return;
		if (event.key === "Escape" && list.isOpen) {
			event.preventDefault();
			event.stopPropagation();
			return list.close();
		}
		if (event.key !== "Enter" || !(event.target instanceof HTMLInputElement))
			return;
		if (event.target === forget) return;
		event.preventDefault();
		if (connect.getAttribute("aria-disabled") !== "true") connect.click();
	});
	update();

	return {
		update() {},
		focus: () => key.focus({ preventScroll: true }),
		destroy() {
			isGone = true;
			window.clearTimeout(timer);
			window.clearTimeout(sure);
			list.destroy();
			root.remove();
		},
	};
}
