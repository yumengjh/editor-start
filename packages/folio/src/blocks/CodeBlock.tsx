import {
	type KeyboardEvent,
	memo,
	useCallback,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import type { CodeBlockProps } from "../code/info";
import { languageLabel } from "../code/languages";
import { type LineMark, lineColors, moveMarks, setMark } from "../code/marks";
import { copyText } from "../dom/copyText";
import { createBlock } from "../model/schema";
import type { Block } from "../model/types";
import { focusSibling, turnInto } from "../store/commands";
import { CodeArea, handleIndentKeys } from "../ui/CodeArea";
import { useRuntime } from "../ui/context";
import { keepFocus } from "../ui/Dropdown";
import { highlightCode } from "../ui/highlight";
import { Icons } from "../ui/icons";
import { LanguageMenu } from "../ui/LanguageMenu";
import { LineColorMenu } from "../ui/LineColorMenu";
import type { BlockViewProps } from "./registry";

/** Sent to a folded block that has to show its code: the search is in it. */
export const UNFOLD = "fo-unfold";

/** Without a mark there is no property either, as when read from Markdown. */
function withMarks(block: Block, next: LineMark[], code = block.props.code) {
	const { marks: _, ...props } = block.props;
	return {
		...block,
		props: { ...props, code, ...(next.length ? { marks: next } : {}) },
	};
}

function CodeBlockImpl({ block, readOnly }: BlockViewProps<CodeBlockProps>) {
	const { store, t, options } = useRuntime();
	const root = useRef<HTMLDivElement>(null);
	const ta = useRef<HTMLTextAreaElement>(null);
	const [copied, setCopied] = useState(false);
	const id = block.id;
	const { language, code, marks } = block.props;
	const count = code.split("\n").length;
	const defaults = options.codeBlock;
	// A reader's choice is theirs, the document stays as it is.
	const [view, setView] = useState<
		Partial<typeof defaults> & { collapsed?: boolean }
	>({});
	const own = readOnly ? { ...block.props, ...view } : block.props;
	const wrap = own.wrap ?? defaults.wrap;
	const lineNumbers = own.lineNumbers ?? defaults.lineNumbers;
	const show = (key: keyof typeof defaults, on: boolean) => {
		if (readOnly) return setView({ ...view, [key]: on });
		store.update(id, (b) => {
			const { [key]: _, ...props } = b.props;
			// Only what differs from the default is worth a word in the document.
			if (on !== defaults[key]) props[key] = on;
			return { ...b, props };
		});
	};

	// What the search opened stays open until the button is used.
	const folded = view.collapsed ?? block.props.collapsed === true;
	const fold = () => {
		if (document.activeElement === ta.current) {
			ta.current?.blur();
			store.select([id]);
		}
		if (readOnly) return setView({ ...view, collapsed: !folded });
		setView({});
		store.update(id, (b) => {
			const { collapsed: _, ...props } = b.props;
			return { ...b, props: folded ? props : { ...props, collapsed: true } };
		});
	};
	useLayoutEffect(() => {
		const el = root.current;
		const open = () => setView((now) => ({ ...now, collapsed: false }));
		el?.addEventListener(UNFOLD, open);
		return () => el?.removeEventListener(UNFOLD, open);
	}, []);

	useLayoutEffect(
		() =>
			store.registerFocus(id, (position) => {
				const el = ta.current;
				if (!el) return false;
				el.focus({ preventScroll: true });
				const len = el.value.length;
				let at = 0;
				if (position === "end") at = len;
				else if (typeof position === "number") at = Math.min(position, len);
				else if (typeof position === "object" && "edge" in position) {
					at = position.edge === "bottom" ? el.value.lastIndexOf("\n") + 1 : 0;
				}
				el.setSelectionRange(at, at);
				el.closest("[data-block-id]")?.scrollIntoView({ block: "nearest" });
				return true;
			}),
		[store, id],
	);

	const highlight = useCallback(
		(value: string) => highlightCode(value, language).split("\n"),
		[language],
	);

	const colors = useMemo(
		() => (marks?.length ? lineColors(marks, count) : undefined),
		[marks, count],
	);

	const onChange = (value: string) => {
		const caret = ta.current?.selectionEnd ?? value.length;
		store.update(
			id,
			(b) => withMarks(b, moveMarks(marks ?? [], code, value, caret), value),
			{ coalesce: `code:${id}` },
		);
		store.caret = { blockId: id, position: ta.current?.selectionEnd ?? 0 };
	};

	const exitBelow = () => {
		const index = store.indexOf(id);
		const next = store.state.blocks[index + 1];
		if (next) return store.focus(next.id, "start");
		const fresh = createBlock("paragraph");
		store.insertAfter(id, [fresh], {
			focus: { blockId: fresh.id, position: "start" },
		});
	};

	const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
		const el = e.currentTarget;
		const { selectionStart: s, selectionEnd: end, value } = el;
		const mod = e.metaKey || e.ctrlKey;
		// Enter that ends a word of an input method is no line break.
		if (e.nativeEvent.isComposing || e.keyCode === 229) return;
		if (mod && e.key === "Enter") {
			e.preventDefault();
			exitBelow();
			return;
		}
		if (e.key === "Escape") {
			e.preventDefault();
			el.blur();
			store.select([id]);
			return;
		}
		if (e.key === "Backspace" && value === "") {
			e.preventDefault();
			turnInto(store, id, "paragraph", {}, "start");
			return;
		}
		if (s === end && !e.shiftKey && !mod && !e.altKey) {
			if (e.key === "ArrowUp" && !value.slice(0, s).includes("\n")) {
				if (focusSibling(store, id, -1)) e.preventDefault();
				return;
			}
			if (e.key === "ArrowDown" && !value.slice(s).includes("\n")) {
				e.preventDefault();
				exitBelow();
				return;
			}
		}
		handleIndentKeys(e);
	};

	const copy = async () => {
		if (!(await copyText(code))) return;
		setCopied(true);
		setTimeout(() => setCopied(false), 1200);
	};

	const toggle = (
		key: keyof typeof defaults,
		on: boolean,
		Icon: typeof Icons.Wrap,
		label: string,
	) => (
		<button
			type="button"
			className={`fo-icon-btn sm${on ? " on" : ""}`}
			aria-pressed={on}
			title={label}
			aria-label={label}
			onMouseDown={keepFocus}
			onClick={() => show(key, !on)}
		>
			<Icon size={16} />
		</button>
	);

	return (
		<div
			ref={root}
			className="fo-code-block"
			data-folded={folded || undefined}
			data-wrap={wrap || undefined}
			data-line-numbers={lineNumbers || undefined}
			style={
				{
					"--fo-digits": String(count).length,
				} as React.CSSProperties
			}
		>
			{/* Between the buttons a finger can select the block. */}
			<div
				className="fo-code-head"
				contentEditable={false}
				data-select-on-click=""
			>
				{readOnly ? (
					<span className="fo-code-lang">{languageLabel(language)}</span>
				) : (
					<LanguageMenu
						value={language}
						onPick={(name) => store.updateProps(id, { language: name })}
					/>
				)}
				<div className="fo-code-tools">
					{folded ? null : (
						<>
							{readOnly ? null : (
								<LineColorMenu
									field={ta}
									marks={marks ?? []}
									onPick={(from, to, color) =>
										store.update(id, (b) =>
											withMarks(b, setMark(marks ?? [], from, to, color)),
										)
									}
								/>
							)}
							{toggle("wrap", wrap, Icons.Wrap, t("code.wrap"))}
							{toggle(
								"lineNumbers",
								lineNumbers,
								Icons.LineNumbers,
								t("code.lineNumbers"),
							)}
						</>
					)}
					<button
						type="button"
						className="fo-icon-btn sm"
						onMouseDown={keepFocus}
						onClick={copy}
						title={t("code.copy")}
						aria-label={t("code.copy")}
					>
						{copied ? <Icons.Check size={16} /> : <Icons.Copy size={16} />}
					</button>
					<button
						type="button"
						className="fo-icon-btn sm fo-code-fold"
						title={folded ? undefined : t("code.fold")}
						aria-label={folded ? undefined : t("code.fold")}
						onMouseDown={keepFocus}
						onClick={fold}
					>
						{folded ? <span>{t("code.unfold", { count })}</span> : null}
						{folded ? (
							<Icons.ChevronDown size={16} />
						) : (
							<Icons.ChevronUp size={16} />
						)}
					</button>
				</div>
			</div>
			{folded ? null : (
				<div className="fo-code-scroll">
					<CodeArea
						value={code}
						onChange={onChange}
						highlight={highlight}
						lineColors={colors}
						textareaRef={ta}
						readOnly={readOnly}
						onKeyDown={onKeyDown}
						onFocus={() => {
							store.setActive(id);
							store.clearSelection();
						}}
						onBlur={() => store.state.activeId === id && store.setActive(null)}
						placeholder={t("code.placeholder")}
						ariaLabel={t("blocks.code")}
					/>
				</div>
			)}
		</div>
	);
}

export const CodeBlock = memo(CodeBlockImpl);
