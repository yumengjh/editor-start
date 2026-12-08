/**
 * Height estimates for items that have not been measured yet, learned from
 * the ones that have. Items are grouped by type ("paragraph", "heading:2",
 * "image", ...); each type keeps:
 *
 * - its mean height, used when nothing else is known about an item;
 * - a line model `base + lineHeight * (lines - 1)` for text, where the line
 *   count comes from the text length and the characters that fit on a line;
 * - for media whose height follows the width, the height beyond
 *   `aspect * width` (captions, borders).
 *
 * Statistics fade (see `memory`) so estimates follow the current content and
 * layout. When the layout changes, `setLayout` rescales what was learned and
 * returns a converter for heights measured under the old layout.
 */

/** What is known about an item before it is measured. */
export interface ItemTraits {
	/** Learning bucket: items of one type share a model. */
	type: string;
	/** Text length in units (see `textUnits`), when the text is known. */
	units?: number;
	/** Hard line count, e.g. lines of code or table rows. */
	lines?: number;
	/** Height / width ratio of media whose height follows the layout width. */
	aspect?: number;
}

/** The layout conditions measured heights depend on. */
export interface EstimatorLayout {
	/** Width available to item content, px. */
	width: number;
	/**
	 * Average advance of one text unit, px: about half an em of the body font
	 * (wide CJK characters count as two units). Default 8.
	 */
	unitWidth?: number;
}

/** Starting guesses for a type, refined as measurements arrive. */
export interface TypePrior {
	/** Height of a one-line item, or of the item when it has no text. */
	height?: number;
	/** Height each extra line of text adds. Default: 0.8 × height. */
	lineHeight?: number;
}

export interface EstimatorOptions {
	layout: EstimatorLayout;
	/** Height of a type nothing is known about. Default 32. */
	defaultHeight?: number;
	priors?: Readonly<Record<string, TypePrior>>;
	/** Weight of the priors, in samples. Default 2. */
	priorWeight?: number;
	/** Roughly how many recent samples per type the statistics remember. Default 256. */
	memory?: number;
}

/** What the estimator has learned about one type. */
export interface TypeModel {
	/** Mean height, for items whose content is unknown. */
	mean: number;
	/** Height of a one-line text item. */
	base: number;
	/** Height each extra line of text adds. */
	lineHeight: number;
	/** Media height beyond `aspect * width`. */
	chrome: number;
	/** Effective number of samples behind the model (fades with memory). */
	samples: number;
}

const DEFAULT_HEIGHT = 32;
const DEFAULT_UNIT_WIDTH = 8;
const LINE_RATIO = 0.8;

function unitWidth(layout: EstimatorLayout): number {
	const width = layout.unitWidth ?? DEFAULT_UNIT_WIDTH;
	return width > 0 && Number.isFinite(width) ? width : DEFAULT_UNIT_WIDTH;
}

interface Stats {
	/** All samples: count and sum of heights. */
	n: number;
	sum: number;
	/** Text samples: regression of height on x = lines - 1. */
	tn: number;
	tx: number;
	ty: number;
	txx: number;
	txy: number;
	/** Media samples: count, sum of (height - aspect * width), sum of aspects. */
	mn: number;
	msum: number;
	masp: number;
	/** Priors, replaced by the current fit when the layout changes. */
	mean0: number;
	base0: number;
	line0: number;
	chrome0: number;
	aspect0: number;
	/** Whether the type has had text / media samples. */
	textual: boolean;
	media: boolean;
}

const validHeight = (height: number) =>
	height >= 0 && height < Number.POSITIVE_INFINITY;
const validAspect = (aspect: number | undefined): aspect is number =>
	aspect !== undefined && aspect > 0 && aspect < Number.POSITIVE_INFINITY;
const hasText = (traits: ItemTraits) =>
	traits.units !== undefined || traits.lines !== undefined;

/** Text units that fit on one line. */
export function charsPerLine(layout: EstimatorLayout): number {
	return Math.max(1, layout.width / unitWidth(layout));
}

/** Lines an item's text takes: wrapped length or hard lines, whichever is more. */
export function visualLines(
	traits: ItemTraits,
	layout: EstimatorLayout,
): number {
	const units = traits.units ?? 0;
	const wrapped = units > 0 ? Math.ceil(units / charsPerLine(layout)) : 1;
	const hard =
		traits.lines !== undefined && traits.lines > 1
			? Math.floor(traits.lines)
			: 1;
	return Math.max(1, wrapped, hard);
}

export class HeightEstimator {
	private current: EstimatorLayout;
	private readonly initialUnitWidth: number;
	private readonly defaultHeight: number;
	private readonly priors: Readonly<Record<string, TypePrior>>;
	private readonly weight: number;
	private readonly decay: number;
	private readonly types = new Map<string, Stats>();

