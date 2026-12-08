import {
	type KeyboardEvent,
	type PointerEvent as ReactPointerEvent,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { readClipboard } from "../dom/paste";
import { createBlock, hasContent, listOrdinals, newId } from "../model/schema";
import {
	deleteBlocks,
	duplicateBlocks,
	focusEnd,
	indent,
	moveBy,
	selectedBlocks,
	writeBlocksToClipboard,
} from "../store/commands";
import { BlockMenu } from "./BlockMenu";
import { BlockView } from "./BlockView";
import { startBlockDrag } from "./blockDrag";
import { useEditor, useRuntime } from "./context";

interface Props {
	readOnly?: boolean;
}

export function BlockList(props: Props) {
	const { store, options } = useRuntime();
	const readOnly = props.readOnly ?? options.readOnly;
	const blocks = useEditor((s) => s.blocks);
	const selectedCount = useEditor((s) => s.selected.length);
	const root = useRef<HTMLDivElement>(null);
	const ordinals = useMemo(() => listOrdinals(blocks), [blocks]);
	const [menu, setMenu] = useState<{ id: string; rect: DOMRect } | null>(null);
	const dragSelect = useRef<{
		from: string | null;
		active: boolean;
		x: number;
		y: number;
	} | null>(null);

	// Apply caret requests once the new block DOM exists.
	useLayoutEffect(() => {
		store.flushFocus();
	});

	// Selection mode takes keyboard focus on the list itself.
	useEffect(() => {
		if (!selectedCount || readOnly) return;
		const active = document.activeElement as HTMLElement | null;
		if (
			active &&
			root.current?.contains(active) &&
			active.matches("input, textarea")
		)
			return;
		root.current?.focus({ preventScroll: true });
	}, [selectedCount, readOnly]);

	const blockAt = (x: number, y: number) => {
		const el = document
			.elementFromPoint(x, y)
			?.closest<HTMLElement>("[data-block-id]");
		if (el && root.current?.contains(el)) return el.dataset.blockId ?? null;
		// Outside any block: nearest by vertical position.
		const els = root.current?.querySelectorAll<HTMLElement>(
			":scope > .fo-blocks > [data-block-id]",
		);
		if (!els?.length) return null;
		for (const b of els) {
			const r = b.getBoundingClientRect();
			if (y < r.bottom) return b.dataset.blockId ?? null;
		}
		return els[els.length - 1].dataset.blockId ?? null;
	};

	/* ------------------------- mouse range selection ------------------------- */

	const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
		if (readOnly || e.button !== 0) return;
		const target = e.target as HTMLElement;
		if (
			target.closest(
				".fo-blk-gutter, button, input, textarea, select, video, audio, iframe, [data-interactive], .fo-floating",
			)
		)
			return;
		const blockEl = target.closest<HTMLElement>("[data-block-id]");
		const id = blockEl?.dataset.blockId ?? null;
		if (target.closest("[data-select-on-click]") && id) {
			e.preventDefault();
			if (e.shiftKey && store.state.selected.length)
				store.selectRange(store.state.selected[0], id);
			else store.select([id]);
			return;
		}
		if (
			e.shiftKey &&
			id &&
			store.state.activeId &&
			store.state.activeId !== id
		) {
			e.preventDefault();
			store.selectRange(store.state.activeId, id);
			return;
		}
		if (!blockEl) {
			// Pressed on the page margin: start a block range selection.
			store.clearSelection();
		}
		dragSelect.current = {
			from: id,
			active: false,
			x: e.clientX,
			y: e.clientY,
		};
	};

	useEffect(() => {
		const move = (e: PointerEvent) => {
			const d = dragSelect.current;
			if (!d || !(e.buttons & 1)) return;
			const current = blockAt(e.clientX, e.clientY);
			if (!current) return;
			const from = d.from ?? blockAt(d.x, d.y);
			if (!from) return;
			if (!d.active && current === from && d.from) return;
			if (!d.active && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return;
			d.active = true;
			window.getSelection()?.removeAllRanges();
			(document.activeElement as HTMLElement | null)?.blur?.();
			store.selectRange(from, current);
		};
		const up = () => {
			dragSelect.current = null;
		};
		window.addEventListener("pointermove", move);
		window.addEventListener("pointerup", up);
		return () => {
			window.removeEventListener("pointermove", move);
			window.removeEventListener("pointerup", up);
		};
	});

	/* ----------------------------- drag handle ------------------------------ */

	const onHandleDown = useCallback(
		(e: ReactPointerEvent, id: string) => {
			if (e.button !== 0) return;
			e.preventDefault();
			const container = root.current?.querySelector<HTMLElement>(".fo-blocks");
			if (!container) return;
			const handleRect = (
				e.currentTarget as HTMLElement
			).getBoundingClientRect();
			startBlockDrag({
				store,
				id,
				event: e,
				container,
				scroller: root.current?.closest<HTMLElement>("[data-scroller]") ?? null,
				onClick: () => {
					store.select(
						store.state.selected.includes(id) ? store.state.selected : [id],
					);
					setMenu({ id, rect: handleRect });
				},
			});
		},
		[store],
	);

	/* -------------------------- selection keyboard -------------------------- */

	const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
		const mod = e.metaKey || e.ctrlKey;
		const key = e.key.toLowerCase();
		const inSourceLike = (e.target as HTMLElement).closest(
			".fo-code-lang, .fo-caption, .fo-image-url",
		);
		if (mod && key === "z" && !inSourceLike) {
			e.preventDefault();
			if (e.shiftKey) store.redo();
			else store.undo();
			return;
		}
		if (mod && key === "y" && !inSourceLike) {
			e.preventDefault();
			store.redo();
			return;
		}
		if (e.target !== root.current) return;
		const sel = store.state.selected;
		if (!sel.length) return;
		const blocksNow = store.state.blocks;
		const first = store.indexOf(sel[0]);
		const last = store.indexOf(sel[sel.length - 1]);
		if (e.key === "Escape") {
			e.preventDefault();
			store.clearSelection();
		} else if (e.key === "Backspace" || e.key === "Delete") {
			e.preventDefault();
			deleteBlocks(store, sel);
		} else if (e.key === "Enter") {
			e.preventDefault();
			const target = blocksNow[last];
			store.clearSelection();
			if (target && hasContent(target)) store.focus(target.id, "end");
			else if (target) {
				const fresh = createBlock("paragraph");
				store.insertAfter(target.id, [fresh], {
					focus: { blockId: fresh.id, position: "start" },
				});
			}
		} else if (
			e.altKey &&
			e.shiftKey &&
			(e.key === "ArrowUp" || e.key === "ArrowDown")
		) {
			e.preventDefault();
			moveBy(store, sel, e.key === "ArrowUp" ? -1 : 1);
		} else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
			e.preventDefault();
			const up = e.key === "ArrowUp";
			if (e.shiftKey) {
				const extra = blocksNow[up ? first - 1 : last + 1];
				if (extra) store.select([...sel, extra.id]);
			} else {
				const target = blocksNow[up ? first - 1 : last + 1];
				if (target) store.select([target.id]);
			}
		} else if (mod && key === "a") {
			e.preventDefault();
			store.select(blocksNow.map((b) => b.id));
		} else if (mod && key === "d") {
			e.preventDefault();
			duplicateBlocks(store, sel);
		} else if (e.key === "Tab") {
			e.preventDefault();
			indent(store, sel[0], e.shiftKey ? -1 : 1);
		}
	};

	// Clipboard in block-selection mode. Listen on the document: with no text
	// selection, browsers don't reliably target the focused list element.
	useEffect(() => {
		const owns = () => {
			const active = document.activeElement;
			return (
				store.state.selected.length > 0 &&
				(active === root.current || active === document.body)
			);
		};
		const onCopy = (e: ClipboardEvent) => {
			if (!owns() || !e.clipboardData) return;
			e.preventDefault();
			writeBlocksToClipboard(selectedBlocks(store), e.clipboardData);
		};
		const onCut = (e: ClipboardEvent) => {
			if (!owns() || !e.clipboardData || readOnly) return;
			e.preventDefault();
			writeBlocksToClipboard(selectedBlocks(store), e.clipboardData);
			deleteBlocks(store, store.state.selected);
		};
		const onPaste = (e: ClipboardEvent) => {
			if (!owns() || !e.clipboardData || readOnly) return;
			e.preventDefault();
			const payload = readClipboard(e.clipboardData);
			if (!payload) return;
			const sel = store.state.selected;
			const index = store.indexOf(sel[0]);
			const remaining = store.state.blocks.filter((b) => !sel.includes(b.id));
			const insert =
				payload.kind === "blocks"
					? payload.blocks.map((b) => ({ ...b, id: newId() }))
					: payload.kind === "text"
						? [createBlock("paragraph", {}, [{ text: payload.text }])]
						: [];
			if (!insert.length) return;
			const next = [
				...remaining.slice(0, index),
				...insert,
				...remaining.slice(index),
			];
			store.commit(next, {
				focus: { blockId: insert[insert.length - 1].id, position: "end" },
			});
			store.clearSelection();
		};
		document.addEventListener("copy", onCopy);
		document.addEventListener("cut", onCut);
		document.addEventListener("paste", onPaste);
		return () => {
			document.removeEventListener("copy", onCopy);
			document.removeEventListener("cut", onCut);
			document.removeEventListener("paste", onPaste);
		};
	}, [store, readOnly]);

	const onDrop = async (e: React.DragEvent<HTMLDivElement>) => {
		const files = Array.from(e.dataTransfer.files).filter((f) =>
			f.type.startsWith("image/"),
		);
		if (!files.length || readOnly) return;
		e.preventDefault();
		const after = blockAt(e.clientX, e.clientY);
		const images = await Promise.all(
			files.map(async (f) =>
				createBlock("image", {
					src: await options.uploadImage(f),
					alt: f.name.replace(/\.\w+$/, ""),
				}),
			),
		);
		store.insertAfter(after, images);
	};

	const onClickBelow = (e: React.MouseEvent<HTMLDivElement>) => {
		if (readOnly || e.target !== e.currentTarget) return;
		const blocksEl = root.current?.querySelector(".fo-blocks");
		const bottom = blocksEl?.getBoundingClientRect().bottom ?? 0;
		if (e.clientY > bottom) focusEnd(store);
	};

	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: editor surface
		<div
			ref={root}
			className="fo-block-list"
			tabIndex={-1}
			onKeyDown={onKeyDown}
			onPointerDown={onPointerDown}
			onDragOver={(e) =>
				e.dataTransfer.types.includes("Files") && e.preventDefault()
			}
			onDrop={onDrop}
			onClick={onClickBelow}
		>
			<div
				className="fo-blocks"
				data-single={blocks.length === 1 ? "" : undefined}
			>
				{blocks.map((block, i) => (
					<BlockView
						key={block.id}
						block={block}
						index={i}
						ordinal={ordinals[i]}
						readOnly={readOnly}
						onHandleDown={onHandleDown}
					/>
				))}
			</div>
			{menu ? (
				<BlockMenu
					id={menu.id}
					rect={menu.rect}
					onClose={() => setMenu(null)}
				/>
			) : null}
		</div>
	);
}
