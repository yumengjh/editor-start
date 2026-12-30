/** Two cards about the table as a whole: how it is set up, and the import. */
import { bar, stepper } from "./card";
import { icons } from "./icons";
import {
	type Found,
	readSchool,
	type Source,
	tellWeek,
	withFound,
} from "./import";
import { type Layer, type LayerOptions, openLayer } from "./layer";
import {
	clockOf,
	isClock,
	lessonsOf,
	MAX_PERIODS,
	MAX_WEEKS,
	minutesOf,
	mondayOf,
	newIn,
	type Period,
	type Timetable,
	writeWeeks,
} from "./model";
import { escapeHtml as esc, type Words } from "./words";

export interface SettingsOptions extends LayerOptions {
	words: Words;
	table: Timetable;
	save(table: Timetable): void;
}

export function openSettings(options: SettingsOptions) {
	const { words, table } = options;
	const { t } = words;
	const layer = openLayer(options);
	const { el } = layer;
	let { start, weeks, group } = table;
	let periods: Period[] = table.periods.map((period) => ({ ...period }));
	/** As many as there are lessons in. */
	const least = Math.max(1, ...lessonsOf(table).map(({ slot }) => slot.to));

	el.innerHTML = `${bar(t("cancel"), t("settings"), `<button type="button" data-do="save">${t("save")}</button>`)}
	<input class="tt-field" name="title" placeholder="${t("title")}" aria-label="${t("title")}" autocomplete="off" value="${esc(table.name ?? "")}">
	<div class="tt-list">
		<label class="tt-row"><span>${t("start")}</span><input type="date" name="start" value="${start ?? ""}"></label>
		<div class="tt-row"><span>${t("length")}</span>${stepper("weeks", weeks, words)}</div>
		<div class="tt-row"><span>${t("perDay")}</span>${stepper("periods", periods.length, words)}</div>
		<div class="tt-row"><span>${t("rows")}</span><span class="tt-seg">${(
			[
				[1, "rowOne"],
				[2, "rowMany"],
			] as const
		)
			.map(
				([size, name]) =>
					`<button type="button" data-do="rows" data-size="${size}">${t(name)}</button>`,
			)
			.join("")}</span></div>
	</div>
	<p class="tt-note" data-start></p>
	<div class="tt-list"><button type="button" class="tt-row tt-leads" data-do="clock" aria-expanded="false"><span>${t("clock")}</span><em></em>${icons.down}</button><div class="tt-clock" hidden></div></div>
	<p class="tt-wrong" role="alert" hidden></p>`;
	const wrong = el.querySelector(".tt-wrong") as HTMLElement;
	const draw = () => {
		(el.querySelector("[data-start]") as HTMLElement).textContent = start
			? t("startNote", { date: words.date(start) })
			: t("startNone");
		(
			el.querySelector('[data-step="weeks"] output') as HTMLElement
		).textContent = String(weeks);
		(
			el.querySelector('[data-step="periods"] output') as HTMLElement
		).textContent = String(periods.length);
		for (const button of el.querySelectorAll<HTMLElement>("[data-size]"))
			button.setAttribute(
				"aria-pressed",
				String(Number(button.dataset.size) === (group ?? 1)),
			);
	};
	let isOpen = false;
	const openClock = (open: boolean) => {
		isOpen = open;
		(el.querySelector(".tt-clock") as HTMLElement).hidden = !open;
		el.querySelector("[data-do=clock]")?.setAttribute(
			"aria-expanded",
			String(open),
		);
		layer.place();
	};
	const drawClock = () => {
		(el.querySelector(".tt-leads em") as HTMLElement).textContent =
			`${periods[0].from}–${periods[periods.length - 1].to}`;
		(el.querySelector(".tt-clock") as HTMLElement).innerHTML = periods
			.map(
				({ from, to }, i) =>
					`<div class="tt-row"><span>${i + 1}</span><input type="time" data-at="${i}" data-end="from" value="${from}" aria-label="${t("from", { n: i + 1 })}"><i>–</i><input type="time" data-at="${i}" data-end="to" value="${to}" aria-label="${t("to", { n: i + 1 })}"></div>`,
			)
			.join("");
	};

	el.addEventListener("input", (e) => {
		const input = e.target as HTMLInputElement;
		wrong.hidden = true;
		if (input.name === "start") {
			start = input.value ? mondayOf(input.value) : undefined;
			draw();
		} else if (input.dataset.at)
			periods[Number(input.dataset.at)][input.dataset.end as "from" | "to"] =
				input.value;
	});
	const resize = (count: number) => {
		if (count >= least && count <= MAX_PERIODS) {
			periods = periods.slice(0, count);
			while (periods.length < count) {
				const last = periods[periods.length - 1];
				const end = isClock(last?.to) ? minutesOf(last.to) : 470;
				// The day is over.
				if (end + 55 >= 1440) return;
				periods.push({ from: clockOf(end + 10), to: clockOf(end + 55) });
			}
		}
	};
	const step = (name: string, by: number) => {
		if (name === "weeks") weeks = Math.min(MAX_WEEKS, Math.max(1, weeks + by));
		else resize(periods.length + by * (group ?? 1));
		draw();
		if (name !== "weeks") drawClock();
		layer.place();
	};
	el.addEventListener("click", (e) => {
		const target = e.target as Element;
		if (target instanceof HTMLInputElement && target.type === "date")
			// Without the browser's own small button; where it may not, one types.
			try {
				target.showPicker?.();
			} catch {}
		const by = target.closest<HTMLElement>("[data-by]");
		if (by)
			return step(by.parentElement?.dataset.step ?? "", Number(by.dataset.by));
		const button = target.closest<HTMLElement>("[data-do]");
		switch (button?.dataset.do) {
			case "close":
				return layer.close();
			case "clock":
				return openClock(!isOpen);
			case "rows":
				group = Number(button.dataset.size) === 1 ? undefined : 2;
				// Half a row cannot be drawn.
				if (group && periods.length % 2) resize(periods.length + 1);
				draw();
				return drawClock();
			case "save": {
				const bad = periods.findIndex(
					({ from, to }, i) =>
						!isClock(from) ||
						!isClock(to) ||
						from >= to ||
						(i > 0 && from < periods[i - 1].to),
				);
				if (bad >= 0) {
					wrong.textContent = t("badTime", { n: bad + 1 });
					wrong.hidden = false;
					openClock(true);
					return wrong.scrollIntoView({ block: "nearest" });
				}
				const { name: _n, start: _s, group: _g, ...rest } = table;
				const name = el
					.querySelector<HTMLInputElement>('[name="title"]')
					?.value.trim();
				layer.close();
				return options.save({
					...rest,
					...(name ? { name } : null),
					...(start ? { start } : null),
					// An odd one would be half a row.
					...(group && periods.length % group === 0 ? { group } : null),
					weeks,
					periods,
				});
			}
		}
	});
	draw();
	drawClock();
	layer.place();
	return layer;
}

