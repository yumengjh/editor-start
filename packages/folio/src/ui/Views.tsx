import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import {
	blockHeight,
	blockIndexAtOffset,
	blockOffset,
	relativeTop,
} from "../dom/blockGeometry";
import { serializeHtml } from "../markdown";
import type { SourceEdit } from "../source";
import { BlockList } from "./BlockList";
import { CodeArea, handleIndentKeys } from "./CodeArea";
import { useEditor, useLineRanges, useRuntime } from "./context";
import { highlightCode, highlightMarkdown } from "./highlight";

/* ------------------------------------------------------------------ */
/* WYSIWYG                                                             */
/* ------------------------------------------------------------------ */

export function WysiwygView() {
	return (
		<div className="fo-scroller fo-editor-scroller" data-scroller="">
			<div className="fo-page">
				<BlockList />
			</div>
		</div>
	);
}

/* ------------------------------------------------------------------ */
/* Markdown source                                                     */
/* ------------------------------------------------------------------ */

interface SourceProps {
	scrollerRef?: React.Ref<HTMLDivElement>;
	layerRef?: React.Ref<HTMLDivElement>;
	activeLines?: [number, number] | null;
	onCaretLine?(line: number): void;
	onScroll?(): void;
	lineNumbers?: boolean;
}

export function SourcePane({
	scrollerRef,
	layerRef,
	activeLines,
	onCaretLine,
	onScroll,
	lineNumbers,
}: SourceProps) {
	const { store, t, options } = useRuntime();
	const markdown = useSyncExternalStore(
		store.subscribeSource,
		store.getSourceMarkdown,
		store.getSourceMarkdown,
	);
	const highlight = useCallback((v: string) => highlightMarkdown(v), []);

	const onChange = useCallback(
		(value: string, edit?: SourceEdit) =>
			store.setFromSource(value, "source", edit),
		[store],
	);

	return (
		<div
			className="fo-scroller fo-source-scroller"
			data-scroller=""
			ref={scrollerRef}
			onScroll={onScroll}
		>
			<div className="fo-page fo-source-page">
				<CodeArea
					className="fo-md-source"
					value={markdown}
					onChange={onChange}
					trackEdits
					highlight={highlight}
					layerRef={layerRef}
					lineNumbers={lineNumbers}
					activeLines={activeLines}
					readOnly={options.readOnly}
					placeholder={t("source.placeholder")}
					ariaLabel={t("modes.source")}
					onKeyDown={(e) => {
						if (!handleIndentKeys(e) && e.key === "Enter") continueList(e);
					}}
					onSelect={(e) => {
						const ta = e.currentTarget;
						onCaretLine?.(
							ta.value.slice(0, ta.selectionStart).split("\n").length - 1,
						);
					}}
				/>
			</div>
		</div>
	);
}

/** Enter inside a Markdown list item continues the list (empty item ends it). */
function continueList(e: React.KeyboardEvent<HTMLTextAreaElement>) {
	if (
		e.shiftKey ||
		e.metaKey ||
		e.ctrlKey ||
		e.altKey ||
		e.nativeEvent.isComposing
	)
		return;
	const ta = e.currentTarget;
	const { selectionStart: s, value } = ta;
	if (s !== ta.selectionEnd) return;
	const lineStart = value.lastIndexOf("\n", s - 1) + 1;
	const line = value.slice(lineStart, s);
	const m = line.match(/^(\s*)([-*+]|(\d+)([.)]))(\s+)(\[[ xX]\]\s+)?(.*)$/);
	const q = !m && line.match(/^(\s*(?:>\s?)+)(.*)$/);
	if (!m && !q) return;
	e.preventDefault();
	if (m) {
		if (!m[7].trim() && !m[6]?.trim()) {
			ta.setSelectionRange(lineStart, s);
			document.execCommand("insertText", false, "");
			return;
		}
		const marker = m[3] ? `${Number(m[3]) + 1}${m[4]}` : m[2];
		const task = m[6] ? "[ ] " : "";
		document.execCommand(
			"insertText",
			false,
			`\n${m[1]}${marker}${m[5]}${task}`,
		);
	} else if (q) {
		if (!q[2].trim()) {
			ta.setSelectionRange(lineStart, s);
			document.execCommand("insertText", false, "");
			return;
		}
		document.execCommand("insertText", false, `\n${q[1].trimEnd()} `);
	}
}

