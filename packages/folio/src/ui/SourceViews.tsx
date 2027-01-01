import {
	type RefObject,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import {
	blockHeight,
	blockIndexAtOffset,
	blockOffset,
	relativeTop,
} from "../dom/blockGeometry";
import { isVirtual } from "../virtualConfig";
import { BlockList } from "./BlockList";
import { useEditor, useRuntime, useScrollerClass } from "./context";
import { LazyBoundary, lazyPart } from "./LazyPart";
import { retryableImport } from "./lazyImport";
import {
	type Place,
	placeOf,
	readBlocks,
	readSource,
	showBlocks,
	showSource,
	useKeptPlace,
} from "./place";
import { hasEmbedded } from "./source/embedded";
import { TextareaSource } from "./source/TextareaSource";
import type { SourceEditorProps, SourceGeometry } from "./source/types";
import * as sourceCommands from "./sourceCommands";

export { sourceCommands };

/* ------------------------------------------------------------------ */
/* Markdown source                                                     */
/* ------------------------------------------------------------------ */

/** CodeMirror is its own chunk: the textarea never downloads it. */
const importCmSource = retryableImport(() => import("./source/CmSource"));
const CmSource = lazyPart<SourceEditorProps>(() =>
	importCmSource().then((module) => module.default),
);

/** Start downloading CodeMirror before a long document enters source mode. */
export function preloadCmSource() {
	CmSource.preload();
}

interface SourceProps {
	scrollerRef?: RefObject<HTMLDivElement | null>;
	geometry?: { current: SourceGeometry | null };
	activeLines?: [number, number] | null;
	onCaretLine?(line: number): void;
	onScroll?(): void;
	onReady?(): void;
	lineNumbers?: boolean;
}

function SourcePane({
	scrollerRef,
	geometry,
	activeLines,
	onCaretLine,
	onScroll,
	onReady,
	lineNumbers,
}: SourceProps) {
	const { store, options } = useRuntime();
	const ownScroller = useRef<HTMLDivElement>(null);
	const scroller = scrollerRef ?? ownScroller;
	// Decided once per mount: the editor does not change while it is open.
	const [virtual] = useState(() => {
		const { blocks } = store.state;
		return (
			isVirtual(options.virtualSource, blocks.length) ||
			(options.virtualSource.mode === "auto" && hasEmbedded(blocks))
		);
	});
	const props: SourceEditorProps = {
		scroller,
		geometry,
		lineNumbers,
		activeLines,
		onCaretLine,
		onReady,
	};
	return (
		<div
			className="fo-scroller fo-source-scroller"
			data-scroller=""
			data-source-editor={virtual ? "codemirror" : "textarea"}
			ref={scroller}
			onScroll={onScroll}
		>
			<div className="fo-page fo-source-page">
				{virtual ? (
					<LazyBoundary
						part="source"
						kind="fill"
						onClose={() => store.setMode("wysiwyg")}
					>
						<CmSource {...props} />
					</LazyBoundary>
				) : (
					<TextareaSource {...props} />
				)}
			</div>
		</div>
	);
}

function SourceView() {
	const { store } = useRuntime();
	const scroller = useRef<HTMLDivElement>(null);
	const geometry = useRef<SourceGeometry | null>(null);
	const last = useRef<Place>(null);
	const show = (place: Place) => {
		last.current = place;
		showSource(store, scroller.current, geometry.current, place);
	};
	useKeptPlace(
		(below) =>
			below
				? readSource(store, scroller.current, geometry.current, below)
				: last.current,
		show,
	);
	return (
		<SourcePane
			lineNumbers
			scrollerRef={scroller}
			geometry={geometry}
			onReady={() => show(placeOf(store))}
			// The editor in it is gone before this view is asked for its place.
			onScroll={() => {
				last.current = readSource(store, scroller.current, geometry.current);
			}}
		/>
	);
}

/* ------------------------------------------------------------------ */
/* Split view (source ⇄ WYSIWYG, synchronized)                         */
/* ------------------------------------------------------------------ */

function SplitView() {
	const { store } = useRuntime();
	const className = useScrollerClass();
	const ranges = useEditor((state) => {
		void state.blocks;
		void state.revision;
		return store.getRanges();
	});
	const activeId = useEditor((s) => s.activeId);
	const sync = useEditor((s) => s.settings.syncScroll);
	const left = useRef<HTMLDivElement>(null);
	const right = useRef<HTMLDivElement>(null);
	const geometry = useRef<SourceGeometry | null>(null);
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
		const g = geometry.current;
		const list = R.querySelector<HTMLElement>(".fo-blocks");
		if (!g?.lineCount() || !list) return;
		const st = L.scrollTop;
		const index = store.indexAtSourceLine(g.lineAt(st));
		const range = store.getRanges()[index];
		if (!range) return;
		const top = g.lineTop(range.from);
		const bottom = g.lineBottom(Math.min(range.to, g.lineCount() - 1));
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
		const g = geometry.current;
		if (!list || !g?.lineCount()) return;
		const tree = store.blockTree;
		const st = R.scrollTop - relativeTop(list, R);
		const index = blockIndexAtOffset(list, tree, st);
		const range = store.getRanges()[index];
		if (!range) return;
		const elTop = blockOffset(list, tree, index);
		const frac = Math.max(
			0,
			Math.min(1, (st - elTop) / Math.max(1, blockHeight(list, tree, index))),
		);
		const top = g.lineTop(range.from);
		const bottom = g.lineBottom(Math.min(range.to, g.lineCount() - 1));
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

	// Editor caret → reveal the matching source lines. Not as it opens: both
	// sides are where one was.
	useLayoutEffect(() => {
		if (!activeLines || driver.current !== "right") return;
		const L = left.current;
		const g = geometry.current;
		if (!L || !g || activeLines[0] >= g.lineCount()) return;
		const top = g.lineTop(activeLines[0]);
		if (top < L.scrollTop || top > L.scrollTop + L.clientHeight - 40) {
			L.scrollTop = top - L.clientHeight / 3;
		}
	}, [activeLines]);

	const place = () => {
		if (driver.current) return;
		showBlocks(store, right.current, placeOf(store));
		if (sync) syncFromRight();
		else showSource(store, left.current, geometry.current, placeOf(store));
		geometry.current?.measure?.();
	};
	useKeptPlace(() => readBlocks(store, right.current), place, {
		go() {
			driver.current = null;
			place();
		},
	});

	// It opens with heights that are partly estimated. Each side becomes higher
	// or lower as it is measured: line them up again, until one does something.
	const align = useRef(place);
	align.current = place;
	useEffect(() => {
		const measured = new ResizeObserver(() => {
			if (driver.current) measured.disconnect();
			else align.current();
		});
		for (const side of [left.current, right.current]) {
			const page = side?.querySelector(".fo-page");
			if (page) measured.observe(page);
		}
		return () => measured.disconnect();
	}, []);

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
					geometry={geometry}
					activeLines={activeLines}
					onCaretLine={onCaretLine}
					onScroll={onLeftScroll}
					onReady={place}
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
				<div className={className} data-scroller="" ref={right}>
					<div className="fo-page">
						<BlockList sourceCursor={sourceCursor} />
					</div>
				</div>
			</section>
		</div>
	);
}

export default function SourceViews({ split }: { split: boolean }) {
	return split ? <SplitView /> : <SourceView />;
}