export interface ImportOptions extends LayerOptions {
	words: Words;
	table: Timetable;
	now(): Date;
	/** To be looked at before any of it is kept. */
	show(found: Found): void;
}

export function openImport(options: ImportOptions) {
	const { words, table, now } = options;
	const { t } = words;
	const layer = openLayer(options);
	const { el } = layer;
	let found: Found | null = null;

	el.innerHTML = `${bar(t("cancel"), t("import"))}
	<p class="tt-note">${t("importNote")}</p>
	<textarea class="tt-field" placeholder="${t("paste")}" aria-label="${t("paste")}" autocapitalize="off" autocomplete="off" spellcheck="false"></textarea>
	<div class="tt-read" aria-live="polite"></div>
	<button type="button" class="tt-main-button" data-do="show" hidden>${t("show")}</button>`;
	const area = el.querySelector("textarea") as HTMLTextAreaElement;
	const read = el.querySelector(".tt-read") as HTMLElement;
	const show = el.querySelector<HTMLElement>("[data-do=show]") as HTMLElement;

	const lines = (of: Found) => {
		const count = lessonsOf({ ...table, courses: of.courses }).length;
		return [
			count > 0 && t("foundCount", { count }),
			of.start && t("foundStart", { date: words.date(of.start) }),
			count > 0 &&
				of.read.length > 0 &&
				t("foundWeeks", {
					weeks: t(of.read.length === 1 ? "weekOne" : "weeks", {
						weeks: writeWeeks(of.read)
							.replaceAll("-", "–")
							.replaceAll(",", "、"),
					}),
				}),
			of.lost.length > 0 && t("foundLost", { text: of.lost.join("；") }),
		].filter((line): line is string => Boolean(line));
	};
	const draw = (failed = false) => {
		read.innerHTML = `${failed ? `<p class="tt-wrong">${t("nothing")}</p>` : ""}${
			found
				? lines(found)
						.map((line) => `<p>${esc(line)}</p>`)
						.join("")
				: ""
		}${
			found?.ask
				? `<h3>${t("askWeek")}</h3><div class="tt-pad" style="grid-template-columns:repeat(${Math.min(9, Math.max(5, found.ask.length))},1fr)">${found.ask.map((week) => `<button type="button" data-week="${week}" aria-label="${t("week", { week })}">${week}</button>`).join("")}</div>`
				: ""
		}`;
		show.hidden = !found?.courses.length;
		layer.place();
	};
	const take = (source: Source) => {
		const next = readSchool(source, found, now());
		if (next) found = next;
		area.value = "";
		draw(!next);
	};
	area.addEventListener("paste", (e) => {
		const html = e.clipboardData?.getData("text/html") ?? "";
		const text = e.clipboardData?.getData("text/plain") ?? "";
		if (!html && !text) return;
		// The page it was copied from, with its columns, is lost in a text field.
		e.preventDefault();
		take({ html, text });
	});
	// A keyboard that puts it in without a paste, or something dropped here.
	let length = 0;
	area.addEventListener("input", () => {
		const more = area.value.length - length;
		length = area.value.length;
		if (more > 20) {
			take({ text: area.value });
			length = 0;
		}
	});
	el.addEventListener("click", (e) => {
		const target = e.target as Element;
		const week = target.closest<HTMLElement>("[data-week]");
		if (week && found) {
			found = tellWeek(found, Number(week.dataset.week), now());
			return draw();
		}
		const button = target.closest<HTMLElement>("[data-do]");
		if (button?.dataset.do === "close") layer.close();
		if (button?.dataset.do !== "show" || !found) return;
		if (!newIn(withFound(table, found), found.courses).length) {
			read.innerHTML = `<p>${t("nothingNew")}</p>`;
			return;
		}
		layer.close();
		options.show(found);
	});
	layer.place();
	area.focus({ preventScroll: true });
	return layer;
}

