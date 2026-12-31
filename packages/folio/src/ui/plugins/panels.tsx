import {
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useSyncExternalStore,
} from "react";
import type { Block } from "../../model/types";
import type { OpenPanelOptions } from "../../options";
import type { PanelContext, PluginPanel } from "../../plugin";
import { targetBlockIds } from "../../store/commands";
import type { EditorStore } from "../../store/store";
import { useEditor, useRuntime } from "../context";
import { keepCaret } from "../domView";
import {
	type Anchor,
	buttonAnchor,
	floatingPortal,
	setDockTop,
	useDismiss,
	useFloating,
} from "../floating";
import { Following } from "./Following";

/** A panel that was asked for. */
export interface PanelRequest {
	name: string;
	/** Undefined: whatever has the caret or is selected. */
	blockIds?: string[];
	data?: unknown;
	/** Where it floats, and the button that also closes it. */
	anchor?: Anchor;
	trigger?: Element | (() => Element | null | undefined);
	/** Opened with the keyboard: the focus goes with it. */
	focus?: boolean;
}

/** The keyboard toolbar shows panels itself while it is there. */
export interface PanelDock {
	/** False: not now. */
	open(request: PanelRequest): boolean;
	close(): void;
}

/** Which plugin panel is open in one editor, wherever it is shown. */
export class PanelController {
	floating: PanelRequest | null = null;
	dock: PanelDock | null = null;
	private listeners = new Set<() => void>();

	constructor(
		private store: EditorStore,
		private panelOf: (name: string) => PluginPanel | undefined,
	) {}

	subscribe = (listener: () => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};

	private float(request: PanelRequest | null) {
		if (this.floating === request) return;
		this.floating = request;
		for (const listener of this.listeners) listener();
	}

	open(
		name: string,
		{ anchor, blockIds, data, focus }: OpenPanelOptions & { focus?: boolean },
		root?: HTMLElement | null,
	) {
		const request = { name, blockIds, data, focus };
		if (this.panelOf(name)?.follows) {
			this.dock?.close();
			// It has the focus now, not the block that was only just put in.
			this.store.yieldFocus();
			return this.float({ ...request, trigger: anchor });
		}
		if (typeof anchor === "function") anchor = anchor() ?? undefined;
		if (this.panelOf(name)?.floats) {
			if (this.dock) {
				(document.activeElement as HTMLElement | null)?.blur();
				// It is placed at once, while the keyboard is still on its way out.
				setDockTop(null);
			}
		} else if (this.dock?.open(request)) return this.float(null);
		const { floating } = this;
		// Its own button closes it.
		if (floating?.name === name && anchor && floating.trigger === anchor)
			return this.float(null);
		const id = blockIds?.[0] ?? targetBlockIds(this.store)[0];
		const at =
			anchor ??
			(id && root?.querySelector(`.fo-blk[data-block-id="${CSS.escape(id)}"]`));
		if (!at) return;
		this.float({ ...request, trigger: at, anchor: buttonAnchor(at) });
	}

	close = () => {
		this.dock?.close();
		this.float(null);
	};
}

/** What is in a panel, wherever that is. */
export function PanelContent({
	panel,
	request,
	close,
}: {
	panel: PluginPanel;
	request: Pick<PanelRequest, "blockIds" | "data">;
	close(): void;
}) {
	const { store, api } = useRuntime();
	const all = useEditor((s) => s.blocks);
	const selection = useEditor((s) => s.selection);
	const activeId = useEditor((s) => s.activeId);
	const refreshes = useEditor((s) => s.refreshes);
	const { blockIds, data } = request;
	// biome-ignore lint/correctness/useExhaustiveDependencies: the target follows the caret, the selection and the document
	const blocks = useMemo(
		() =>
			(blockIds ?? targetBlockIds(store))
				.map((id) => store.get(id))
				.filter((block): block is Block => block !== undefined),
		[blockIds, all, selection, activeId, store],
	);
	const context: PanelContext = { editor: api, blocks, data, close };
	const latest = useRef(context);
	latest.current = context;

	// Nothing is left that it could be about.
	const gone = Boolean(blockIds?.length) && !blocks.length;
	useEffect(() => {
		if (gone) latest.current.close();
	}, [gone]);

	const el = useRef<HTMLDivElement>(null);
	const instance = useRef<{
		update?(ctx: PanelContext): void;
		destroy?(): void;
	} | null>(null);
	useLayoutEffect(() => {
		const host = el.current;
		if (!host || !panel.render) return;
		instance.current = panel.render(host, latest.current) ?? null;
		return () => {
			instance.current?.destroy?.();
			instance.current = null;
			host.replaceChildren();
		};
	}, [panel]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: the context is read from a ref
	useLayoutEffect(() => {
		instance.current?.update?.(latest.current);
	}, [blocks, data, refreshes]);

	const Component = panel.component;
	return Component ? <Component {...context} /> : <div ref={el} />;
}

/** The panel that floats next to its button. */
export function FloatingPanel() {
	const { panels, extras } = useRuntime();
	const request = useSyncExternalStore(
		panels.subscribe,
		() => panels.floating,
		() => null,
	);
	const panel = request && extras.panels.get(request.name);
	const count = useRef(0);
	const last = useRef(request);
	if (last.current !== request) {
		last.current = request;
		count.current++;
	}
	if (panel?.follows)
		return (
			<Following
				// For something else it is another one, and this one is done.
				key={count.current}
				panel={panel}
				request={request as PanelRequest}
				close={panels.close}
			/>
		);
	return panel ? (
		<Floating
			key={request.name}
			panel={panel}
			request={request}
			close={panels.close}
		/>
	) : null;
}

function Floating({
	panel,
	request,
	close,
}: {
	panel: PluginPanel;
	request: PanelRequest;
	close(): void;
}) {
	const { t, layer } = useRuntime();
	const ref = useRef<HTMLDivElement>(null);
	const trigger = useRef<HTMLElement | null>(null);
	trigger.current = (request.trigger as HTMLElement | undefined) ?? null;
	useDismiss(ref, close, true, trigger);
	const pos = useFloating(ref, request.anchor ?? null);
	// Only what is seen can take the focus: not before it has its place.
	const placed = pos !== null;
	useEffect(() => {
		if (!request.focus || !placed) return;
		ref.current
			?.querySelector<HTMLElement>("input, textarea, [tabindex='0'], button")
			?.focus();
		const from = trigger.current;
		return () => from?.focus();
	}, [request.focus, placed]);
	return floatingPortal(
		ref,
		<div
			ref={ref}
			className="fo-floating fo-plugin-panel"
			data-panel={request.name}
			role="dialog"
			aria-label={t(panel.title)}
			style={pos ? { left: pos.left, top: pos.top } : { visibility: "hidden" }}
			onMouseDown={keepCaret}
		>
			<PanelContent panel={panel} request={request} close={close} />
		</div>,
		layer,
	);
}