export function SourceView() {
	return <SourcePane lineNumbers />;
}

/* ------------------------------------------------------------------ */
/* Split view (source ⇄ WYSIWYG, synchronized)                         */
/* ------------------------------------------------------------------ */

export function SplitView() {
	const { store } = useRuntime();
	const ranges = useLineRanges();
	const activeId = useEditor((s) => s.activeId);
	const sync = useEditor((s) => s.settings.syncScroll);
	const left = useRef<HTMLDivElement>(null);
	const right = useRef<HTMLDivElement>(null);
	const layer = useRef<HTMLDivElement>(null);
	const driver = useRef<"left" | "right" | null>(null);
	const lock = useRef(0);
	const [sourceCursor, setSourceCursor] = useState<string | null>(null);

	const activeLines = useMemo<[number, number] | null>(() => {
		const range = activeId ? ranges[store.indexOf(activeId)] : undefined;
		return range ? [range.from, range.to] : null;
	}, [activeId, ranges, store]);

	const syncFromLeft = useCallback(() => {
		const L = left.current;
		const R = right.current;
		if (!L || !R || !sync) return;
		if (L.scrollTop <= 0) {
			R.scrollTop = 0;
			return;
		}
		if (L.scrollTop + L.clientHeight >= L.scrollHeight - 2) {
			R.scrollTop = R.scrollHeight;
			return;
		}
		const lines = layer.current?.children;
		const list = R.querySelector<HTMLElement>(".fo-blocks");
		if (!lines?.length || !list) return;
		const st = L.scrollTop;
		let lo = 0;
		let hi = lines.length;
		while (lo < hi) {
			const mid = (lo + hi) >>> 1;
			if (relativeTop(lines[mid], L) <= st) lo = mid + 1;
			else hi = mid;
		}
		const index = store.indexAtSourceLine(Math.max(0, lo - 1));
		const range = store.getRanges()[index];
		if (!range) return;
		const a = lines[range.from];
		const b = lines[range.to] ?? a;
		if (!a || !b) return;
		const top = relativeTop(a, L);
		const bottom = relativeTop(b, L) + b.getBoundingClientRect().height;
		const frac = Math.max(
			0,
			Math.min(1, (st - top) / Math.max(1, bottom - top)),
		);
		const tree = store.blockTree;
		R.scrollTop =
			relativeTop(list, R) +
			blockOffset(list, tree, index) +
			frac * blockHeight(list, tree, index) -
			Math.max(0, top - st);
	}, [store, sync]);

	const syncFromRight = useCallback(() => {
		const L = left.current;
		const R = right.current;
		if (!L || !R || !sync) return;
		if (R.scrollTop <= 0) {
			L.scrollTop = 0;
			return;
		}
		if (R.scrollTop + R.clientHeight >= R.scrollHeight - 2) {
			L.scrollTop = L.scrollHeight;
			return;
		}
		const list = R.querySelector<HTMLElement>(".fo-blocks");
		const lines = layer.current?.children;
		if (!list || !lines?.length) return;
		const tree = store.blockTree;
		const st = R.scrollTop - relativeTop(list, R);
		const index = blockIndexAtOffset(list, tree, st);
		const range = store.getRanges()[index];
		if (!range) return;
		const a = lines[range.from];
		const b = lines[range.to] ?? a;
		if (!a || !b) return;
		const elTop = blockOffset(list, tree, index);
		const frac = Math.max(
			0,
			Math.min(1, (st - elTop) / Math.max(1, blockHeight(list, tree, index))),
		);
		const top = relativeTop(a, L);
		const bottom = relativeTop(b, L) + b.getBoundingClientRect().height;
		L.scrollTop = top + frac * (bottom - top) - Math.max(0, elTop - st);
	}, [store, sync]);

	const onLeftScroll = () => {
		if (driver.current !== "left" || lock.current) return;
		lock.current = requestAnimationFrame(() => {
			lock.current = 0;
			syncFromLeft();
		});
	};

	useEffect(() => {
		const R = right.current;
		if (!R) return;
		const onScroll = () => {
			if (driver.current !== "right" || lock.current) return;
			lock.current = requestAnimationFrame(() => {
				lock.current = 0;
				syncFromRight();
			});
		};
		R.addEventListener("scroll", onScroll);
		return () => {
			R.removeEventListener("scroll", onScroll);
			cancelAnimationFrame(lock.current);
			lock.current = 0;
		};
	}, [syncFromRight]);

	// Source caret → highlight and reveal the matching block.
	const onCaretLine = useCallback(
		(line: number) => {
			const ranges = store.getRanges();
			const index = store.indexAtSourceLine(line);
			const range = ranges[index];
			const id = range && line <= range.to ? range.id : null;
			setSourceCursor(id);
			if (id) store.scrollToBlock(id);
		},
		[store],
	);

	// Editor caret → reveal the matching source lines.
	useLayoutEffect(() => {
		if (!activeLines || driver.current === "left") return;
		const L = left.current;
		const line = layer.current?.children[activeLines[0]];
		if (!L || !line) return;
		const top = relativeTop(line, L);
		if (top < L.scrollTop || top > L.scrollTop + L.clientHeight - 40) {
			L.scrollTop = top - L.clientHeight / 3;
		}
	}, [activeLines]);

	const claim = (side: "left" | "right") => () => {
		driver.current = side;
	};

	return (
		<div className="fo-split">
			{/* biome-ignore lint/a11y/noStaticElementInteractions: tracks which pane drives scroll sync */}
			<section
				className="fo-split-pane"
				onPointerEnter={claim("left")}
				onWheel={claim("left")}
				onFocus={claim("left")}
			>
				<SourcePane
					scrollerRef={left}
					layerRef={layer}
					activeLines={activeLines}
					onCaretLine={onCaretLine}
					onScroll={onLeftScroll}
				/>
			</section>
			<div className="fo-split-divider" />
			{/* biome-ignore lint/a11y/noStaticElementInteractions: tracks which pane drives scroll sync */}
			<section
				className="fo-split-pane"
				onPointerEnter={claim("right")}
				onWheel={claim("right")}
				onFocus={claim("right")}
			>
				<div
					className="fo-scroller fo-editor-scroller"
					data-scroller=""
					ref={right}
				>
					<div className="fo-page">
						<BlockList sourceCursor={sourceCursor} />
					</div>
				</div>
			</section>
		</div>
	);
}

