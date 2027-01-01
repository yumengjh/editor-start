import type { HtmlSection } from "../../markdown/sections";
import { floats, getSchema } from "../../model/schema";
import { readSticker } from "../../model/sticker";
import type { Block } from "../../model/types";
import { FenwickHeights } from "../virtual/fenwick";

/** What section heights depend on: read from the preview's computed style. */
export interface PreviewLayout {
	/** Content width, px. */
	width: number;
	/** Body font size, px. */
	font: number;
	/** Body line height, px. */
	line: number;
	/** Average advance of one text unit (about half an em), px. */
	unit: number;
}

const HEADING_SCALE = [1.95, 1.5, 1.22, 1, 0.83, 0.67];

/** Hard line breaks in a string, plus one. */
function lineCount(text: string): number {
	let count = 1;
	for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1))
		count++;
	return count;
}

/**
 * Text size of a block in units of about half an em, and its hard lines.
 * Cheap on purpose (it runs over the whole document when preview opens): a
 * run counts as wide script (two units a character) when it starts with one.
 */
function textSize(block: Block): { units: number; lines: number } {
	let units = 0;
	let lines = 1;
	for (const run of block.content ?? []) {
		const text = run.text;
		units += text.charCodeAt(0) >= 0x2e80 ? text.length * 2 : text.length;
		if (text.includes("\n")) lines += lineCount(text) - 1;
	}
	return { units, lines };
}

/**
 * A rough height for one block's preview rendering (style.css, "preview"),
 * margins shared with the neighbours counted once. Sections learn a
 * correction from what they measure, so this only has to be proportional.
 */
export function estimateBlock(block: Block, layout: PreviewLayout): number {
	if (floats(block)) return 0;
	const { width, font, line, unit } = layout;
	const wrapped = (scale: number, inset: number) => {
		const { units, lines } = textSize(block);
		const perLine = Math.max(8, (width - inset) / (unit * scale));
		return Math.max(lines, Math.ceil(units / perLine), 1);
	};
	switch (block.type) {
		case "paragraph":
			return wrapped(1, 0) * line + 0.5 * font;
		case "heading": {
			const level = Number(block.props.level) || 1;
			const scale = HEADING_SCALE[Math.min(Math.max(level, 1), 6) - 1];
			return (wrapped(scale, 0) * 1.3 + 1.6) * scale * font;
		}
		case "bulleted":
		case "numbered":
		case "todo":
			return wrapped(1, 1.6 * font) * line + 0.3 * font;
		case "quote":
			return wrapped(1, font) * line + 0.6 * font;
		case "callout":
			return wrapped(1, 2 * font) * line + 2 * font;
		case "code": {
			if (block.props.collapsed === true) return 3.2 * font;
			const code = block.props.code;
			const lines = typeof code === "string" ? lineCount(code) : 1;
			return lines * 0.84 * 1.65 * font + 4.1 * font;
		}
		case "table": {
			const rows = block.props.rows;
			const count = Array.isArray(rows) ? rows.length : 1;
			return count * (line + 0.8 * font) + 0.8 * font;
		}
		case "image": {
			if (!block.props.src) return 2 * font;
			const share =
				typeof block.props.width === "number" ? block.props.width / 100 : 1;
			return (9 / 16) * share * width + 2.6 * font;
		}
		case "sticker": {
			const { ratio, width: share } = readSticker(block.props);
			return (share / (ratio ?? 1)) * width + font;
		}
		case "attachment":
			return line + 2.4 * font;
		case "divider":
			return 1.6 * font + 1;
		default:
			// Unknown types render nothing; custom blocks render a placeholder.
			return getSchema(block.type) ? 2 * line : 0;
	}
}

/**
 * Section heights for the windowing: measured where a section has been
 * rendered, otherwise the sum of its block estimates scaled by how far the
 * estimates were off for the sections measured so far.
 */
export class SectionHeights {
	private measured = new WeakMap<HtmlSection, number>();
	private estimates = new WeakMap<HtmlSection, number>();
	private sumMeasured = 0;
	private sumEstimated = 0;
	/** The correction used by the last `build`. */
	private applied = 1;
	layout: PreviewLayout;

	constructor(layout: PreviewLayout) {
		this.layout = layout;
	}

	/** Current correction factor for estimates, from the measured sections. */
	get ratio(): number {
		if (this.sumEstimated < 1 || this.sumMeasured < 1) return 1;
		return Math.min(4, Math.max(0.25, this.sumMeasured / this.sumEstimated));
	}

	/** Whether rebuilding would move unmeasured estimates noticeably. */
	get stale(): boolean {
		return Math.abs(this.ratio / this.applied - 1) > 0.04;
	}

	/** A new layout: everything measured so far is void. */
	setLayout(layout: PreviewLayout): boolean {
		const old = this.layout;
		if (
			old.width === layout.width &&
			old.font === layout.font &&
			old.line === layout.line &&
			Math.abs(old.unit - layout.unit) < 0.01
		)
			return false;
		this.layout = layout;
		this.measured = new WeakMap();
		this.estimates = new WeakMap();
		this.sumMeasured = 0;
		this.sumEstimated = 0;
		return true;
	}

	estimateOf(section: HtmlSection): number {
		let estimate = this.estimates.get(section);
		if (estimate === undefined) {
			estimate = 0;
			for (const block of section.blocks)
				estimate += estimateBlock(block, this.layout);
			this.estimates.set(section, estimate);
		}
		return estimate;
	}

	heightOf(section: HtmlSection): number {
		return (
			this.measured.get(section) ?? this.estimateOf(section) * this.applied
		);
	}

	isMeasured(section: HtmlSection): boolean {
		return this.measured.has(section);
	}

	/**
	 * Estimated offset of block `local` from the top of its section, scaled
	 * to the section's measured height when there is one.
	 */
	offsetInside(section: HtmlSection, local: number): number {
		let before = 0;
		for (let i = 0; i < local && i < section.blocks.length; i++)
			before += estimateBlock(section.blocks[i], this.layout);
		return before * this.scaleOf(section);
	}

	/** The block that is estimated to be at an offset, and how far into it that is. */
	blockInside(
		section: HtmlSection,
		offset: number,
	): { local: number; part: number } {
		const scale = this.scaleOf(section);
		const last = section.blocks.length - 1;
		let left = offset;
		for (let local = 0; ; local++) {
			const height = estimateBlock(section.blocks[local], this.layout) * scale;
			if (left < height || local >= last)
				return { local, part: height > 0 ? Math.min(1, left / height) : 0 };
			left -= height;
		}
	}

	private scaleOf(section: HtmlSection): number {
		const estimate = this.estimateOf(section);
		const measured = this.measured.get(section);
		return measured !== undefined && estimate > 0
			? measured / estimate
			: this.applied;
	}

	/** Record a measured height; returns whether it changed. */
	measure(section: HtmlSection, height: number): boolean {
		if (!(height >= 0 && height < Number.POSITIVE_INFINITY)) return false;
		const previous = this.measured.get(section);
		if (previous !== undefined && Math.abs(previous - height) < 0.5)
			return false;
		if (previous === undefined) {
			this.sumEstimated += this.estimateOf(section);
			this.sumMeasured += height;
		} else this.sumMeasured += height - previous;
		this.measured.set(section, height);
		return true;
	}

	/** The height index of the sections, applying the current correction. */
	build(sections: readonly HtmlSection[]): FenwickHeights {
		this.applied = this.ratio;
		const values = new Float64Array(sections.length);
		for (let i = 0; i < sections.length; i++)
			values[i] = this.heightOf(sections[i]);
		return new FenwickHeights(values);
	}
}
