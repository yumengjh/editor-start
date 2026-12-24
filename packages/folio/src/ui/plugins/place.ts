import type { CustomItem } from "../../options";
import type { Place, PluginButton } from "../../plugin";

type Item = string | CustomItem;

const keyOf = (item: Item) => (typeof item === "string" ? item : item.key);

/**
 * Put buttons of plugins among the items of a bar. Where the host's list names
 * one by its key it goes there; the others go where they ask to, or last.
 */
export function placeItems<T extends Item>(
	items: readonly T[],
	buttons: readonly PluginButton[],
	placeOf: (button: PluginButton) => Place | boolean | undefined,
): (T | PluginButton)[] {
	if (!buttons.length) return [...items];
	const byKey = new Map(buttons.map((button) => [button.key, button]));
	const out: (T | PluginButton)[] = items.map((item) => {
		const button = typeof item === "string" ? byKey.get(item) : undefined;
		if (button) byKey.delete(button.key);
		return button ?? item;
	});
	for (const button of byKey.values()) {
		const place = placeOf(button);
		if (!place) continue;
		const { before = undefined, after = undefined } =
			typeof place === "object" ? place : {};
		const index = out.findIndex((item) => keyOf(item) === (before ?? after));
		if (index < 0) out.push(button);
		else out.splice(before === undefined ? index + 1 : index, 0, button);
	}
	return out;
}
