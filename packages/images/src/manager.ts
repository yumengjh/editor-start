/** What is there: which pictures are used, and those that nobody uses removed. */
import {
	type Cleaning,
	type Found,
	type Hosting,
	hostingFor,
	problemOf,
	type Storage,
} from "./hosting";
import { type Translate, translator } from "./locale";
import { seenNow } from "./session";
import { esc, sizeText, wordsOf } from "./settings";
import type { ImageProvider } from "./types";
import {
	type Documents,
	markOf,
	UnlistedDocuments,
	UnreadDocument,
	type Usage,
	usageOf,
} from "./usage";

/** Its document may not have come here yet from another device. */
const FRESH_DAYS = 7;
const SHOWN = 60;

type Kind = "used" | "unused" | "unsure";
const KINDS: Kind[] = ["used", "unused", "unsure"];

/** `known` false: it was not sent from here, as far as one knows. */
export function kindOf(picture: Found, usage: Usage): Kind {
	const mark = markOf(picture.name);
	if (usage.documents.has(mark) || usage.others.has(mark)) return "used";
	return picture.sentAt === undefined ? "unsure" : "unused";
}
/** Those that go without looking at each. */
export const isDue = (picture: Found, usage: Usage, now = Date.now()) =>
	kindOf(picture, usage) === "unused" &&
	now - (picture.sentAt ?? now) > FRESH_DAYS * 24 * 3600_000;

const sizeOf = (pictures: readonly { size: number }[]) =>
	sizeText(pictures.reduce((sum, { size }) => sum + size, 0));

type Notice = { words: string; key?: string; isWrong?: boolean } | null;

export interface ManagerParts {
	hosting: Hosting;
	storage: Storage;
	/** Without them one can only look. */
	documents?: Documents;
	locale: string;
	t: Translate;
}

