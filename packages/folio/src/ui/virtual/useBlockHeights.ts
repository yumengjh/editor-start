import {
	type RefObject,
	useCallback,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import type { Block } from "../../model/types";
import type { EditorStore } from "../../store/store";
import { HeightEstimator, type ItemTraits, textUnits } from "./estimator";
import type { Measurement } from "./types";
import type { VirtualListHandle } from "./VirtualList";

function lineBreaks(text: string) {
	let count = 0;
	for (
		let index = text.indexOf("\n");
		index !== -1;
		index = text.indexOf("\n", index + 1)
	)
		count++;
	return count;
}

function traitsOf(block: Block): ItemTraits {
	const { type, props, content } = block;
	if (content) {
		let units = 0;
		let lines = 1;
		for (const run of content) {
			units += textUnits(run.text);
			lines += lineBreaks(run.text);
		}
		return {
			type: type === "heading" ? `heading:${props.level}` : type,
			units,
			lines,
		};
	}
	if (type === "code" && typeof props.code === "string")
		return { type, lines: lineBreaks(props.code) + 1 };
	if (type === "table" && Array.isArray(props.rows))
		return { type, lines: props.rows.length };
	if (type === "image") {
		if (!props.src) return { type: "empty-image" };
		const width = typeof props.width === "number" ? props.width / 100 : 1;
		return { type, aspect: (9 / 16) * width };
	}
	return { type };
}

export function useBlockHeights(
	store: EditorStore,
	root: RefObject<HTMLDivElement | null>,
	list: RefObject<VirtualListHandle | null>,
	enabled: boolean,
	font: string,
) {
	const [estimator] = useState(
		() =>
			new HeightEstimator({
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
					code: { height: 55, lineHeight: 22 },
					table: { height: 46, lineHeight: 37 },
					callout: { height: 64, lineHeight: 28 },
					divider: { height: 35 },
					"empty-image": { height: 62 },
				},
			}),
	);
	const [, setLayoutRevision] = useState(0);
	const refresh = useRef<(() => void) | null>(null);

	useLayoutEffect(() => {
		const element = root.current;
		const view = element?.ownerDocument.defaultView;
		if (!enabled || !element || !view) return;
		const fonts = element.ownerDocument.fonts;
		const canvas = element.ownerDocument
			.createElement("canvas")
			.getContext("2d");
		const estimate = (block: Block) =>
			Math.max(1, estimator.estimate(traitsOf(block)));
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
				const height = metrics?.measured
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
	}, [enabled, estimator, list, root, store]);

	// Font mode can change without resizing the list or loading a font.
	useLayoutEffect(() => {
		if (font) refresh.current?.();
	}, [font]);

	return useCallback(
		(measurements: readonly Measurement[]) => {
			const tree = store.blockTree;
			for (const { key, height } of measurements) {
				if (typeof key !== "string" || !Number.isFinite(height) || height <= 0)
					continue;
				const block = store.get(key);
				if (!block) continue;
				const previous = tree.metricsOf(key);
				if (previous.measured && Math.abs(previous.height - height) < 0.5)
					continue;
				estimator.learn(traitsOf(block), height);
				tree.setMetrics(key, { height, measured: true });
			}
		},
		[estimator, store],
	);
}
