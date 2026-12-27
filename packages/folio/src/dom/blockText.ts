/** Blocks as text, for places and programs that take nothing else. */
import { plainTextOf } from "../markdown";
import { lengthOf, normalize, textOf } from "../model/inline";
import { imageCaption, nameFromUrl } from "../model/media";
import { indentOf, isListBlock, listOrdinals } from "../model/schema";
import type { Block, Run } from "../model/types";

const markerOf = (block: Block, number: number) =>
	block.type === "numbered"
		? `${number}. `
		: block.type === "todo"
			? block.props.checked
				? "☑ "
				: "☐ "
			: "• ";

/** Blocks as the text of one place that can hold only text, like a table cell. */
export function blocksToRuns(
	blocks: readonly Block[],
	separator = "\n",
): Run[] {
	const out: Run[] = [];
	let number = 0;
	for (const block of blocks) {
		number = block.type === "numbered" ? number + 1 : 0;
		let runs: Run[];
		if (block.type === "table") {
			runs = (block.props.rows as Run[][][]).flatMap((row, r) => [
				...(r ? [{ text: separator }] : []),
				...row.flatMap((cell, c) => (c ? [{ text: " | " }, ...cell] : cell)),
			]);
		} else if (block.type === "image" || block.type === "attachment") {
			const src = String(block.props.src ?? "");
			const name =
				(block.type === "image"
					? imageCaption(block.props as never)
					: String(block.props.name ?? "")) || nameFromUrl(src);
			runs = name
				? [{ text: name, marks: /^data:/i.test(src) ? {} : { link: src } }]
				: [];
		} else if (block.type === "code") {
			runs = [{ text: String(block.props.code ?? ""), marks: { code: true } }];
		} else runs = block.content ?? [{ text: plainTextOf(block) }];
		if (!lengthOf(runs)) continue;
		if (out.length) out.push({ text: separator });
		if (blocks.length > 1 && isListBlock(block))
			out.push({ text: markerOf(block, number) });
		out.push(...runs);
	}
	return normalize(
		separator === "\n"
			? out
			: out.map((run) => ({
					...run,
					text: run.text.replace(/\n/g, separator),
				})),
	);
}

/** Blocks for a chat or a notepad: no Markdown signs, cells between tabs. */
export function blocksToText(blocks: readonly Block[]): string {
	const numbers = listOrdinals(blocks as Block[], true);
	let out = "";
	let before: Block | undefined;
	for (const [i, block] of blocks.entries()) {
		let text: string;
		if (block.type === "table")
			text = (block.props.rows as Run[][][])
				.map((row) =>
					row.map((cell) => textOf(cell).replace(/\s+/g, " ")).join("\t"),
				)
				.join("\n");
		else if (isListBlock(block)) {
			const space = "  ".repeat(indentOf(block));
			text = `${space}${markerOf(block, numbers[i])}${textOf(block.content).replace(/\n/g, `\n${space}  `)}`;
		} else text = textOf(blocksToRuns([block]));
		if (!text.trim()) continue;
		if (before)
			out += isListBlock(before) && isListBlock(block) ? "\n" : "\n\n";
		out += text;
		before = block;
	}
	return out;
}
