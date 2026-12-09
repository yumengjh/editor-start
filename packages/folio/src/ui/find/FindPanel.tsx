import {
	type RefObject,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { useEditor, useRuntime } from "../context";
import { Icons } from "../icons";
import { watchMatch } from "./highlights";
import { findMatches } from "./search";

export function FindPanel({ enabled = true }: { enabled?: boolean }) {
	const mode = useEditor((state) => state.mode);
	return enabled && (mode === "wysiwyg" || mode === "split") ? (
		<BlockFind key={mode} />
	) : null;
}

function BlockFind() {
	const { layer, root } = useRuntime();
	const [open, setOpen] = useState(false);
	const panel = useRef<HTMLElement>(null);
	const input = useRef<HTMLInputElement>(null);
	const opener = useRef<HTMLElement | null>(null);

	const close = useCallback(() => {
		const active = layer.ownerDocument.activeElement;
		if (panel.current?.contains(active)) {
			const target = opener.current?.isConnected
				? opener.current
				: root.current?.querySelector<HTMLElement>(
						":scope > .fo-workspace .fo-block-list",
					);
			target?.focus({ preventScroll: true });
		}
		opener.current = null;
		setOpen(false);
	}, [layer, root]);

	useLayoutEffect(() => {
		if (open) input.current?.focus({ preventScroll: true });
	}, [open]);

	useEffect(() => {
		const doc = layer.ownerDocument;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.defaultPrevented || event.isComposing) return;
			const active = doc.activeElement as HTMLElement | null;
			const owner = active?.closest(".folio, .folio-layer");
			if (!owner || (owner !== root.current && owner !== layer)) return;

			if (event.key === "Escape" && panel.current) {
				event.preventDefault();
				event.stopPropagation();
				close();
			} else if (
				(event.metaKey || event.ctrlKey) &&
				!event.altKey &&
				!event.shiftKey &&
				event.key.toLowerCase() === "f"
			) {
				event.preventDefault();
				if (input.current) {
					input.current.focus({ preventScroll: true });
					input.current.select();
				} else {
					opener.current = active;
					setOpen(true);
				}
			}
		};
		doc.addEventListener("keydown", onKeyDown, true);
		return () => doc.removeEventListener("keydown", onKeyDown, true);
	}, [close, layer, root]);

	return open ? (
		<FindControls close={close} panel={panel} input={input} />
	) : null;
}

function FindControls({
	close,
	panel,
	input,
}: {
	close(): void;
	panel: RefObject<HTMLElement | null>;
	input: RefObject<HTMLInputElement | null>;
}) {
	const { root, store, t } = useRuntime();
	const blocks = useEditor((state) => state.blocks);
	const [query, setQuery] = useState("");
	const [selected, setSelected] = useState<{
		id: string;
		start: number;
		index: number;
	} | null>(null);
	const matches = useMemo(() => findMatches(blocks, query), [blocks, query]);
	let current = Math.min(selected?.index ?? 0, matches.length - 1);
	const atIndex = matches[current];
	if (
		selected &&
		(atIndex?.block.id !== selected.id || atIndex?.start !== selected.start)
	) {
		const nextIndex = matches.findIndex(
			(match) =>
				match.block.id === selected.id && match.start === selected.start,
		);
		if (nextIndex >= 0) current = nextIndex;
	}
	const active = matches[current];

	const move = (direction: number) => {
		if (!matches.length) return;
		const host = panel.current;
		if (host && !host.contains(host.ownerDocument.activeElement)) {
			input.current?.focus({ preventScroll: true });
		}
		const index = (current + direction + matches.length) % matches.length;
		const match = matches[index];
		setSelected({ id: match.block.id, start: match.start, index });
	};

	useLayoutEffect(() => {
		const scroller = root.current?.querySelector<HTMLElement>(
			":scope > .fo-workspace .fo-editor-scroller",
		);
		if (!scroller || !active) return;
		const match = watchMatch(scroller, active);
		if (!match) return;
		const reveal =
			panel.current?.contains(scroller.ownerDocument.activeElement) ?? false;
		// The row can mount before its neighbors have been measured and aligned.
		if (
			reveal &&
			!store.scrollToBlock(active.block.id, "center", match.reveal)
		) {
			match.reveal();
		}
		return match.dispose;
	}, [active, panel, root, store]);

	return (
		<search ref={panel} className="fo-find" aria-label={t("find.title")}>
			<input
				ref={input}
				className="fo-find-input"
				type="search"
				aria-label={t("find.query")}
				placeholder={t("find.query")}
				value={query}
				autoComplete="off"
				spellCheck={false}
				onChange={(event) => {
					setQuery(event.target.value);
					setSelected(null);
				}}
				onKeyDown={(event) => {
					if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
					event.preventDefault();
					move(event.shiftKey ? -1 : 1);
				}}
			/>
			<output className="fo-find-count">
				{query &&
					(active
						? t("find.count", {
								current: current + 1,
								total: matches.length,
							})
						: t("find.empty"))}
			</output>
			<button
				type="button"
				className="fo-icon-btn sm"
				aria-label={t("find.previous")}
				title={t("find.previous")}
				disabled={matches.length < 2}
				onClick={() => move(-1)}
			>
				<Icons.ArrowUp size={14} />
			</button>
			<button
				type="button"
				className="fo-icon-btn sm"
				aria-label={t("find.next")}
				title={t("find.next")}
				disabled={matches.length < 2}
				onClick={() => move(1)}
			>
				<Icons.ArrowDown size={14} />
			</button>
			<button
				type="button"
				className="fo-icon-btn sm"
				aria-label={t("find.close")}
				title={t("find.close")}
				onClick={close}
			>
				<Icons.Close size={14} />
			</button>
		</search>
	);
}
