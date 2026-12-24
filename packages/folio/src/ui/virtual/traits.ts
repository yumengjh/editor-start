import { readSticker } from "../../model/sticker";
import type { Block } from "../../model/types";
import { type ItemTraits, textUnits } from "./estimator";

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

/** What the height estimator knows about a block before it is measured. */
export function traitsOf(block: Block): ItemTraits {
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
	if (type === "code" && props.collapsed === true) return { type: "folded" };
	if (type === "code" && typeof props.code === "string")
		return { type, lines: lineBreaks(props.code) + 1 };
	if (type === "table" && Array.isArray(props.rows))
		return { type, lines: props.rows.length };
	if (type === "image") {
		if (!props.src) return { type: "empty-image" };
		const width = typeof props.width === "number" ? props.width / 100 : 1;
		return { type, aspect: (9 / 16) * width };
	}
	if (type === "sticker") {
		const { ratio, width } = readSticker(props);
		return { type, aspect: width / (ratio ?? 1) };
	}
	return { type };
}
