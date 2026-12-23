/**
 * A deep copy of block data. `structuredClone()` came with Chrome 98 and
 * Safari 15.4; the web view of an older phone goes without it.
 */
export function clone<T>(value: T): T {
	return typeof structuredClone === "function"
		? structuredClone(value)
		: copy(value);
}

/** Lists and plain objects are copied; anything else is shared. */
function copy<T>(value: T): T {
	if (Array.isArray(value)) return value.map(copy) as T;
	if (typeof value !== "object" || value === null) return value;
	const proto = Object.getPrototypeOf(value);
	if (proto !== Object.prototype && proto !== null) return value;
	return Object.fromEntries(
		Object.entries(value).map(([key, item]) => [key, copy(item)]),
	) as T;
}
