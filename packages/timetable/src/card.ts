/** The card of one lesson: to add it, to change it, or only to read it. */
import { icons } from "./icons";
import { type Layer, type LayerOptions, openLayer } from "./layer";
import {
	allWeeks,
	conflictOf,
	DAYS,
	type Entry,
	type Slot,
	type Timetable,
	weeklyOf,
	weeksOf,
} from "./model";
import { escapeHtml as esc, spanOf, type Words } from "./words";

export interface CardOptions extends LayerOptions {
	words: Words;
	table: Timetable;
	entry: Entry;
	/** Of the lesson that is changed; without it a new one. */
	key?: string;
	/** It was found in an import and is not in the table yet. */
	found?: boolean;
	readOnly?: boolean;
	save(entry: Entry): void;
	remove?(): void;
	/** Another lesson of the same course. */
	again?(entry: Entry): void;
}

export const bar = (left: string, title: string, right = "") =>
	`<div class="tt-bar"><button type="button" data-do="close">${left}</button><b>${title}</b>${right || "<i></i>"}</div>`;

const factRow = (name: string, value?: string) =>
	value ? `<div><dt>${name}</dt><dd>${esc(value)}</dd></div>` : "";

export function openCard(options: CardOptions): Layer {
	const { words, table, key, found, readOnly } = options;
	const { t } = words;
	const layer = openLayer(options);
	const { el } = layer;
	const { slot: first, ...facts } = options.entry;
	const about = { teacher: "", note: "", ...facts };
	const count = table.periods.length;

	if (readOnly) {
		const span =
			first &&
			`${words.day(first.day)} ${words.periods(first)}，${spanOf(table, first)}`;
		el.innerHTML = `${bar(t("close"), esc(about.name))}<dl class="tt-facts">
		${factRow(t("place"), first?.place)}${factRow(t("teacher"), about.teacher)}
		${factRow(t("weekday"), span ?? undefined)}
		${factRow(t("when"), words.weeks(table, first ?? { weeks: about.weeks }))}
		${factRow(t("note"), about.note)}</dl>`;
		el.addEventListener("click", (e) => {
			if ((e.target as Element).closest("[data-do=close]")) layer.close();
		});
		layer.place();
		return layer;
	}

	let slot: Slot = { place: "", ...(first ?? { day: 1, from: 1, to: 1 }) };
	let weeks = weeksOf(table, first ?? { weeks: about.weeks });
	/** "Choose" stays chosen, also where it happens to be every week. */
	let choosing = false;
	let wrong = "";

	const names = [...new Set(table.courses.map((course) => course.name))];
	const field = (name: string, value = "", more = "") =>
		`<input class="tt-field" name="${name}" placeholder="${t(name === "name" ? "course" : name)}" aria-label="${t(name === "name" ? "course" : name)}" autocomplete="off" enterkeyhint="done" value="${esc(value)}" ${more}>`;
	const list = `tt-names-${Math.random().toString(36).slice(2)}`;
	el.innerHTML = `${bar(
		t("cancel"),
		t(found ? "foundLesson" : key ? "editLesson" : "newLesson"),
		`<button type="button" data-do="save">${t(found ? "keep" : "save")}</button>`,
	)}
	${field("name", about.name, `list="${list}"`)}
	<datalist id="${list}">${names.map((name) => `<option value="${esc(name)}"></option>`).join("")}</datalist>
	<div class="tt-two">${first ? field("place", slot.place) : ""}${field("teacher", about.teacher)}</div>
	<div class="tt-parts"></div>
	${field("note", about.note)}
	<p class="tt-wrong" role="alert" hidden></p>
	${
		key && !found
			? `<div class="tt-ends">${first ? `<button type="button" data-do="again">${t("again")}</button>` : ""}<button type="button" class="tt-danger" data-do="remove">${t("remove")}</button></div>`
			: ""
	}`;
	const parts = el.querySelector(".tt-parts") as HTMLElement;
	const input = (name: string) =>
		el.querySelector<HTMLInputElement>(`[name="${name}"]`);

	const kind = () => {
		if (choosing) return "pick";
		const { weeks: said, odd } = weeklyOf(table, weeks);
		return said ? "pick" : (odd ?? "all");
	};
	const pad = (
		part: string,
		numbers: readonly number[],
		columns: number,
		on: (n: number) => boolean,
		say: (n: number) => string,
		show: (n: number) => string = String,
	) =>
		`<div class="tt-pad" data-part="${part}" style="grid-template-columns:repeat(${columns},1fr)">${numbers
			.map(
				(n) =>
					`<button type="button" data-n="${n}" aria-pressed="${on(n)}" aria-label="${say(n)}">${show(n)}</button>`,
			)
			.join("")}</div>`;
	const draw = () => {
		const now = kind();
		parts.innerHTML = `${
			first
				? `<h3>${t("weekday")}</h3>${pad("day", DAYS, 7, (d) => d === slot.day, words.day, words.letter)}
		<h3>${words.periods(slot)}<span> ${spanOf(table, slot)}</span></h3>${pad(
			"period",
			table.periods.map((_, i) => i + 1),
			count > 10 ? Math.ceil(count / 2) : count,
			(p) => p >= slot.from && p <= slot.to,
			(p) => t("period", { from: p }),
		)}`
				: ""
		}
		<h3>${t("when")}</h3>
		<div class="tt-seg">${(
			[
				["all", "everyWeek"],
				["odd", "odd"],
				["even", "even"],
				["pick", "pick"],
			] as const
		)
			.map(
				([value, name]) =>
					`<button type="button" data-do="kind" data-kind="${value}" aria-pressed="${value === now}">${t(name)}</button>`,
			)
			.join("")}</div>
		${
			now === "pick"
				? pad(
						"week",
						allWeeks(table),
						table.weeks > 18 ? 10 : 9,
						(week) => weeks.includes(week),
						(week) => t("week", { week }),
					)
				: ""
		}`;
	};
	const say = (text: string) => {
		wrong = text;
		const line = el.querySelector(".tt-wrong") as HTMLElement;
		line.hidden = !text;
		line.textContent = text;
		layer.place();
		if (text) line.scrollIntoView({ block: "nearest" });
	};
	const entry = (): Entry => {
		const said = weeklyOf(table, weeks);
		const { day, from, to } = slot;
		const place = input("place")?.value.trim();
		return {
			name: input("name")?.value.trim() ?? "",
			teacher: input("teacher")?.value.trim() || undefined,
			note: input("note")?.value.trim() || undefined,
			slot: first ? { day, from, to, ...said, place } : null,
			weeks: first ? undefined : said.weeks,
		};
	};
	const save = () => {
		const made = entry();
		if (!made.name) {
			say(t("needsName"));
			return input("name")?.focus();
		}
		if (!weeks.length) return say(t("needsWeeks"));
		const other = made.slot && conflictOf(table, made.slot, key);
		if (other)
			return say(
				t("conflict", {
					name: other.course.name,
					when: `${words.day(other.slot.day)} ${words.periods(other.slot)}，${words.weeks(table, other.slot)}`,
				}),
			);
		layer.close();
		options.save(made);
	};

	/* Numbers can be painted over: periods from one to another, weeks on or off. */
	let paint: { part: string; at: number; on: boolean } | null = null;
	const reach = (n: number) => {
		if (!paint) return;
		if (paint.part === "period") {
			slot = {
				...slot,
				from: Math.min(paint.at, n),
				to: Math.max(paint.at, n),
			};
		} else if (weeks.includes(n) !== paint.on) {
			choosing = true;
			weeks = paint.on
				? [...weeks, n].sort((a, b) => a - b)
				: weeks.filter((week) => week !== n);
		}
		for (const button of parts.querySelectorAll<HTMLElement>(
			`[data-part="${paint.part}"] button`,
		)) {
			const number = Number(button.dataset.n);
			button.setAttribute(
				"aria-pressed",
				String(
					paint.part === "period"
						? number >= slot.from && number <= slot.to
						: weeks.includes(number),
				),
			);
		}
		if (wrong) say("");
	};
	const numberAt = (target: Element | null) => {
		const button = target?.closest<HTMLElement>(".tt-pad button");
		const part = button?.parentElement?.dataset.part ?? "";
		return button && { part, n: Number(button.dataset.n) };
	};
	const press = (part: string, n: number) => {
		// One period is chosen, and now another: from the one to the other.
		const at =
			part === "period" && slot.from === slot.to && n !== slot.from
				? slot.from
				: n;
		paint = { part, at, on: !weeks.includes(n) };
		reach(n);
	};
	parts.addEventListener("pointerdown", (e) => {
		const hit = numberAt(e.target as Element);
		if (!hit || hit.part === "day" || e.button) return;
		press(hit.part, hit.n);
		// Or a finger's moves would all go to the first of them.
		(e.target as Element).releasePointerCapture?.(e.pointerId);
	});
	parts.addEventListener("pointermove", (e) => {
		if (!paint) return;
		const hit = numberAt(document.elementFromPoint(e.clientX, e.clientY));
		if (hit?.part === paint.part) reach(hit.n);
	});
	const lift = () => {
		if (!paint) return;
		const { part } = paint;
		paint = null;
		if (part !== "period") return;
		// Only its heading: the buttons stay, and the focus with them.
		const heading = parts.querySelectorAll("h3")[1];
		heading.innerHTML = `${words.periods(slot)}<span> ${spanOf(table, slot)}</span>`;
	};
	el.addEventListener("pointerup", lift);
	el.addEventListener("pointercancel", lift);

	el.addEventListener("click", (e) => {
		const target = e.target as Element;
		const hit = numberAt(target);
		if (hit) {
			if (hit.part === "day") {
				slot = { ...slot, day: hit.n };
				draw();
				if (wrong) say("");
			} else if (!e.detail) {
				// By the keyboard; a finger or a mouse has done it already.
				press(hit.part, hit.n);
				lift();
			}
			return;
		}
		const button = target.closest<HTMLElement>("[data-do]");
		switch (button?.dataset.do) {
			case "close":
				return layer.close();
			case "save":
				return save();
			case "kind": {
				const to = button.dataset.kind;
				choosing = to === "pick";
				if (!choosing)
					weeks = weeksOf(table, to === "all" ? {} : { odd: to as "odd" });
				draw();
				say("");
				return;
			}
			case "remove":
				layer.close();
				return options.remove?.();
			case "again":
				layer.close();
				return options.again?.(entry());
		}
	});
	el.addEventListener("input", (e) => {
		if (wrong) say("");
		// The name of a course that is there: its teacher comes along.
		const { name, value } = e.target as HTMLInputElement;
		const teacher = input("teacher");
		if (name !== "name" || !teacher || teacher.value) return;
		const known = table.courses.find((course) => course.name === value.trim());
		if (known?.teacher) teacher.value = known.teacher;
	});
	el.addEventListener("keydown", (e) => {
		if (e.key !== "Enter" || e.isComposing) return;
		if (!(e.target instanceof HTMLInputElement)) return;
		e.preventDefault();
		save();
	});
	draw();
	layer.place();
	if (!about.name) input("name")?.focus({ preventScroll: true });
	return layer;
}

export const stepper = (name: string, value: number, words: Words) =>
	`<span class="tt-stepper" data-step="${name}"><button type="button" data-by="-1" aria-label="${words.t("fewer")}">${icons.minus}</button><output>${value}</output><button type="button" data-by="1" aria-label="${words.t("moreOf")}">${icons.plus}</button></span>`;
