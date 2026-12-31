/** Mermaid for browsers: only once there is a diagram, and of it only that kind. */
import { CONFIG, draw, setEngine } from "./engine";
import { bare } from "./format";

const loading = new Map<string, Promise<void>>();

async function fetchFor(code: string) {
	const { prepare, renderSync } = await import("mermaid");
	setEngine({ renderSync } as Parameters<typeof setEngine>[0]);
	// What is wrong with the source is said when it is drawn.
	await prepare(code, { config: CONFIG } as object).catch(() => {});
	if (!draw(code)) throw new Error("Mermaid could not be loaded");
}

/** Undefined: it can be drawn already. */
export function loadFor(source: string): Promise<void> | undefined {
	const code = bare(source);
	if (!code || draw(code)) return undefined;
	const known = loading.get(code);
	if (known) return known;
	const made = fetchFor(code).finally(() => loading.delete(code));
	loading.set(code, made);
	return made;
}
