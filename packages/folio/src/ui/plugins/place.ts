import type { Place } from "../../plugin";

type Item = string | { key: string };

const keyOf = (item: Item) => (typeof item === "string" ? item : item.key);

/**
 * Put buttons of plugins among the items of a bar. Where the host's list names
 * one by its key it goes there; the others go where they ask to, or last.
 */
export function placeItems<T extends Item, B extends { key: string }>(
	items: readonly T[],
	buttons: readonly B[],
	placeOf: (button: B) => Place | boolean | undefined,
): (T | B)[] {
	if (!buttons.length) return [...items];
	const byKey = new Map(buttons.map((button) => [button.key, button]));
	const out: (T | B)[] = items.map((item) => {
		const button = typeof item === "string" ? byKey.get(item) : undefined;
		if (button) byKey.delete(button.key);
		return button ?? item;
	});
	for (const button of byKey.values()) {
		const place = placeOf(button);
		if (!place) continue;
		const {
			before = undefined,
			after = undefined,
			instead = undefined,
		} = typeof place === "object" ? place : {};
		if (instead !== undefined) {
			const index = out.indexOf(instead as T);
			if (index >= 0) out.splice(index, 1, button);
			continue;
		}
		const index = out.findIndex((item) => keyOf(item) === (before ?? after));
		if (index < 0) out.push(button);
		else out.splice(before === undefined ? index + 1 : index, 0, button);
	}
	return out;
}
