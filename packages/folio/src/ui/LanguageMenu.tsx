import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
	CODE_LANGUAGES,
	findLanguage,
	isPlainText,
	languageLabel,
	searchLanguages,
} from "../code/languages";
import { useRuntime } from "./context";
import { Dropdown, keepFocus, MenuItem } from "./Dropdown";
import { Icons } from "./icons";

interface Choice {
	/** What is written after ```; "" for plain text. */
	name: string;
	label: string;
}

const LANGUAGES: Choice[] = CODE_LANGUAGES.map(({ id, label }) => ({
	name: id,
	label,
}));

/** The language of a code block: a button with a menu one can search. */
export function LanguageMenu({
	value,
	onPick,
}: {
	value: string;
	onPick(name: string): void;
}) {
	const { t } = useRuntime();
	const label = languageLabel(value) || t("code.plain");
	return (
		<Dropdown
			className="fo-lang-menu"
			role="dialog"
			trigger={({ ref, open, toggle }) => (
				<button
					ref={ref}
					type="button"
					className="fo-code-lang"
					aria-haspopup="dialog"
					aria-expanded={open}
					aria-label={`${t("code.language")}: ${label}`}
					title={t("code.language")}
					onMouseDown={keepFocus}
					onClick={toggle}
				>
					<span>{label}</span>
					<Icons.ChevronDown size={12} />
				</button>
			)}
		>
			{(close) => (
				<Languages
					value={value}
					onPick={(name) => {
						onPick(name);
						close();
					}}
				/>
			)}
		</Dropdown>
	);
}

function Languages({
	value,
	onPick,
}: {
	value: string;
	onPick(name: string): void;
}) {
	const { t } = useRuntime();
	const search = useRef<HTMLInputElement>(null);
	const list = useRef<HTMLDivElement>(null);
	const [query, setQuery] = useState("");
	const plain = t("code.plain");
	const choices = useMemo(() => {
		const name = query.trim().replace(/[\s`]+/g, "-");
		const text = { name: "", label: plain };
		if (!name) return [text, ...LANGUAGES];
		const found: Choice[] = searchLanguages(name).map(({ id, label }) => ({
			name: id,
			label,
		}));
		if (isPlainText(name) || plain.toLowerCase().includes(name.toLowerCase()))
			found.unshift(text);
		// A language this editor has no colors for is still one to name.
		else if (!findLanguage(name))
			found.push({ name, label: t("code.useName", { name }) });
		return found;
	}, [query, plain, t]);
	const current = isPlainText(value)
		? ""
		: (findLanguage(value)?.id ?? value.toLowerCase());
	const [active, setActive] = useState(() =>
		Math.max(
			0,
			choices.findIndex((choice) => choice.name === current),
		),
	);

	// With a mouse one can type at once, and is back in the code afterwards. On
	// a phone that would bring up a keyboard over a list to tap on.
	useLayoutEffect(() => {
		if (window.matchMedia("(pointer: coarse)").matches) return;
		const previous = document.activeElement;
		// The menu is not visible before it has its place, and takes no focus.
		const frame = requestAnimationFrame(() =>
			search.current?.focus({ preventScroll: true }),
		);
		return () => {
			cancelAnimationFrame(frame);
			if (previous instanceof HTMLTextAreaElement && previous.isConnected)
				previous.focus({ preventScroll: true });
		};
	}, []);

	const opened = useRef(false);
	useEffect(() => {
		const box = list.current;
		const row = box?.children[active];
		if (!box || !(row instanceof HTMLElement)) return;
		const top = row.offsetTop - box.offsetTop;
		if (!opened.current) {
			opened.current = true;
			box.scrollTop = top - (box.clientHeight - row.offsetHeight) / 2;
		} else if (top < box.scrollTop) box.scrollTop = top;
		else if (top + row.offsetHeight > box.scrollTop + box.clientHeight)
			box.scrollTop = top + row.offsetHeight - box.clientHeight;
	}, [active]);

	return (
		<>
			<input
				ref={search}
				className="fo-menu-search"
				type="text"
				value={query}
				placeholder={t("code.search")}
				aria-label={t("code.search")}
				autoCapitalize="off"
				autoComplete="off"
				autoCorrect="off"
				spellCheck={false}
				enterKeyHint="done"
				onChange={(e) => {
					setQuery(e.target.value);
					setActive(0);
				}}
				onKeyDown={(e) => {
					if (e.nativeEvent.isComposing || e.keyCode === 229) return;
					const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
					if (step) {
						e.preventDefault();
						setActive((active + step + choices.length) % choices.length);
					} else if (e.key === "Enter" && choices[active]) {
						e.preventDefault();
						onPick(choices[active].name);
					}
				}}
			/>
			<div ref={list} className="fo-lang-list">
				{choices.map((choice, i) => (
					<MenuItem
						key={choice.name}
						label={choice.label}
						on={i === active}
						checked={choice.name === current}
						hint={
							choice.name === current ? <Icons.Check size={15} /> : undefined
						}
						onClick={() => onPick(choice.name)}
					/>
				))}
			</div>
		</>
	);
}
