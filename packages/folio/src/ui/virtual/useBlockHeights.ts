import {
	type RefObject,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { floats } from "../../model/schema";
import type { Block } from "../../model/types";
import { whenIdle } from "../../store/schedule";
import type { EditorStore } from "../../store/store";
import { retryableImport } from "../lazyImport";
import type { HeightEstimator } from "./estimator";
import type { Measurement } from "./types";
import type { VirtualListHandle } from "./VirtualList";

/**
 * Load the windowing code (list, height estimator) in a separate chunk
 * when a document needs it or is eligible for idle preloading.
 */
export type VirtualRuntime = typeof import("./virtualRuntime");
const importRuntime = retryableImport(() => import("./virtualRuntime"));
let loaded: VirtualRuntime | null = null;
let pending: Promise<VirtualRuntime> | null = null;
function loadRuntime(): Promise<VirtualRuntime> {
	pending ??= importRuntime().then(
		(runtime) => {
			loaded = runtime;
			return runtime;
		},
		(error: unknown) => {
			pending = null;
			throw error;
		},
	);
	return pending;
}

/**
 * Load immediately when `needed`, or in idle time when `preload` is set.
 * `failed` reports a download failure and `retry` starts loading again.
 */
export function useVirtualRuntime(
	needed: boolean,
	preload: boolean,
): {
	runtime: VirtualRuntime | null;
	failed: boolean;
	retry(): void;
} {
	const [runtime, setRuntime] = useState(() => {
		// Not only once the rest is drawn: nothing of the text is seen before.
		if (needed && !loaded && typeof window !== "undefined")
			loadRuntime().catch(() => {});
		return loaded;
	});
	const [failed, setFailed] = useState(false);
	const [attempt, setAttempt] = useState(0);
	useEffect(() => {
		if (runtime || (!needed && !preload)) return;
		void attempt;
		let active = true;
		const load = () => {
			loadRuntime().then(
				(value) => {
					if (active) setRuntime(value);
				},
				() => {
					if (active) setFailed(true);
				},
			);
		};
		let cancelIdle: (() => void) | undefined;
		if (needed) load();
		else cancelIdle = whenIdle(load);
		return () => {
			active = false;
			cancelIdle?.();
		};
	}, [needed, preload, runtime, attempt]);
	const retry = useCallback(() => {
		setFailed(false);
		setAttempt((value) => value + 1);
	}, []);
	return { runtime, failed, retry };
}

const ESTIMATOR_OPTIONS = {
	layout: { width: 720, unitWidth: 8 },
	defaultHeight: 36,
	priors: {
		paragraph: { height: 36, lineHeight: 28 },
		bulleted: { height: 36, lineHeight: 28 },
		numbered: { height: 36, lineHeight: 28 },
		todo: { height: 36, lineHeight: 28 },
		"heading:1": { height: 82, lineHeight: 40 },
		"heading:2": { height: 64, lineHeight: 31 },
		"heading:3": { height: 54, lineHeight: 25 },
		code: { height: 82, lineHeight: 22 },
		folded: { height: 53 },
		table: { height: 46, lineHeight: 37 },
		callout: { height: 64, lineHeight: 28 },
		divider: { height: 35 },
		"empty-image": { height: 62 },
	},
};

export function useBlockHeights(
	store: EditorStore,
	root: RefObject<HTMLDivElement | null>,
	list: RefObject<VirtualListHandle | null>,
	runtime: VirtualRuntime | null,
	enabled: boolean,
	font: string,
) {
	const estimatorRef = useRef<HeightEstimator | null>(null);
	const estimatorOf = useCallback(({ HeightEstimator }: VirtualRuntime) => {
		if (!estimatorRef.current)
			estimatorRef.current = new HeightEstimator(ESTIMATOR_OPTIONS);
		return estimatorRef.current;
	}, []);
	const [, setLayoutRevision] = useState(0);
	const refresh = useRef<(() => void) | null>(null);

	useLayoutEffect(() => {
		const element = root.current;
		const view = element?.ownerDocument.defaultView;
		if (!enabled || !runtime || !element || !view) return;
		const { traitsOf } = runtime;
		const estimator = estimatorOf(runtime);
		const fonts = element.ownerDocument.fonts;
		const canvas = element.ownerDocument
			.createElement("canvas")
			.getContext("2d");
		const estimate = (block: Block) =>
			floats(block) || store.isHidden(block.id)
				? 0
				: Math.max(1, estimator.estimate(traitsOf(block)));
		const unregister = store.setHeightEstimator(estimate);
		let layoutKey: string | undefined;
		let availableWidth = 0;
		const update = (fontLoaded = false) => {
			const width = element.clientWidth;
			if (!width) return;
			availableWidth = width;
			const style = view.getComputedStyle(element);
			const fontSpec = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
			const key = `${width}/${fontSpec}/${style.getPropertyValue("--lh")}`;
			if (key === layoutKey && !fontLoaded) return;
			const initial = layoutKey === undefined;
			layoutKey = key;
			const sample =
				"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
			if (canvas) canvas.font = fontSpec;
			const unitWidth =
				(canvas && canvas.measureText(sample).width / sample.length) ||
				(Number.parseFloat(style.fontSize) || 16) / 2;
			const convert = estimator.setLayout({ width, unitWidth });
			const tree = store.blockTree;
			for (const block of store.state.blocks) {
				const metrics = initial ? null : tree.metricsOf(block.id);
				const height =
					metrics?.measured && metrics.height > 0 && !floats(block)
						? Math.max(1, convert(traitsOf(block), metrics.height))
						: estimate(block);
				tree.setMetrics(block.id, { height, measured: false });
			}
			list.current?.remeasure();
			setLayoutRevision((revision) => revision + 1);
		};
		refresh.current = update;
		update();
		const observer = new ResizeObserver(() => {
			if (element.clientWidth !== availableWidth) update();
		});
		const onFontLoad = () => update(true);
		observer.observe(element);
		fonts?.addEventListener("loadingdone", onFontLoad);
		return () => {
			refresh.current = null;
			observer.disconnect();
			fonts?.removeEventListener("loadingdone", onFontLoad);
			unregister();
		};
	}, [enabled, runtime, estimatorOf, list, root, store]);

	// Font mode can change without resizing the list or loading a font.
	useLayoutEffect(() => {
		if (font) refresh.current?.();
	}, [font]);

	// What is hidden takes no room, also where it is not mounted; what comes
	// back gets an estimate until it is.
	useLayoutEffect(() => {
		if (!enabled || !runtime) return;
		let before = store.state.hidden;
		const off = store.subscribe((changed) => {
			if (!changed.has("hidden")) return;
			const { hidden } = store.state;
			const estimator = estimatorOf(runtime);
			const tree = store.blockTree;
			for (const id of new Set([...before, ...hidden])) {
				const block = store.get(id);
				if (!block || before.has(id) === hidden.has(id)) continue;
				const height = store.isHidden(id)
					? 0
					: Math.max(1, estimator.estimate(runtime.traitsOf(block)));
				tree.setMetrics(id, { height, measured: false });
			}
			before = hidden;
			setLayoutRevision((revision) => revision + 1);
		});
		return () => {
			off();
		};
	}, [enabled, runtime, estimatorOf, store]);

	return useCallback(
		(measurements: readonly Measurement[]) => {
			// Measurements come from the virtual list, so the runtime is loaded.
			if (!runtime) return;
			const { traitsOf } = runtime;
			const estimator = estimatorOf(runtime);
			const tree = store.blockTree;
			for (const { key, height } of measurements) {
				if (typeof key !== "string" || !Number.isFinite(height)) continue;
				const block = store.get(key);
				const flat = block && (floats(block) || store.isHidden(key));
				if (!block || (height <= 0 && !flat)) continue;
				const previous = tree.metricsOf(key);
				if (previous.measured && Math.abs(previous.height - height) < 0.5)
					continue;
				if (!flat) estimator.learn(traitsOf(block), height);
				tree.setMetrics(key, { height, measured: true });
			}
		},
		[runtime, estimatorOf, store],
	);
}
