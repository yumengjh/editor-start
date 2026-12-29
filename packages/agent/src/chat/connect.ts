import { make, makeIcon, pressable, setOff, setText } from "../editor";
import { icons } from "../icons";
import type { Failure } from "../run/fetch";
import { seesPictures } from "../run/files";
import { type ListPrice, money, priceOf } from "../run/prices";
import { checkUrl, detect, type Service, services } from "../run/services";
import type { Connection, Price } from "../run/types";
import { drawTitle } from "./history";
import { drawChoices, drawSelect, placeList, showText } from "./menu";
import { type Page, type ViewContext, viewOf } from "./view";

const OWN = "custom";
const FORMATS: Service["format"][] = [
	"openai",
	"responses",
	"anthropic",
	"gemini",
];
/** Services that make pictures, in a way that is known here. */
const PAINTERS = [
	"openai",
	"gemini",
	"openrouter",
	"siliconflow",
	"xai",
	"ark",
];
const PAINT_FORMATS: Service["format"][] = ["openai", "gemini"];
/** What can be set for a model, from the least to the most. */
const TUNING = {
	maxTokens: [256, 1_000_000],
	context: [4000, 10_000_000],
	temperature: [0, 2],
	timeout: [5, 3600],
} as const;
type Tuned = keyof typeof TUNING;
const PRICES = ["read", "wrote", "cached"] as const;
/** For a million tokens. */
const PRICE_RANGE = [0, 100_000] as const;
const CURRENCIES = new Map([
	["USD", "USD ($)"],
	["CNY", "CNY (¥)"],
]);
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

export function drawLine(label: string, field: HTMLElement, id: string) {
	const name = make("label", "ya-label", label);
	name.htmlFor = id;
	field.id = id;
	return name;
}

