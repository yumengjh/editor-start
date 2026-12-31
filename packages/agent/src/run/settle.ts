import type { ToolSchema } from "@yumg/yueditor/edit";

type Schema = Partial<Omit<ToolSchema, "properties" | "items">> & {
	properties?: Record<string, Schema>;
	items?: Schema;
};
type Fields = Record<string, unknown>;

const isFields = (value: unknown): value is Fields =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const wordsOf = (text: string) =>
	text
		.toLowerCase()
		.split(/[\s_-]+/)
		.filter(Boolean)
		.sort()
		.join(" ");
/** "Top-Left" or "left top" for "top left": the same words, and only one has them. */
function oneOf(value: unknown, options: readonly unknown[]): unknown {
	if (typeof value !== "string" || options.includes(value)) return value;
	const same = options.filter(
		(each) => typeof each === "string" && wordsOf(each) === wordsOf(value),
	);
	return same.length === 1 ? same[0] : value;
}

/**
 * Arguments that were put one level too deep, where they belong: models write
 * `near: { block, side }` for `near: { block }, side`. What it means is plain,
 * and to refuse it costs another round. Only a name that is not known where it
 * stands, and is known around it, moves; what is there already stays as it is.
 * Anything else is left for the check to refuse.
 */
export function settle(args: unknown, schema: Schema): unknown {
	if (Array.isArray(args)) {
		const { items } = schema;
		return items ? args.map((each) => settle(each, items)) : args;
	}
	if (schema.enum) return oneOf(args, schema.enum);
	const { properties } = schema;
	if (!isFields(args) || !properties) return args;
	const own: Fields = {};
	const lifted: Fields = {};
	const knows = (name: string) => Object.hasOwn(properties, name);
	/** The value without what is known here and not there. */
	const without = (value: unknown, inner: Schema | undefined): unknown => {
		if (Array.isArray(value))
			return value.map((each) => without(each, inner?.items));
		const known = inner?.properties;
		if (!isFields(value) || !known) return value;
		const kept: Fields = {};
		for (const [name, each] of Object.entries(value)) {
			if (name in known) kept[name] = without(each, known[name]);
			else if (knows(name)) lifted[name] ??= each;
			else kept[name] = each;
		}
		return kept;
	};
	// From the inside out: it goes to the nearest place that knows it.
	for (const [name, value] of Object.entries(args))
		own[name] = without(
			properties[name] ? settle(value, properties[name]) : value,
			properties[name],
		);
	return { ...lifted, ...own };
}