	constructor(options: EstimatorOptions) {
		this.current = { ...options.layout };
		this.initialUnitWidth = unitWidth(this.current);
		this.defaultHeight = options.defaultHeight ?? DEFAULT_HEIGHT;
		this.priors = options.priors ?? {};
		this.weight = Math.max(1e-6, options.priorWeight ?? 2);
		this.decay = 1 - 1 / Math.max(1, options.memory ?? 256);
	}

	get layout(): EstimatorLayout {
		return this.current;
	}

	/** Best guess for an item's height under the current layout. */
	estimate(traits: ItemTraits): number {
		const stats = this.types.get(traits.type) ?? this.blank(traits.type);
		if (validAspect(traits.aspect))
			return Math.max(
				0,
				traits.aspect * this.current.width + this.chrome(stats),
			);
		if (hasText(traits)) {
			const { base, line } = this.fit(stats);
			return base + line * (visualLines(traits, this.current) - 1);
		}
		return this.mean(stats);
	}

	/** Learn from a measured height (taken under the current layout). */
	learn(traits: ItemTraits, height: number): void {
		if (!validHeight(height)) return;
		let stats = this.types.get(traits.type);
		if (!stats) {
			stats = this.blank(traits.type);
			this.types.set(traits.type, stats);
		}
		const d = this.decay;
		stats.n = stats.n * d + 1;
		stats.sum = stats.sum * d + height;
		stats.tn *= d;
		stats.tx *= d;
		stats.ty *= d;
		stats.txx *= d;
		stats.txy *= d;
		stats.mn *= d;
		stats.msum *= d;
		stats.masp *= d;
		if (validAspect(traits.aspect)) {
			stats.media = true;
			stats.mn += 1;
			stats.msum += height - traits.aspect * this.current.width;
			stats.masp += traits.aspect;
		} else if (hasText(traits)) {
			stats.textual = true;
			const x = visualLines(traits, this.current) - 1;
			stats.tn += 1;
			stats.tx += x;
			stats.ty += height;
			stats.txx += x * x;
			stats.txy += x * height;
		}
	}

	/** What has been learned about a type so far. */
	model(type: string): TypeModel {
		const stats = this.types.get(type) ?? this.blank(type);
		const { base, line } = this.fit(stats);
		return {
			mean: this.mean(stats),
			base,
			lineHeight: line,
			chrome: this.chrome(stats),
			samples: stats.n,
		};
	}

	/**
	 * Switch to a new layout. What was learned is carried over, rescaled for
	 * the new width and font, as the starting point for the new layout. Returns a
	 * converter from heights measured under the old layout to estimates under
	 * the new one; use it on every measured item, then re-measure the
	 * rendered ones.
	 */
	setLayout(
		layout: EstimatorLayout,
	): (traits: ItemTraits, height: number) => number {
		const from = this.current;
		const to = { ...layout };
		const scale = unitWidth(to) / unitWidth(from);
		if (from.width === to.width && scale === 1) {
			this.current = to;
			return (_traits, height) => height;
		}
		const ratio = charsPerLine(from) / charsPerLine(to);
		for (const stats of this.types.values()) {
			const { base, line } = this.fit(stats);
			const mean = this.mean(stats);
			const aspect = this.aspect(stats);
			let mean0 = mean;
			if (stats.media) {
				mean0 = Math.max(0, mean + aspect * (to.width - from.width));
			} else if (stats.textual) {
				mean0 = scale * (mean > base ? base + (mean - base) * ratio : mean);
			}
			Object.assign(stats, {
				mean0,
				base0: base * scale,
				line0: line * scale,
				chrome0: this.chrome(stats),
				aspect0: aspect,
				n: 0,
				sum: 0,
				tn: 0,
				tx: 0,
				ty: 0,
				txx: 0,
				txy: 0,
				mn: 0,
				msum: 0,
				masp: 0,
			});
		}
		this.current = to;
		return (traits, height) => this.convert(traits, height, from, to);
	}