export function drawManager(
	el: HTMLElement,
	{ hosting, storage, documents, locale, t }: ManagerParts,
): () => void {
	const ending = new AbortController();
	const { signal } = ending;
	let pictures: Found[] = [];
	let usage: Usage | null = null;
	let cleanings: { key: string; value: Cleaning }[] = [];
	let kind: Kind = "unused";
	let shown = SHOWN;
	let looked: Found | null = null;
	/** What the user is asked about. */
	let asked: Found[] | null = null;
	/** The list is asked for; what was there the last time is shown meanwhile. */
	let looking: Promise<void> | null = null;
	/** Something was shown already. */
	let isKnown = false;
	/** What goes on with the pictures themselves; "" for nothing. */
	let doing = "";
	/** Those that it is about, by name. */
	let going = new Set<string>();
	/** How it went, where the user pressed. */
	let notice: Notice = null;
	/** Why the list is not complete. */
	let wrong = "";

	el.innerHTML = `<div data-part="top"></div><div data-part="grid"></div><div data-part="one" class="im-one" aria-live="polite" hidden></div>`;
	const [top, grid, one] = [...el.children] as HTMLElement[];
	const ring = `<i class="im-ring" aria-hidden="true"></i>`;

	const count = (key: string, all: readonly { size: number }[]) =>
		t(`images.${key}${all.length === 1 ? "_one" : ""}`, {
			count: all.length,
			size: sizeOf(all),
		});
	const button = (what: string, words: string, look = "", more = "") =>
		`<button type="button" data-do="${what}" class="${look}" ${doing ? "disabled" : ""} ${more}>${esc(words)}</button>`;
	const ofKind = (which: Kind) =>
		usage
			? pictures.filter((it) => kindOf(it, usage as Usage) === which)
			: pictures;
	const due = () =>
		usage ? pictures.filter((it) => isDue(it, usage as Usage)) : [];

	const question = (all: Found[]) =>
		`<div class="im-ask" role="alertdialog" aria-label="${count("ask", all)}"><span>${count("ask", all)}</span>${button("no", t("images.cancel"))}${button("yes", t("images.remove"), "im-danger")}</div>`;

	const drawTop = () => {
		const isReady = isKnown || pictures.length || usage;
		const all = due();
		const isAll = asked && !looked;
		const when = new Intl.DateTimeFormat(locale, {
			month: "short",
			day: "numeric",
			hour: "2-digit",
			minute: "2-digit",
		});
		top.innerHTML = `<p class="im-state" role="status">${isReady ? `<span>${esc(count("total", pictures))}</span>` : ""}${looking ? `${ring}<span class="im-faint">${t(isReady ? "images.updating" : "images.looking")}</span>` : ""}</p>
${wrong ? `<p class="im-wrong" role="alert">${esc(wrong)}</p>${button("again", t("images.retry"), "im-link")}` : ""}
${
	usage
		? `${doing && !isAll ? "" : isAll && asked ? question(asked) : all.length ? button("clean", count("clean", all), "im-main") : `<p class="im-soft">${t("images.cleanNone")}</p>`}
	<p class="im-soft">${t("images.cleanNote", { days: FRESH_DAYS })}</p>`
		: isReady && !documents
			? `<p class="im-soft">${t("images.lookOnly")}</p>`
			: ""
}
${cleanings
	.filter(({ value }) => !value.pending)
	.map(
		({ key, value }) =>
			`<div class="im-row"><span>${esc(t(`images.cleaned${value.pictures.length === 1 ? "_one" : ""}`, { when: when.format(Number(key)), count: value.pictures.length, size: sizeOf(value.pictures) }))}</span>${button("restore", t("images.restore"), "", `data-key="${esc(key)}"`)}</div>`,
	)
	.join("")}
${
	usage
		? `<div class="im-seg im-kinds" role="group">${KINDS.map((it) => `<button type="button" data-do="kind" data-kind="${it}" aria-pressed="${it === kind}">${t(`images.${it}`)} ${ofKind(it).length}</button>`).join("")}</div>
	${kind === "unsure" ? `<p class="im-soft">${t("images.unsureNote")}</p>` : ""}`
		: ""
}`;
	};

	const drawGrid = () => {
		// Asked about all at once: just those, to see what goes.
		const all =
			asked && !looked
				? asked
				: going.size > 1
					? pictures.filter(({ name }) => going.has(name))
					: ofKind(kind);
		grid.innerHTML = all.length
			? `<div class="im-grid">${all
					.slice(0, shown)
					.map(
						({ name, address, size }) =>
							`<button type="button" data-do="look" data-name="${esc(name)}" aria-pressed="${name === looked?.name}" aria-label="${esc(name)}, ${sizeText(size)}" ${going.has(name) ? "data-going" : ""}><img src="${esc(address)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">${going.has(name) ? ring : ""}</button>`,
					)
					.join(
						"",
					)}</div>${all.length > shown ? button("more", t("images.more"), "im-link") : ""}`
			: usage
				? `<p class="im-soft">${t("images.emptyList")}</p>`
				: looking && !isKnown
					? `<div class="im-grid" aria-hidden="true">${"<b></b>".repeat(8)}</div>`
					: "";
	};

	const drawOne = () => {
		one.hidden = !(doing || notice || looked);
		one.toggleAttribute("data-says", Boolean(doing || notice));
		for (const each of grid.querySelectorAll<HTMLElement>("[data-name]"))
			each.setAttribute(
				"aria-pressed",
				String(each.dataset.name === looked?.name),
			);
		if (doing) one.innerHTML = `${ring}<p>${esc(doing)}</p>`;
		else if (notice)
			one.innerHTML = `<p class="${notice.isWrong ? "im-bad" : ""}">${esc(notice.words)}</p>${notice.key ? button("restore", t("images.restore"), "", `data-key="${esc(notice.key)}"`) : ""}${button("ok", t("images.ok"))}`;
		if (doing || notice || !looked) return;
		const { name, address, size, sentAt } = looked;
		const titles = usage?.documents.get(markOf(name)) ?? [];
		const isUsed = usage && kindOf(looked, usage) === "used";
		const where = !usage
			? ""
			: titles.length
				? t("images.usedIn", { titles: [...new Set(titles)].join(", ") })
				: t(isUsed ? "images.usedInOld" : "images.usedNowhere");
		const date = sentAt && new Intl.DateTimeFormat(locale).format(sentAt);
		one.innerHTML =
			asked && asked[0] === looked
				? question(asked)
				: `<p><b>${[sizeText(size), date].filter(Boolean).join(" · ")}</b><br>${esc(where)}</p>
	<a href="${esc(address)}" target="_blank" rel="noreferrer">${t("images.open")}</a>${usage && !isUsed ? button("remove", t("images.remove"), "im-danger") : ""}`;
	};
	const draw = () => {
		drawTop();
		drawGrid();
		drawOne();
	};

	const say = (error: unknown) =>
		error instanceof UnreadDocument
			? t("images.unread", { title: error.title })
			: error instanceof UnlistedDocuments
				? t("images.unlisted", { why: error.message })
				: wordsOf(problemOf(error), t);

	/** Everything that names a picture; another look each time, as it changes. */
	const lookForUse = async (isFinal = true): Promise<Usage | null> => {
		if (!documents) return null;
		const records = (await storage.records?.()) ?? [];
		const others = records.filter(({ name }) => !name.startsWith("images/"));
		return usageOf(
			documents,
			others.map(({ value }) => value),
			seenNow(),
			{ isFinal },
		);
	};

	const readCleanings = async () => {
		cleanings = hosting.canRestore ? await hosting.cleanings() : [];
	};
	const complain = (error: unknown) => {
		const isKnownTo =
			error instanceof UnreadDocument || error instanceof UnlistedDocuments;
		if (!isKnownTo && problemOf(error).detail) console.error("Images:", error);
		return say(error);
	};

	const lookAnew = async () => {
		await hosting.ready;
		await readCleanings();
		if (!isKnown) {
			const seen = await hosting.seen();
			if (seen) {
				pictures = seen;
				// By what this device knows, until it knows better.
				usage = await lookForUse(false).catch(() => null);
				isKnown = true;
				if (!signal.aborted) draw();
			}
		}
		// Begun on this page before it was left, and not done yet.
		if (hosting.working && !doing) {
			doing = t("images.goesOn");
			if (!signal.aborted) draw();
			await hosting.working;
			doing = "";
			await readCleanings();
		}
		const uses = lookForUse().then(
			(found) => ({ found }),
			(error: unknown) => ({ error }),
		);
		const there = await hosting.list(signal);
		if (!isKnown) {
			// They can be looked at while the documents are read.
			pictures = there;
			isKnown = true;
			draw();
		}
		const used = await uses;
		if (signal.aborted) return;
		pictures = there;
		usage = null;
		// Another one was made of each.
		looked = there.find(({ name }) => name === looked?.name) ?? null;
		void hosting.keepSeen(there);
		if ("error" in used) throw used.error;
		usage = used.found;
		if (!usage) return;
		const found = usage;
		const ours = pictures.filter(
			(it) => it.sentAt === undefined && kindOf(it, found) === "used",
		);
		const now = Date.now();
		for (const it of ours) it.sentAt = now;
		await hosting.claim(ours.map(({ name }) => name));
	};

	const look = () => {
		looking ??= (async () => {
			wrong = "";
			draw();
			let isWell = false;
			try {
				await lookAnew();
				isWell = true;
			} catch (error) {
				if (signal.aborted) return;
				wrong = complain(error);
				if (asked && !usage) asked = null;
			}
			looking = null;
			if (signal.aborted) return;
			draw();
			if (isWell && usage) await finish();
		})();
		return looking;
	};

	/** Shown at the bottom, which is in view wherever one pressed. */
	const work = async (
		words: string,
		all: readonly { name: string }[],
		what: () => Promise<Notice>,
		failed: (error: unknown) => string = complain,
	) => {
		if (doing) return;
		doing = words;
		going = new Set(all.map(({ name }) => name));
		asked = null;
		notice = null;
		draw();
		let said: Notice;
		try {
			said = await what();
		} catch (error) {
			said = { words: failed(error), isWrong: true };
		}
		doing = "";
		going = new Set();
		notice = said;
		if (!signal.aborted) draw();
	};
	const step = (words: string) => {
		doing = words;
		if (!signal.aborted) drawOne();
	};

	const remove = (chosen: readonly Found[], cutOff?: string) =>
		work(
			t(cutOff ? "images.goesOn" : "images.lookingForUse"),
			chosen,
			async () => {
				// Which are used may be known better in a moment.
				if (!cutOff) await looking;
				const names = new Set(chosen.map(({ name }) => name));
				const all = pictures.filter(({ name }) => names.has(name));
				const key = cutOff ?? String(Date.now());
				const gone = await hosting.remove(
					all,
					async () => {
						// Something may have been written since they were looked at.
						const now = await lookForUse();
						if (now) usage = now;
						return now ? all.filter((it) => kindOf(it, now) !== "used") : [];
					},
					(at) => {
						if (at === "removing") step(t("images.removing"));
					},
					key,
				);
				const isGone = new Set(gone.map(({ name }) => name));
				pictures = pictures.filter(({ name }) => !isGone.has(name));
				looked = null;
				await readCleanings();
				const left = all.length - gone.length;
				const words = [
					gone.length ? count("gone", gone) : "",
					left ? t("images.stillUsed", { count: left }) : "",
				];
				return {
					words: words.filter(Boolean).join(" ") || t("images.goneBefore"),
					key: gone.length && hosting.canRestore ? key : undefined,
				};
			},
			(error) =>
				problemOf(error).problem === "network"
					? t("images.cutOff", { why: complain(error) })
					: complain(error),
		);

	/** What a page that was closed, or a lost connection, left half done. */
	const finish = async () => {
		for (const cleaning of cleanings) {
			if (!cleaning.value.pending || doing) continue;
			const left = await hosting.leftOf(cleaning, pictures);
			if (signal.aborted) return;
			if (left.length) await remove(left, cleaning.key);
			else {
				await readCleanings();
				draw();
			}
		}
	};

	const restore = ({ key, value }: { key: string; value: Cleaning }) =>
		work(t("images.restoring"), [], async () => {
			await hosting.restore(key, value);
			await readCleanings();
			const sentAt = Date.now();
			const back = value.pictures.flatMap(({ address, ...it }) =>
				address ? { ...it, address, sentAt } : [],
			);
			const names = new Set(back.map(({ name }) => name));
			// Not asked for: the service may not know it everywhere yet.
			pictures = [...pictures.filter((it) => !names.has(it.name)), ...back];
			await hosting.keepSeen(pictures);
			if (back.length < value.pictures.length) void look();
			return { words: count("restored", value.pictures) };
		});

	const onClick = (e: Event) => {
		const pressed = (e.target as Element).closest<HTMLElement>("[data-do]");
		const { do: what, name, key, kind: next } = pressed?.dataset ?? {};
		if (what === "again") void look();
		else if (what === "ok") {
			notice = null;
			draw();
		} else if (doing) return;
		else if (what === "clean") {
			looked = null;
			notice = null;
			asked = due();
			// So that one sees what it is about.
			kind = "unused";
			draw();
			top.querySelector<HTMLElement>('[data-do="no"]')?.focus();
		} else if (what === "remove" && looked) {
			asked = [looked];
			drawTop();
			drawOne();
			one.querySelector<HTMLElement>('[data-do="no"]')?.focus();
		} else if (what === "no") {
			asked = null;
			draw();
		} else if (what === "yes" && asked) void remove(asked);
		else if (what === "restore") {
			const cleaning = cleanings.find((it) => it.key === key);
			if (cleaning) void restore(cleaning);
		} else if (what === "kind" && next) {
			kind = next as Kind;
			shown = SHOWN;
			looked = null;
			asked = null;
			draw();
		} else if (what === "more") {
			shown += SHOWN;
			drawGrid();
		} else if (what === "look") {
			const picture = pictures.find((it) => it.name === name);
			looked = picture && picture !== looked ? picture : null;
			notice = null;
			asked = null;
			drawTop();
			drawOne();
		}
	};
	el.classList.add("im");
	el.addEventListener("click", onClick);
	void look();
	return () => {
		ending.abort();
		el.removeEventListener("click", onClick);
		el.replaceChildren();
	};
}

export interface ImageManagerOptions {
	/** The same that the editors are given. */
	storage: Storage;
	providers: readonly ImageProvider[];
	/** All of the app's documents, also those in its trash. Without them one can only look. */
	documents?: Documents;
	/** "zh", "en". Default: of the page. */
	locale?: string;
	/** Words from elsewhere, asked for as "images.manage". */
	translate?: Translate;
}

/** The pictures that are there, for a page of an app's own. */
export function imageManager(
	el: HTMLElement,
	options: ImageManagerOptions,
): { destroy(): void } {
	const { storage, providers, documents } = options;
	const locale = options.locale ?? (document.documentElement.lang || "en");
	const t = options.translate ?? translator(locale);
	const hosting = hostingFor(storage, providers);
	const parts = { hosting, storage, documents, locale, t };
	return { destroy: drawManager(el, parts) };
}
