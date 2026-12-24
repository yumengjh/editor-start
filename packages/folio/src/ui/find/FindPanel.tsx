import { type RefObject, useLayoutEffect, useMemo, useState } from "react";
import { useEditor, useRuntime } from "../context";
import { Icons } from "../icons";
import { watchMatch } from "./highlights";
import { findMatches } from "./search";

export default function FindPanel({
	close,
	panel,
	input,
	opener,
}: {
	close(): void;
	panel: RefObject<HTMLElement | null>;
	input: RefObject<HTMLInputElement | null>;
	/** What had the focus when the panel was asked for. */
	opener: RefObject<HTMLElement | null>;
}) {
	const { layer, root, store, t } = useRuntime();
	useLayoutEffect(() => {
		const active = layer.ownerDocument.activeElement;
		const owner = active?.closest(".folio, .folio-layer");
		// Loading takes a moment. Whoever went elsewhere meanwhile stays there.
		if (
			active === opener.current ||
			(owner && (owner === root.current || owner === layer))
		) {
			input.current?.focus({ preventScroll: true });
		}
	}, [input, layer, opener, root]);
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
	const hidden = useEditor((s) =>
		Boolean(active && s.hidden.has(active.block.id)),
	);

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
		const workspace = root.current?.querySelector(":scope > .fo-workspace");
		if (!workspace || !active) return;
		// Shown first, and looked for once it is there.
		if (hidden) return store.reveal(active.block.id);
		const getScroller = () =>
			workspace.querySelector<HTMLElement>(".fo-editor-scroller");
		const watch = (scroller: HTMLElement) => {
			const match = watchMatch(scroller, active);
			if (!match) return;
			const reveal = panel.current?.contains(
				scroller.ownerDocument.activeElement,
			);
			// The row can mount before its neighbors have been measured and aligned.
			if (
				reveal &&
				!store.scrollToBlock(active.block.id, "center", match.reveal)
			) {
				match.reveal();
			}
			return match.dispose;
		};
		const scroller = getScroller();
		if (scroller) return watch(scroller);

		// Find can open from the mode switch while the split view is still loading.
		let dispose: (() => void) | undefined;
		const observer = new MutationObserver(() => {
			const scroller = getScroller();
			if (!scroller) return;
			observer.disconnect();
			dispose = watch(scroller);
		});
		observer.observe(workspace, { childList: true, subtree: true });
		return () => {
			observer.disconnect();
			dispose?.();
		};
	}, [active, hidden, panel, root, store]);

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
				autoCapitalize="none"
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
