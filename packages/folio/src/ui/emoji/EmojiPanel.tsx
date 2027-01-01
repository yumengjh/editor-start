import {
	type KeyboardEvent,
	memo,
	startTransition,
	useCallback,
	useDeferredValue,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { flushSync } from "react-dom";
import type { EmojiGroup, StickerItem, StickerOptions } from "../../options";
import { device } from "../../storage/device";
import { whenIdle } from "../../store/schedule";
import { useRuntime } from "../context";
import { keepFocus } from "../Dropdown";
import { type Anchor, Leaving, useDismiss, useFloating } from "../floating";
import { defaultEmojis } from "./data";
import { StickerPanel } from "./StickerPanel";

const RECENT_KEY = "folio:emoji-recent";
const RECENT_MAX = 18;
const COLUMNS = 9;
const STICKER_COLUMNS = 4;
/** As many as fill the panel on a phone. The others come when it stands still. */
const AT_ONCE = 72;
const STANDS_MS = 400;
/** A drawn emoji, flags and keycaps included. */
const PICTURE = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u;

function readRecent(): string[] {
	const saved = device.get(RECENT_KEY);
	return Array.isArray(saved)
		? saved.filter((e) => typeof e === "string").slice(0, RECENT_MAX)
		: [];
}

function saveRecent(emoji: string) {
	const next = [emoji, ...readRecent().filter((e) => e !== emoji)];
	device.set(RECENT_KEY, next.slice(0, RECENT_MAX));
}

/**
 * Fetch the files of the font that the first screen needs, before it opens: by
 * setting its text where nobody sees it. `document.fonts.load()` takes every
 * file with any of the characters, 2.4 MB more than what is drawn needs.
 */
export function bringFont(layer: HTMLElement, groups?: EmojiGroup[]) {
	const all = groups ?? defaultEmojis();
	const text = document.createElement("div");
	text.className = "fo-emoji-ahead";
	text.ariaHidden = "true";
	text.textContent = [
		...readRecent(),
		...all.map(({ emojis: [first] }) => first),
		...(all[0]?.emojis ?? []),
	]
		.map((item) => (typeof item === "string" ? item : (item?.emoji ?? "")))
		.join(" ");
	layer.append(text);
	// They are asked for as it is laid out, and are ready some time after that.
	requestAnimationFrame(() =>
		requestAnimationFrame(() => document.fonts.ready.then(() => text.remove())),
	);
}

/** The part used last, for the next time the panel opens. */
let lastPart: "emoji" | "stickers" = "emoji";

interface Entry {
	emoji: string;
	/** Keywords, lower case; the first is the tooltip. */
	keywords: string;
}
interface Section {
	id: string;
	label: string;
	entries: Entry[];
}

/** The sections as far as the first `count` emoji of them go. */
function upTo(sections: Section[], count: number): Section[] {
	let left = count;
	return sections.flatMap((section) => {
		const { entries } = section;
		const room = left;
		left -= entries.length;
		if (room <= 0) return [];
		return room >= entries.length
			? [section]
			: [{ ...section, entries: entries.slice(0, room) }];
	});
}

/** Kept as they are while others come after them. */
const Grid = memo(function Grid({
	entries,
	docked,
	onPick,
}: {
	entries: Entry[];
	docked: boolean;
	/** The same one each time. */
	onPick(emoji: string): void;
}) {
	return (
		// Text faces such as (^_^) are wider than a grid cell.
		<div
			className="fo-emoji-grid"
			data-text={entries.some((e) => !PICTURE.test(e.emoji)) ? "" : undefined}
		>
			{entries.map(({ emoji, keywords }) => (
				<button
					key={emoji}
					type="button"
					data-emoji=""
					className="fo-emoji"
					title={keywords.split(" ")[0] || undefined}
					aria-label={keywords ? `${emoji} ${keywords.split(" ")[0]}` : emoji}
					onMouseDown={docked ? keepFocus : undefined}
					onClick={() => onPick(emoji)}
				>
					{emoji}
				</button>
			))}
		</div>
	);
});

export default function EmojiPanel({
	anchor,
	trigger,
	groups,
	stickers,
	onPick,
	onSticker,
	onClose,
}: {
	/** Without one the panel fills its parent: no search field, no focus. */
	anchor: Anchor | null;
	/** The button it opened from: a press there is for the button to handle. */
	trigger?: HTMLElement;
	/** Empty: no emoji, only stickers. */
	groups?: EmojiGroup[];
	stickers?: StickerOptions;
	onPick(emoji: string): void;
	onSticker(sticker: StickerItem): void;
	onClose(): void;
}) {
	const docked = !anchor;
	const { t, keyboard, layer } = useRuntime();
	const panel = useRef<HTMLDivElement>(null);
	const input = useRef<HTMLInputElement>(null);
	const scroller = useRef<HTMLDivElement>(null);
	const [query, setQuery] = useState("");
	const onlyStickers = groups?.length === 0;
	const [chosen, setChosen] = useState(lastPart);
	const part = onlyStickers || chosen === "stickers" ? stickers : undefined;
	const search = useDeferredValue(query.trim().toLowerCase());
	const pos = useFloating(panel, anchor);
	// A press on the screen that makes stickers is not one beside the panel.
	const dismiss = useCallback(() => {
		if (!keyboard.held) onClose();
	}, [keyboard, onClose]);
	const button = useMemo(() => ({ current: trigger ?? null }), [trigger]);
	useDismiss(panel, dismiss, !docked, button);
	// Hidden until placed, and a hidden field cannot take the focus.
	const placed = pos !== null;
	useEffect(() => {
		if (placed) input.current?.focus({ preventScroll: true });
	}, [placed]);

	const sections = useMemo<Section[]>(() => {
		const all = (groups ?? defaultEmojis()).map((group, i) => ({
			id: `group-${i}`,
			label: t(group.label),
			entries: group.emojis.map((item) =>
				typeof item === "string"
					? { emoji: item, keywords: "" }
					: {
							emoji: item.emoji,
							keywords: (item.keywords ?? "").toLowerCase(),
						},
			),
		}));
		const known = new Map(
			all.flatMap((g) => g.entries.map((e) => [e.emoji, e] as const)),
		);
		// Recents are shared by the page's editors: show only what this one offers.
		const recent = readRecent().flatMap((e) => known.get(e) ?? []);
		return recent.length
			? [{ id: "recent", label: t("emoji.recent"), entries: recent }, ...all]
			: all;
	}, [groups, t]);

	const found = useMemo(() => {
		if (!search) return null;
		const words = search.split(/\s+/);
		return sections
			.filter((s) => s.id !== "recent")
			.flatMap((s) => s.entries)
			.filter(
				(e) =>
					e.emoji === search ||
					words.every((word) => e.keywords.includes(word)),
			);
	}, [sections, search]);

	const [count, setCount] = useState(AT_ONCE);
	const total = useMemo(
		() => sections.reduce((sum, { entries }) => sum + entries.length, 0),
		[sections],
	);
	const shown = useMemo(() => upTo(sections, count), [sections, count]);
	const waiting = count < total && !part && !found;
	// Some after others, so that neither opening nor scrolling waits for them.
	useEffect(() => {
		if (!waiting) return;
		let stop = () => {};
		const timer = setTimeout(
			() => {
				stop = whenIdle(
					() => startTransition(() => setCount((now) => now + AT_ONCE)),
					200,
				);
			},
			count > AT_ONCE ? 0 : STANDS_MS,
		);
		return () => {
			clearTimeout(timer);
			stop();
		};
	}, [waiting, count]);
	const showAll = () => {
		if (waiting) flushSync(() => setCount(total));
	};

	// With `emojiFont` a group takes that font once it is seen: a font comes in
	// many files, and only those of the emoji on screen are worth a download.
	const grouped = found === null;
	// biome-ignore lint/correctness/useExhaustiveDependencies: new groups are new elements
	useEffect(() => {
		const list = scroller.current;
		if (!list || !grouped || part) return;
		const seen = new IntersectionObserver(
			(entries) => {
				for (const { isIntersecting, target } of entries)
					if (isIntersecting) {
						target.setAttribute("data-seen", "");
						seen.unobserve(target);
					}
			},
			{ root: list },
		);
		for (const group of list.querySelectorAll("section")) seen.observe(group);
		return () => seen.disconnect();
	}, [grouped, sections, part, count]);

	const picked = useRef(onPick);
	picked.current = onPick;
	const pick = useCallback((emoji: string) => {
		saveRecent(emoji);
		picked.current(emoji);
	}, []);

	const buttons = () =>
		Array.from(
			panel.current?.querySelectorAll<HTMLButtonElement>("[data-emoji]") ?? [],
		);

	const onKeyDown = (e: KeyboardEvent) => {
		if (e.nativeEvent.isComposing) return;
		if (e.key === "Escape") {
			e.preventDefault();
			onClose();
			return;
		}
		const list = buttons();
		const at = list.indexOf(document.activeElement as HTMLButtonElement);
		if (at < 0) {
			if (e.key === "Enter" && search && (part ? list[0] : found?.length)) {
				e.preventDefault();
				if (part) list[0].click();
				else if (found) pick(found[0].emoji);
			} else if (e.key === "ArrowDown") {
				e.preventDefault();
				list[0]?.focus();
			}
			return;
		}
		const columns = part ? STICKER_COLUMNS : COLUMNS;
		const step = {
			ArrowLeft: -1,
			ArrowRight: 1,
			ArrowUp: -columns,
			ArrowDown: columns,
		}[e.key];
		if (step === undefined) return;
		e.preventDefault();
		if (at + step < 0) input.current?.focus();
		else list[Math.min(at + step, list.length - 1)]?.focus();
	};

	const content = (
		<div
			ref={panel}
			className={`fo-emoji-panel ${docked ? "docked" : "fo-floating"}`}
			role="dialog"
			aria-label={t("emoji.title")}
			style={docked ? undefined : (pos ?? { visibility: "hidden" })}
			onKeyDown={onKeyDown}
		>
			{stickers && !onlyStickers ? (
				<div className="fo-choice fo-emoji-parts">
					{(["emoji", "stickers"] as const).map((name) => (
						<button
							key={name}
							type="button"
							className={
								(name === "stickers") === Boolean(part) ? "on" : undefined
							}
							aria-pressed={(name === "stickers") === Boolean(part)}
							onMouseDown={docked ? keepFocus : undefined}
							onClick={() => {
								lastPart = name;
								setChosen(name);
							}}
						>
							{t(name === "emoji" ? "emoji.title" : "sticker.title")}
						</button>
					))}
				</div>
			) : null}
			{docked ? null : (
				<input
					ref={input}
					type="search"
					className="fo-emoji-search"
					value={query}
					placeholder={t(part ? "sticker.search" : "emoji.search")}
					aria-label={t(part ? "sticker.search" : "emoji.search")}
					onChange={(e) => setQuery(e.target.value)}
				/>
			)}
			{part ? (
				<StickerPanel
					source={part}
					search={search}
					docked={docked}
					onPick={onSticker}
				/>
			) : null}
			{part || found || sections.length < 2 ? null : (
				<div className="fo-emoji-tabs">
					{sections.map((s) => (
						<button
							key={s.id}
							type="button"
							className="fo-emoji-tab"
							title={s.label}
							aria-label={s.label}
							onMouseDown={docked ? keepFocus : undefined}
							onClick={() => {
								showAll();
								const list = scroller.current;
								const target = list?.querySelector<HTMLElement>(
									`[data-section="${s.id}"]`,
								);
								if (list && target) list.scrollTop = target.offsetTop;
							}}
						>
							{s.id === "recent" ? "🕘" : s.entries[0]?.emoji}
						</button>
					))}
				</div>
			)}
			<div
				ref={scroller}
				className="fo-emoji-list"
				hidden={Boolean(part)}
				onScroll={(e) => {
					const { scrollTop, clientHeight, scrollHeight } = e.currentTarget;
					// Faster than they come.
					if (waiting && scrollTop + 2 * clientHeight > scrollHeight) showAll();
				}}
			>
				{part ? null : found ? (
					found.length ? (
						<Grid entries={found} docked={docked} onPick={pick} />
					) : (
						<p className="fo-emoji-empty">{t("emoji.none")}</p>
					)
				) : (
					shown.map((s) => (
						<section key={s.id} data-section={s.id}>
							<h3>{s.label}</h3>
							<Grid entries={s.entries} docked={docked} onPick={pick} />
						</section>
					))
				)}
			</div>
		</div>
	);
	return docked ? (
		content
	) : (
		<Leaving of={panel} layer={layer}>
			{content}
		</Leaving>
	);
}