	/**
	 * Convert a height measured under layout `from` into an estimate under
	 * layout `to`: media follow the width, text scales with the font size
	 * and the change in wrapped lines, and other types keep their height.
	 */
	convert(
		traits: ItemTraits,
		height: number,
		from: EstimatorLayout,
		to: EstimatorLayout,
	): number {
		if (!validHeight(height)) return 0;
		if (validAspect(traits.aspect))
			return Math.max(0, height + traits.aspect * (to.width - from.width));
		const stats = this.types.get(traits.type);
		const scale = unitWidth(to) / unitWidth(from);
		if (hasText(traits)) {
			const { line } = this.fit(stats ?? this.blank(traits.type));
			const lines = visualLines(traits, to) - visualLines(traits, from);
			const lineAtTarget = (line * unitWidth(to)) / unitWidth(this.current);
			return Math.max(0, height * scale + lineAtTarget * lines);
		}
		if (stats?.textual) {
			const { base } = this.fit(stats);
			const oldBase = (base * unitWidth(from)) / unitWidth(this.current);
			const excess = height - oldBase;
			return excess > 0
				? scale * (oldBase + excess * (charsPerLine(from) / charsPerLine(to)))
				: height * scale;
		}
		return height;
	}

	private blank(type: string): Stats {
		const prior = this.priors[type];
		const height = prior?.height ?? this.defaultHeight;
		const scale = unitWidth(this.current) / this.initialUnitWidth;
		return {
			n: 0,
			sum: 0,
			tn: 0,
			tx: 0,
			ty: 0,
			txx: 0,
			txy: 0,
			mn: 0,
			msum: 0,
			masp: 0,
			mean0: height,
			base0: height * scale,
			line0: (prior?.lineHeight ?? height * LINE_RATIO) * scale,
			chrome0: 0,
			aspect0: 0,
			textual: false,
			media: false,
		};
	}

	private mean(stats: Stats): number {
		return (stats.sum + this.weight * stats.mean0) / (stats.n + this.weight);
	}

	private chrome(stats: Stats): number {
		return (
			(stats.msum + this.weight * stats.chrome0) / (stats.mn + this.weight)
		);
	}

	private aspect(stats: Stats): number {
		if (stats.mn === 0) return stats.aspect0;
		const priorWeight = stats.aspect0 > 0 ? this.weight : 0;
		return (
			(stats.masp + priorWeight * stats.aspect0) / (stats.mn + priorWeight)
		);
	}

	/**
	 * Least squares fit of height = base + line * x over the text samples,
	 * pulled towards the priors as if they were `weight` extra samples.
	 */
	private fit(stats: Stats): { base: number; line: number } {
		const p = this.weight;
		const n = stats.tn + p;
		const sx = stats.tx;
		const sy = stats.ty + p * stats.base0;
		const sxx = stats.txx + p;
		const sxy = stats.txy + p * stats.line0;
		const det = n * sxx - sx * sx;
		if (!(det > 0)) return { base: stats.base0, line: stats.line0 };
		return {
			base: Math.max(0, (sy * sxx - sx * sxy) / det),
			line: Math.max(0, (n * sxy - sx * sy) / det),
		};
	}
}

/** Whether a code point is drawn double-width (CJK, Hangul, fullwidth forms, emoji). */
function isWide(c: number): boolean {
	return (
		(c >= 0x1100 && c <= 0x115f) ||
		(c >= 0x2e80 && c <= 0x303e) ||
		(c >= 0x3041 && c <= 0x33ff) ||
		(c >= 0x3400 && c <= 0x4dbf) ||
		(c >= 0x4e00 && c <= 0x9fff) ||
		(c >= 0xa000 && c <= 0xa4cf) ||
		(c >= 0xac00 && c <= 0xd7a3) ||
		(c >= 0xf900 && c <= 0xfaff) ||
		(c >= 0xfe30 && c <= 0xfe4f) ||
		(c >= 0xff00 && c <= 0xff60) ||
		(c >= 0xffe0 && c <= 0xffe6) ||
		(c >= 0x1f300 && c <= 0x1f64f) ||
		(c >= 0x1f900 && c <= 0x1f9ff) ||
		(c >= 0x20000 && c <= 0x3fffd)
	);
}

/** Whether a code point takes no space of its own (combining marks, joiners, variation selectors). */
function isZeroWidth(c: number): boolean {
	return (
		(c >= 0x0300 && c <= 0x036f) ||
		(c >= 0x200b && c <= 0x200f) ||
		(c >= 0xfe00 && c <= 0xfe0f)
	);
}

/**
 * Length of `text` in text units: wide characters (CJK, Hangul, fullwidth
 * forms, emoji) count as two, zero-width ones as none, the rest as one. A
 * line of N units is about N half-ems wide in any of these scripts.
 */
export function textUnits(text: string): number {
	let units = 0;
	for (let i = 0; i < text.length; i++) {
		let c = text.charCodeAt(i);
		if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
			const low = text.charCodeAt(i + 1);
			if (low >= 0xdc00 && low <= 0xdfff) {
				c = (c - 0xd800) * 0x400 + (low - 0xdc00) + 0x10000;
				i++;
			}
		}
		if (isWide(c)) units += 2;
		else if (!isZeroWidth(c)) units += 1;
	}
	return units;
}
