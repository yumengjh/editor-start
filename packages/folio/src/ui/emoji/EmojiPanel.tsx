import {
	type KeyboardEvent,
	useDeferredValue,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import type { EmojiGroup } from "../../options";
import { useRuntime } from "../context";
import { keepFocus } from "../Dropdown";
import { type Anchor, useDismiss, useFloating } from "../floating";
import { defaultEmojis } from "./data";

const RECENT_KEY = "folio:emoji-recent";
const RECENT_MAX = 18;
const COLUMNS = 9;
/** A drawn emoji, flags and keycaps included. */
const PICTURE = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u;

function readRecent(): string[] {
	try {
		const saved: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
		return Array.isArray(saved)
			? saved.filter((e) => typeof e === "string").slice(0, RECENT_MAX)
			: [];
	} catch {
		return [];
	}
}

function saveRecent(emoji: string) {
	try {
		const next = [emoji, ...readRecent().filter((e) => e !== emoji)];
		localStorage.setItem(RECENT_KEY, JSON.stringify(next.slice(0, RECENT_MAX)));
	} catch {
		// Storage is off or full: nothing to remember.
	}
}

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

export default function EmojiPanel({
	anchor,
	groups,
	onPick,
	onClose,
}: {
	/** Without one the panel fills its parent: no search field, no focus. */
	anchor: Anchor | null;
	groups?: EmojiGroup[];
	onPick(emoji: string): void;
	onClose(): void;
}) {
	const docked = !anchor;
	const { t } = useRuntime();
	const panel = useRef<HTMLDivElement>(null);
	const input = useRef<HTMLInputElement>(null);
	const scroller = useRef<HTMLDivElement>(null);
	const [query, setQuery] = useState("");
	const search = useDeferredValue(query.trim().toLowerCase());
	const pos = useFloating(panel, anchor);
	useDismiss(panel, onClose, !docked);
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

	const pick = (emoji: string) => {
		saveRecent(emoji);
		onPick(emoji);
	};

	const buttons = () =>
		Array.from(
			scroller.current?.querySelectorAll<HTMLButtonElement>("[data-emoji]") ??
				[],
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
			if (e.key === "Enter" && found?.length) {
				e.preventDefault();
				pick(found[0].emoji);
			} else if (e.key === "ArrowDown") {
				e.preventDefault();
				list[0]?.focus();
			}
			return;
		}
		const step = {
			ArrowLeft: -1,
			ArrowRight: 1,
			ArrowUp: -COLUMNS,
			ArrowDown: COLUMNS,
		}[e.key];
		if (step === undefined) return;
		e.preventDefault();
		if (at + step < 0) input.current?.focus();
		else list[Math.min(at + step, list.length - 1)]?.focus();
	};

	const grid = (entries: Entry[]) => (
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
					onClick={() => pick(emoji)}
				>
					{emoji}
				</button>
			))}
		</div>
	);

	return (
		<div
			ref={panel}
			className={`fo-emoji-panel ${docked ? "docked" : "fo-floating"}`}
			role="dialog"
			aria-label={t("emoji.title")}
			style={docked ? undefined : (pos ?? { visibility: "hidden" })}
			onKeyDown={onKeyDown}
		>
			{docked ? null : (
				<input
					ref={input}
					type="search"
					className="fo-emoji-search"
					value={query}
					placeholder={t("emoji.search")}
					aria-label={t("emoji.search")}
					onChange={(e) => setQuery(e.target.value)}
				/>
			)}
			{found || sections.length < 2 ? null : (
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
			<div ref={scroller} className="fo-emoji-list">
				{found ? (
					found.length ? (
						grid(found)
					) : (
						<p className="fo-emoji-empty">{t("emoji.none")}</p>
					)
				) : (
					sections.map((s) => (
						<section key={s.id} data-section={s.id}>
							<h3>{s.label}</h3>
							{grid(s.entries)}
						</section>
					))
				)}
			</div>
		</div>
	);
}