/* ------------------------------------------------------------------ */
/* Preview (read-only rendering of the exported HTML)                  */
/* ------------------------------------------------------------------ */

export function PreviewView() {
	const blocks = useEditor((s) => s.blocks);
	const html = useMemo(() => serializeHtml(blocks), [blocks]);
	const ref = useRef<HTMLElement>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: re-highlight after the HTML is replaced
	useLayoutEffect(() => {
		for (const code of ref.current?.querySelectorAll<HTMLElement>(
			"pre > code",
		) ?? []) {
			const lang = code.className.match(/language-([\w+#-]+)/)?.[1] ?? "";
			code.innerHTML = highlightCode(code.textContent ?? "", lang);
		}
		for (const a of ref.current?.querySelectorAll<HTMLAnchorElement>(
			"a[href]",
		) ?? []) {
			a.target = "_blank";
			a.rel = "noreferrer noopener";
		}
	}, [html]);
	return (
		<div className="fo-scroller fo-editor-scroller" data-scroller="">
			<div className="fo-page">
				<article
					ref={ref}
					className="fo-preview"
					// biome-ignore lint/security/noDangerouslySetInnerHtml: produced by our escaping serializer
					dangerouslySetInnerHTML={{ __html: html }}
				/>
			</div>
		</div>
	);
}