export const quiet = (field: HTMLInputElement) => {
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

/** By what it is for: how its page is called. */
const NAMED = {
	pictures: "paint",
	memory: "mind",
	predict: "predict",
} as const;

/** A key first; what can be told from it is filled in. */
export function drawConnect(
	element: HTMLElement,
	context: ViewContext,
	{ edit, use, from, about }: Omit<Extract<Page, { at: "connect" }>, "at">,
) {
	const { t, talk } = context;
	const view = viewOf(talk);
	const id = `ya-connect-${++last}`;
	const back = () => view.go(from ?? { at: "chat" });
	const purpose = edit ? edit.use : use;
	const paints = purpose === "pictures";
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

	const service = drawSelect({
		label: t("agent.chat.serviceLabel"),
		place: t("agent.chat.pickService"),
		options: [
			...services
				.filter(({ id }) => !paints || PAINTERS.includes(id))
				.map((each) => ({
					value: each.id,
					label:
						each.direct === "no"
							? t("agent.chat.notDirect", { service: each.name })
							: each.name,
				})),
			{ value: OWN, label: t("agent.chat.own") },
		],
		value: edit?.service ?? "",
		onChange() {
			model.value = "";
			changed();
		},
	});
	const serviceNote = make("p", "ya-note-line");
	const serviceLine = make(
		"div",
		"ya-line",
		drawLine(t("agent.chat.serviceLabel"), service.field, `${id}-service`),
		service.element,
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
	const format = drawSelect({
		label: t("agent.chat.formatLabel"),
		options: (paints ? PAINT_FORMATS : FORMATS).map((each) => ({
			value: each,
			label: t(`agent.chat.format.${each}`),
		})),
		value: edit?.format ?? "openai",
		onChange: () => changed(),
	});
	const own = make(
		"div",
		"ya-own",
		make(
			"div",
			"ya-line",
			drawLine(t("agent.chat.address"), url, `${id}-url`),
			url,
			urlNote,
		),
		make(
			"div",
			"ya-line",
			drawLine(t("agent.chat.formatLabel"), format.field, `${id}-format`),
			format.element,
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
			shown.map((name) => ({
				id: name,
				label: name,
				on: name === model.value.trim(),
			})),
			shown.indexOf(model.value.trim()),
		);
		if (list.isOpen) placeList(list.element, model);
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
	/* What few need, and then for a model of their own. */
	const drawNumber = <N extends string>(
		name: N,
		label: string,
		start: number | undefined,
		[least, most]: readonly [least: number, most: number],
	) => {
		const field = make("input", "ya-input");
		field.type = "text";
		field.inputMode = "decimal";
		quiet(field);
		field.placeholder = t("agent.chat.byDefault");
		field.value = start === undefined ? "" : String(start);
		const note = make("p", "ya-note-line");
		field.addEventListener("input", () => draw());
		return {
			name,
			field,
			note,
			/** NaN: it is none that can be. */
			get value() {
				const text = field.value.trim().replace(",", ".");
				if (!text) return undefined;
				const number = Number(text);
				return number >= least && number <= most ? number : Number.NaN;
			},
			line: make(
				"div",
				"ya-line",
				drawLine(label, field, `${id}-${name}`),
				field,
				note,
			),
		};
	};
	const numbers = (Object.keys(TUNING) as Tuned[])
		.filter((name) => !paints || name === "timeout")
		.map((name) =>
			drawNumber(name, t(`agent.chat.${name}`), edit?.[name], TUNING[name]),
		);
	/* Whether it looks at pictures: mostly its name says it. */
	const looks = drawSelect({
		label: t("agent.chat.sees"),
		options: ["byName", "yes", "no"].map((value) => ({
			value,
			label: t(`agent.chat.sees_${value}`),
		})),
		value: edit?.sees === undefined ? "byName" : edit.sees ? "yes" : "no",
		onChange: () => draw(),
	});
	const looksNote = make("p", "ya-note-line");
	const looksLine = make(
		"div",
		"ya-line",
		drawLine(t("agent.chat.sees"), looks.field, `${id}-sees`),
		looks.element,
		looksNote,
	);
	looksLine.hidden = Boolean(purpose);
	/* Pictures are paid by the piece, which is not reckoned here. */
	const prices = PRICES.filter(() => !paints).map((name) =>
		drawNumber(
			name,
			t(`agent.usage.price.${name}`),
			edit?.price?.[name],
			PRICE_RANGE,
		),
	);
	const currency = drawSelect({
		label: t("agent.usage.price.currency"),
		options: [
			...new Set([...CURRENCIES.keys(), edit?.price?.currency ?? "USD"]),
		].map((value) => ({ value, label: CURRENCIES.get(value) ?? value })),
		// Those that are not listed are mostly paid with it.
		value:
			edit?.price?.currency ??
			(context.locale.startsWith("zh") ? "CNY" : "USD"),
		onChange: () => draw(),
	});
	const priceNote = make("p", "ya-note-line");
	const priceTitle = make("p", "ya-label", t("agent.usage.price.title"));
	priceTitle.id = `${id}-price`;
	const priced = make(
		"div",
		"ya-prices",
		priceTitle,
		...prices.map(({ line }) => line),
		make(
			"div",
			"ya-line",
			drawLine(
				t("agent.usage.price.currency"),
				currency.field,
				`${id}-currency`,
			),
			currency.element,
		),
		priceNote,
	);
	priced.setAttribute("role", "group");
	priced.setAttribute("aria-labelledby", priceTitle.id);
	priced.hidden = paints;
	/** Undefined: as it is listed. */
	const priceNow = (): Price | undefined => {
		const [read, wrote, cached] = prices.map(({ value }) => value);
		if (read === undefined || wrote === undefined) return undefined;
		return {
			currency: currency.value,
			read,
			wrote,
			...(cached !== undefined && { cached }),
		};
	};
	/** Half a price would count the rest as nothing. */
	const isHalf = () =>
		!priceNow() && prices.some(({ value }) => value !== undefined);
	const isWrong = () =>
		isHalf() ||
		[...numbers, ...prices].some(({ value }) => Number.isNaN(value));
	const tuned = make(
		"div",
		"ya-own",
		looksLine,
		...numbers.map(({ line }) => line),
		priced,
	);
	tuned.id = `${id}-tuning`;
	tuned.hidden =
		about !== "price" &&
		edit?.sees === undefined &&
		[...numbers, ...prices].every(({ value }) => value === undefined);
	const unfold = pressable(
		make(
			"button",
			"ya-fold ya-unfold",
			t("agent.chat.tuning"),
			makeIcon(icons.unfold),
		),
		() => {
			tuned.hidden = !tuned.hidden;
			unfold.setAttribute("aria-expanded", String(!tuned.hidden));
			askPrice();
		},
	);
	unfold.setAttribute("aria-controls", tuned.id);
	unfold.setAttribute("aria-expanded", String(!tuned.hidden));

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
		unfold,
		tuned,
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
			t(
				purpose
					? `agent.chat.${NAMED[purpose]}Title`
					: edit
						? "agent.chat.editTitle"
						: "agent.chat.connectTitle",
			),
			from || talk.connection() ? back : null,
		),
		make(
			"p",
			"ya-soft",
			t(
				purpose ? `agent.chat.${NAMED[purpose]}Text` : "agent.chat.connectText",
			),
		),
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
		...(!purpose &&
			looks.value !== "byName" && { sees: looks.value === "yes" }),
		...(purpose && { use: purpose }),
		...(priceNow() && { price: priceNow() }),
		...Object.fromEntries(
			numbers.flatMap(({ name, value }) =>
				value === undefined ? [] : [[name, value]],
			),
		),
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

	let listed: ListPrice | null = null;
	/** What it was looked up for. */
	let listedFor = "";
	/** Only where it is seen: the lists are not small. */
	const askPrice = () => {
		if (paints || tuned.hidden) return;
		const draft: Connection = { ...draftNow(), price: undefined };
		const now = JSON.stringify([draft.url, draft.model]);
		if (now === listedFor) return;
		listedFor = now;
		listed = null;
		void priceOf(draft).then((found) => {
			if (now !== listedFor || isGone) return;
			listed = found;
			draw();
		});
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
		unfold.hidden = barred;
		const guess = seesPictures({ ...draftNow(), sees: undefined });
		showText(
			looksNote,
			looks.value !== "byName"
				? t("agent.chat.seesNote")
				: model.value.trim()
					? t(`agent.chat.sees_guess_${guess ? "yes" : "no"}`)
					: "",
		);
		for (const { name, note, value } of numbers) {
			const bad = Number.isNaN(value);
			const [least, most] = TUNING[name];
			note.toggleAttribute("data-bad", bad);
			showText(
				note,
				bad
					? t("agent.chat.badNumber", { least, most })
					: name === "maxTokens"
						? ""
						: t(`agent.chat.${name}Note`),
			);
		}
		for (const { name, field, note, value } of prices) {
			const [least, most] = PRICE_RANGE;
			const price = listed && (listed[name] ?? listed.read);
			field.placeholder =
				listed && price !== null
					? t("agent.usage.price.listed", {
							price: money(price, listed.currency, context.locale),
						})
					: t("agent.usage.price.unknown");
			showText(
				note,
				Number.isNaN(value) ? t("agent.chat.badNumber", { least, most }) : "",
			);
			note.setAttribute("data-bad", "");
		}
		setText(
			priceNote,
			t(isHalf() ? "agent.usage.price.both" : "agent.usage.price.note"),
		);
		priceNote.toggleAttribute("data-bad", isHalf());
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
		const verb = paints
			? isTrying
				? "keeping"
				: "keep"
			: isTrying
				? "trying"
				: "connect";
		setText(connect, t(`agent.chat.${verb}`));
		setOff(connect, isTrying || !canAsk() || !model.value.trim() || isWrong());
		showText(
			privacy,
			barred || !address()
				? ""
				: isLocal(address())
					? t("agent.chat.privacyLocal")
					: t(paints ? "agent.chat.paintPrivacy" : "agent.chat.privacy", {
							service,
						}),
		);
		remove.hidden = !edit;
		setText(remove, t(sure ? "agent.chat.forgetSure" : "agent.chat.forget"));
	};
	const update = () => {
		askModels();
		askPrice();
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
	url.addEventListener("input", changed);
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
	if (about === "price")
		// Not `scrollIntoView`, which would also move what is around it.
		root.scrollTop +=
			priced.getBoundingClientRect().top -
			root.getBoundingClientRect().top -
			12;

	return {
		update() {},
		focus: () =>
			(about === "price" ? prices[0]?.field : key)?.focus({
				preventScroll: true,
			}),
		destroy() {
			isGone = true;
			window.clearTimeout(timer);
			window.clearTimeout(sure);
			list.destroy();
			service.destroy();
			format.destroy();
			currency.destroy();
			root.remove();
		},
	};
}
