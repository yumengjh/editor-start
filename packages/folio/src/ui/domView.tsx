import {
	type ComponentType,
	type MouseEvent,
	memo,
	useLayoutEffect,
	useRef,
} from "react";
import type { BlockLook, ComparedProps, Slots } from "../blocks/registry";
import type { BlockProps } from "../model/types";
import type {
	DomBlockContext,
	DomBlockInstance,
	DomRender,
	DomSlot,
	BlockLook as GivenLook,
	SlotName,
} from "../plugin";
import { useEditor, useRuntime } from "./context";

/** Something to type in: a press there takes the focus. */
const FIELD =
	"input, textarea, select, [contenteditable]:not([contenteditable=false])";

/** A press on what floats or lies around the text leaves the caret in it. */
export function keepCaret(e: MouseEvent) {
	if (!(e.target instanceof Element) || !e.target.closest(FIELD))
		e.preventDefault();
}

/** Wrap a DOM render function as a block view, or as a slot of one. */
export function domView<P extends BlockProps>(
	slot: DomSlot<P>,
	attributes: Record<string, string>,
): ComponentType<ComparedProps<P>> {
	const { render, watch } =
		typeof slot === "function"
			? { render: slot as DomRender<P>, watch: undefined }
			: slot;
	function DomView({ block, readOnly, was, onUpdate }: ComparedProps<P>) {
		const { store, api } = useRuntime();
		const el = useRef<HTMLDivElement>(null);
		const instance = useRef<DomBlockInstance<P> | null>(null);
		const seen = useEditor((s) => {
			if (!watch) return s.mode;
			void s.blocks;
			void s.hidden;
			void s.refreshes;
			return watch(api, block);
		});
		const ctx = (): DomBlockContext<P> => ({
			block,
			readOnly,
			editor: api,
			...(was && { was }),
			update: (props) =>
				onUpdate
					? onUpdate(props)
					: store.updateProps(block.id, props as Record<string, unknown>),
			select: () => store.select([block.id]),
			openPanel: (name, anchor, data) =>
				api.openPanel(name, { anchor, blockIds: [block.id], data }),
		});
		const latest = useRef(ctx);
		latest.current = ctx;

		useLayoutEffect(() => {
			const host = el.current;
			if (!host) return;
			instance.current = render(host, latest.current()) ?? null;
			return () => {
				instance.current?.destroy?.();
				instance.current = null;
				host.replaceChildren();
			};
		}, []);

		// biome-ignore lint/correctness/useExhaustiveDependencies: re-run on block / readOnly changes and what is watched; the context is read from a ref
		useLayoutEffect(() => {
			instance.current?.update?.(latest.current());
		}, [block, was, readOnly, seen]);

		return <div ref={el} {...attributes} />;
	}
	return memo(DomView) as unknown as ComponentType<ComparedProps<P>>;
}

/** A look as it was given, with its slots as components. */
export function lookOf<P extends BlockProps>(given: GivenLook<P>): BlockLook {
	const slots: Slots = {};
	for (const [name, slot] of Object.entries(given.slots ?? {}))
		slots[name as SlotName] = domView(slot, {
			className: "fo-slot-dom",
		}) as Slots[SlotName];
	Object.assign(slots, given.components);
	return {
		className: given.className as BlockLook["className"],
		placeholder: given.placeholder as BlockLook["placeholder"],
		toolbar: given.toolbar,
		slots,
	};
}

/** What all the looks of a type put into its slots. */
export function useLooks(type: string) {
	const { extras } = useRuntime();
	const looks = extras.looks(type);
	const slot = (name: SlotName, props: ComparedProps) => {
		const all = looks.flatMap((look) => look.slots[name] ?? []);
		// The marker is one thing; the last to draw it wins.
		const drawn = name === "prefix" ? all.slice(-1) : all;
		if (!drawn.length) return null;
		return (
			// biome-ignore lint/a11y/noStaticElementInteractions: only keeps the caret in the text
			<div
				className="fo-slot"
				data-slot={name}
				contentEditable={false}
				onMouseDown={keepCaret}
			>
				{drawn.map((Slot, i) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: the slots of a type keep their order
					<Slot key={i} {...props} />
				))}
			</div>
		);
	};
	return { looks, slot };
}
