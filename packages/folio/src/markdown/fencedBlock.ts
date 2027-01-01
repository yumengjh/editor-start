import { calloutVariant, headingLevel, tableAlignment } from "../blocks/props";
import { cleanMarks } from "../code/marks";
import { MARK_ORDER } from "../model/inline";
import { createBlock, getSchema } from "../model/schema";
import { stickerProps } from "../model/sticker";
import { cleanLook, TABLE_OPTION_NAMES, type TableProps } from "../model/table";
import type { Block, BlockProps, MarkKey, Run } from "../model/types";

function isRun(value: unknown): value is Run {
	if (
		typeof value !== "object" ||
		value === null ||
		Array.isArray(value) ||
		!("text" in value) ||
		typeof value.text !== "string"
	)
		return false;
	if (!("marks" in value) || value.marks === undefined) return true;
	const marks = value.marks;
	if (typeof marks !== "object" || marks === null || Array.isArray(marks))
		return false;
	const settings = marks as Partial<Record<MarkKey, unknown>>;
	for (const mark of MARK_ORDER) {
		const setting = settings[mark];
		if (setting === undefined) continue;
		if (
			mark === "link" ||
			mark === "color" ||
			mark === "bg" ||
			mark === "size" ||
			mark === "weight" ||
			(mark as string).startsWith("x-")
		) {
			if (typeof setting !== "string") return false;
		} else if (setting !== true) {
			return false;
		}
	}
	return true;
}

function isRuns(value: unknown): value is Run[] {
	return Array.isArray(value) && value.every(isRun);
}

/** Validate a freshly decoded JSON fence before it enters the document model. */
export function readFencedBlock(
	type: string,
	value: unknown,
	maxListDepth: number,
): Block | null {
	if (typeof value !== "object" || value === null || Array.isArray(value))
		return null;
	const fields = value as { props?: unknown; content?: unknown };
	const rawProps = fields.props ?? {};
	if (typeof rawProps !== "object" || Array.isArray(rawProps)) return null;
	const props = rawProps as BlockProps;
	const content = fields.content ?? undefined;
	if (content !== undefined && !isRuns(content)) return null;

	switch (type) {
		case "heading":
			props.level = headingLevel(props.level);
			break;
		case "callout":
			props.variant = calloutVariant(props.variant);
			break;
		case "table":
			if (
				props.rows !== undefined &&
				(!Array.isArray(props.rows) ||
					!props.rows.every(
						(row: unknown) => Array.isArray(row) && row.every(isRuns),
					))
			)
				return null;
			if (props.align !== undefined) {
				if (!Array.isArray(props.align)) return null;
				props.align = props.align.map(tableAlignment);
			}
			{
				const look = cleanLook(props as TableProps);
				for (const key of ["merges", "fills", ...TABLE_OPTION_NAMES])
					delete props[key];
				Object.assign(props, look);
			}
			break;
		case "code":
			if (
				(props.language !== undefined && typeof props.language !== "string") ||
				(props.code !== undefined && typeof props.code !== "string") ||
				(props.wrap !== undefined && typeof props.wrap !== "boolean") ||
				(props.lineNumbers !== undefined &&
					typeof props.lineNumbers !== "boolean") ||
				(props.collapsed !== undefined &&
					typeof props.collapsed !== "boolean") ||
				(props.meta !== undefined && typeof props.meta !== "string")
			)
				return null;
			if (props.marks !== undefined) {
				const marks = cleanMarks(props.marks);
				if (marks) props.marks = marks;
				else delete props.marks;
			}
			break;
		case "image":
			if (
				(props.src !== undefined && typeof props.src !== "string") ||
				(props.alt !== undefined && typeof props.alt !== "string") ||
				(props.caption !== undefined && typeof props.caption !== "string")
			)
				return null;
			break;
		case "sticker":
			Object.assign(props, stickerProps(props));
			break;
		case "attachment":
			if (
				(props.src !== undefined && typeof props.src !== "string") ||
				(props.name !== undefined && typeof props.name !== "string")
			)
				return null;
			break;
		case "numbered":
		case "bulleted":
		case "todo":
			// Deeper indentation cannot be represented in this source document.
			if (
				props.indent !== undefined &&
				(typeof props.indent !== "number" ||
					!Number.isInteger(props.indent) ||
					props.indent < 0 ||
					props.indent > maxListDepth)
			)
				return null;
			if (
				type === "numbered" &&
				props.start !== undefined &&
				typeof props.start !== "number" &&
				typeof props.start !== "string"
			)
				return null;
			if (
				type === "todo" &&
				props.checked !== undefined &&
				typeof props.checked !== "boolean"
			)
				return null;
			break;
	}

	const block = createBlock(type, props, content);
	if (content === undefined && !getSchema(type)) delete block.content;
	return block;
}