/**
 * What was copied, as rows: in the plain text of a table one no longer sees
 * which day a lesson is on, where one is over several rows.
 */
export function rowsText(html: string): string | null {
	const page = new DOMParser().parseFromString(html, "text/html");
	const tables = [...page.querySelectorAll("table")].filter(
		(table) => !table.querySelector("table"),
	);
	const parts = tables.flatMap((table) => {
		const grid: string[][] = [];
		[...table.rows].forEach((row, r) => {
			grid[r] ??= [];
			let c = 0;
			for (const cell of row.cells) {
				while (grid[r][c] !== undefined) c++;
				for (const line of cell.querySelectorAll("br, p, div, li"))
					line.before("\n");
				const text = (cell.textContent ?? "")
					.split("\n")
					.map((each) => each.replace(/\s+/g, " ").trim())
					.filter(Boolean)
					.join(" / ");
				const rows = Math.min(cell.rowSpan || 1, table.rows.length - r);
				const columns = Math.min(cell.colSpan, 20);
				for (let y = 0; y < rows; y++)
					for (let x = 0; x < columns; x++) {
						grid[r + y] ??= [];
						grid[r + y][c + x] = text;
					}
				c += columns;
			}
		});
		const lines = grid.map((row) => Array.from(row, (cell) => cell ?? ""));
		return lines.some((row) => row.length > 1)
			? [lines.map((row) => row.join(" | ")).join("\n")]
			: [];
	});
	return parts.length ? parts.join("\n\n") : null;
}

/** For an assistant: whatever one has, or what is to be different. */
export function openAsk(
	options: LayerOptions & { words: Words; send(text: string): void },
): Layer {
	const { t } = options.words;
	const layer = openLayer(options);
	const { el } = layer;
	el.innerHTML = `${bar(t("cancel"), t("ask"))}
	<p class="tt-note">${t("askNote")}</p>
	<textarea class="tt-field" placeholder="${t("askPaste")}" aria-label="${t("askPaste")}" autocapitalize="off" autocomplete="off" spellcheck="false"></textarea>
	<button type="button" class="tt-main-button" data-do="send" disabled>${t("askSend")}</button>`;
	const area = el.querySelector("textarea") as HTMLTextAreaElement;
	const button = el.querySelector("[data-do=send]") as HTMLButtonElement;
	const send = () => {
		const text = area.value.trim();
		if (!text) return;
		layer.close();
		options.send(text);
	};
	area.addEventListener("paste", (e) => {
		const text = rowsText(e.clipboardData?.getData("text/html") ?? "");
		if (!text) return;
		e.preventDefault();
		area.setRangeText(text, area.selectionStart, area.selectionEnd, "end");
		area.dispatchEvent(new Event("input"));
	});
	area.addEventListener("input", () => {
		button.disabled = !area.value.trim();
	});
	area.addEventListener("keydown", (e) => {
		if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || e.isComposing) return;
		e.preventDefault();
		send();
	});
	el.addEventListener("click", (e) => {
		const pressed = (e.target as Element).closest<HTMLElement>("[data-do]");
		if (pressed?.dataset.do === "close") layer.close();
		if (pressed?.dataset.do === "send") send();
	});
	layer.place();
	area.focus({ preventScroll: true });
	return layer;
}
