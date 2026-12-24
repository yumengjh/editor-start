import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { offeredSlashItems, type SlashItem } from "../blocks/registry";
import { clone } from "../model/clone";
import { deleteRange, lengthOf } from "../model/inline";
import { createBlock, getSchema } from "../model/schema";
import type { Block } from "../model/types";
import type { EditorStore, SlashState } from "../store/store";
import { useEditor, useRuntime } from "./context";
import { floatingPortal, useDismiss, useFloating } from "./floating";

export function applySlashItem(
	store: EditorStore,
	slash: SlashState,
	item: SlashItem,
) {
	const block = store.get(slash.blockId);
	store.setSlash(null);
	if (!block?.content) return;
	const runs = deleteRange(
		block.content,
		slash.from,
		slash.from + 1 + slash.query.length,
	);
	const empty = lengthOf(runs) === 0;
	const schema = getSchema(item.type);
	if (!schema) return;
	const props = clone(item.props ?? {});

	if (schema.content) {
		store.update(
			block.id,
			(b) => ({
				id: b.id,
				type: item.type,
				content: runs,
				props: {
					...schema.defaults(),
					...(schema.indentable && getSchema(b.type)?.indentable
						? { indent: b.props.indent }
						: {}),
					...props,
				},
			}),
			{ focus: { blockId: block.id, position: slash.from } },
		);
		return;
	}

	const created = createBlock(item.type, props);
	const index = store.indexOf(block.id);
	const replacement: Block[] = empty
		? [created]
		: [{ ...block, content: runs }, created];
	let focusId = created.id;
	if (item.type === "divider") {
		const next = store.state.blocks[index + 1];
		if (!next || !(next.type === "paragraph" && lengthOf(next.content) === 0)) {
			const para = createBlock("paragraph");
			replacement.push(para);
			focusId = para.id;
		} else focusId = next.id;
	}
	store.splice(index, 1, replacement, {
		focus: { blockId: focusId, position: "start" },
	});
}

const GROUPS: SlashItem["group"][] = ["basic", "list", "advanced", "media"];

export function SlashMenu() {
	const runtime = useRuntime();
	const { store, t, layer, emoji, api } = runtime;
	const { options } = runtime;
	const slashController = runtime.slash;
	const slash = useEditor((s) => s.slash);
	const [index, setIndex] = useState(0);
	const ref = useRef<HTMLDivElement>(null);
	const close = useCallback(() => store.setSlash(null), [store]);
	useDismiss(ref, close, Boolean(slash));

	const items = useMemo(() => {
		const all = offeredSlashItems(options);
		const q = (slash?.query ?? "").trim().toLowerCase();
		const ordered = [...all].sort(
			(a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group),
		);
		if (!q) return ordered;
		return ordered.filter(
			(item) =>
				t(item.label).toLowerCase().includes(q) ||
				item.id.includes(q) ||
				item.keywords.some((k) => k.toLowerCase().includes(q)),
		);
	}, [slash?.query, t, options]);

	// biome-ignore lint/correctness/useExhaustiveDependencies: reset the highlight when the query or block changes
	useEffect(() => setIndex(0), [slash?.query, slash?.blockId]);

	const choose = useCallback(
		(i: number) => {
			const item = items[i];
			const current = store.state.slash;
			if ((item?.action || item?.run) && current) {
				const runs = store.get(current.blockId)?.content;
				store.setSlash(null);
				if (!runs) return;
				const { blockId, from } = current;
				store.update(
					blockId,
					(b) => ({
						...b,
						content: deleteRange(runs, from, from + 1 + current.query.length),
					}),
					{ focus: { blockId, position: from } },
				);
				if (item.run) item.run(api);
				else emoji.current?.(current.rect, { blockId, offset: from });
			} else if (item && current) applySlashItem(store, current, item);
			else store.setSlash(null);
		},
		[items, store, emoji, api],
	);

	useEffect(() => {
		if (!slash) {
			slashController.current = null;
			return;
		}
		slashController.current = {
			move: (d) =>
				setIndex((i) =>
					items.length ? (i + d + items.length) % items.length : 0,
				),
			choose: () => choose(index),
		};
	}, [slash, items, index, choose, slashController]);

	// Close when the query matches nothing for a while.
	useEffect(() => {
		if (slash && items.length === 0 && slash.query.length > 3)
			store.setSlash(null);
	}, [slash, items.length, store]);

	// biome-ignore lint/correctness/useExhaustiveDependencies: scroll the highlighted item into view when it changes
	useEffect(() => {
		ref.current
			?.querySelector(".fo-menu-item.on")
			?.scrollIntoView({ block: "nearest" });
	}, [index]);

	const anchor = useMemo(
		() =>
			slash
				? {
						left: slash.rect.left,
						top: slash.rect.top,
						bottom: slash.rect.bottom,
					}
				: null,
		[slash],
	);
	const pos = useFloating(ref, anchor);

	if (!slash || typeof document === "undefined") return null;

	let lastGroup = "";
	return floatingPortal(
		ref,
		<div
			ref={ref}
			className="fo-floating fo-menu fo-slash-menu"
			style={pos ? { left: pos.left, top: pos.top } : { visibility: "hidden" }}
			onMouseDown={(e) => e.preventDefault()}
			role="listbox"
		>
			{items.length === 0 ? (
				<div className="fo-menu-empty">{t("slash.empty")}</div>
			) : null}
			{items.map((item, i) => {
				const header = !slash.query && item.group !== lastGroup;
				lastGroup = item.group;
				const Icon = item.icon;
				return (
					<div key={item.id}>
						{header ? (
							<div className="fo-menu-group">
								{t(`slash.groups.${item.group}`)}
							</div>
						) : null}
						<div
							role="option"
							aria-selected={i === index}
							tabIndex={-1}
							className={`fo-menu-item${i === index ? " on" : ""}`}
							onMouseEnter={() => setIndex(i)}
							onClick={() => choose(i)}
							onKeyDown={() => {}}
						>
							<span className="fo-menu-icon">
								<Icon size={17} />
							</span>
							<span className="fo-menu-label">{t(item.label)}</span>
							{item.hint ? (
								<kbd className="fo-menu-hint">{item.hint}</kbd>
							) : null}
						</div>
					</div>
				);
			})}
		</div>,
		layer,
	);
}
