import {
	type KeyboardEvent,
	memo,
	useCallback,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { createBlock } from "../model/schema";
import { focusSibling, turnInto } from "../store/commands";
import { CodeArea, handleIndentKeys } from "../ui/CodeArea";
import { useRuntime } from "../ui/context";
import { highlightCode, LANGUAGES } from "../ui/highlight";
import { Icons } from "../ui/icons";
import type { BlockViewProps } from "./registry";

type CodeProps = { language: string; code: string };

function CodeBlockImpl({ block, readOnly }: BlockViewProps<CodeProps>) {
	const runtime = useRuntime();
	const { store, t } = runtime;
	const ta = useRef<HTMLTextAreaElement>(null);
	const [copied, setCopied] = useState(false);
	const id = block.id;
	const { language, code } = block.props;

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

	const onChange = (value: string) => {
		store.updateProps(id, { code: value }, { coalesce: `code:${id}` });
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
		try {
			await navigator.clipboard.writeText(code);
			setCopied(true);
			setTimeout(() => setCopied(false), 1200);
		} catch {
			/* clipboard unavailable */
		}
	};

	return (
		<div className="fo-code-block">
			<div className="fo-code-block-bar" contentEditable={false}>
				<input
					className="fo-code-lang"
					list={`${runtime.id}-languages`}
					value={language}
					placeholder={t("code.language")}
					aria-label={t("code.language")}
					readOnly={readOnly}
					onChange={(e) =>
						store.updateProps(
							id,
							{ language: e.target.value.trim() },
							{ coalesce: `lang:${id}` },
						)
					}
					onKeyDown={(e) => {
						if (e.key === "Enter" || e.key === "ArrowDown") {
							e.preventDefault();
							ta.current?.focus();
						}
					}}
				/>
				<button
					type="button"
					className="fo-icon-btn sm"
					onClick={copy}
					title={t("code.copy")}
				>
					{copied ? <Icons.Check size={14} /> : <Icons.Copy size={14} />}
				</button>
			</div>
			<CodeArea
				value={code}
				onChange={onChange}
				highlight={highlight}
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
	);
}

export const CodeBlock = memo(CodeBlockImpl);

export function LanguageList() {
	const { id } = useRuntime();
	return (
		<datalist id={`${id}-languages`}>
			{LANGUAGES.map((l) => (
				<option key={l} value={l} />
			))}
		</datalist>
	);
}
