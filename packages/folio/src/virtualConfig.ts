/**
 * Settings of the three "render only what is near the viewport" switches
 * (`virtualize`, `virtualSource`, `virtualPreview`) and of the read-only
 * renderer. Pure: no React, no DOM.
 */

/** When to download a part's code before it is needed. */
export type PreloadTiming =
	/** Once the document is longer than `preloadAfter`, when the browser is idle. */
	| "idle"
	/** When the pointer is on (or focus is in) the mode button that opens it. */
	| "hover"
	/** Only when it renders. */
	| false;

/** Fine-tuning of a virtualization switch; every field is optional. */
export interface VirtualOptions {
	/** Turn on above this many blocks. */
	after?: number;
	/** When to download the code ahead of time. */
	preload?: PreloadTiming;
	/**
	 * With `preload: "idle"`: download above this many blocks. Default: the
	 * same lead before `after` as the built-in values (`virtualize` 100
	 * blocks before, the others at `after`).
	 */
	preloadAfter?: number;
	/**
	 * Height rendered beyond the viewport, in viewport heights. Default
	 * `{ before: 1, after: 2 }`. Ignored by `virtualSource` (CodeMirror keeps
	 * its own margin).
	 */
	overscan?: { before?: number; after?: number };
}

/**
 * `true` always on, `false` never (its code is not downloaded either),
 * `"auto"` above the default threshold, an object: "auto" with these settings.
 */
export type VirtualSwitch = boolean | "auto" | VirtualOptions;

/** A switch with every default filled in. */
export interface ResolvedVirtual {
	mode: "on" | "off" | "auto";
	after: number;
	preload: PreloadTiming;
	preloadAfter: number;
	overscan: { before: number; after: number };
}

export type VirtualDefaults = Omit<ResolvedVirtual, "mode">;

export const VIRTUALIZE_DEFAULTS: VirtualDefaults = {
	after: 300,
	preload: "idle",
	preloadAfter: 200,
	overscan: { before: 1, after: 2 },
};

export const VIRTUAL_SOURCE_DEFAULTS: VirtualDefaults = {
	after: 1000,
	preload: "hover",
	preloadAfter: 1000,
	overscan: { before: 1, after: 2 },
};

export const VIRTUAL_PREVIEW_DEFAULTS: VirtualDefaults = {
	after: 300,
	preload: "idle",
	preloadAfter: 300,
	overscan: { before: 1, after: 2 },
};

const count = (value: unknown, fallback: number) =>
	typeof value === "number" && Number.isFinite(value) && value >= 0
		? Math.floor(value)
		: fallback;

const screens = (value: unknown, fallback: number) =>
	typeof value === "number" && Number.isFinite(value) && value >= 0
		? Math.min(value, 20)
		: fallback;

/**
 * Fill in a switch. `fallback` is what a left-out option means (compact
 * editors pass `false`). Invalid numbers fall back to the defaults.
 */
export function resolveVirtual(
	value: VirtualSwitch | undefined,
	defaults: VirtualDefaults,
	fallback: boolean | "auto" = "auto",
): ResolvedVirtual {
	const chosen = value ?? fallback;
	const settings: VirtualOptions = typeof chosen === "object" ? chosen : {};
	const mode =
		chosen === true ? "on" : chosen === false ? "off" : ("auto" as const);
	const after = count(settings.after, defaults.after);
	const preload =
		settings.preload === "idle" ||
		settings.preload === "hover" ||
		settings.preload === false
			? settings.preload
			: defaults.preload;
	return {
		mode,
		after,
		preload,
		preloadAfter: count(
			settings.preloadAfter,
			// A moved threshold moves the default preload with it, keeping
			// the same lead (virtualize: 100 blocks before it turns on).
			Math.max(0, after - (defaults.after - defaults.preloadAfter)),
		),
		overscan: {
			before: screens(settings.overscan?.before, defaults.overscan.before),
			after: screens(settings.overscan?.after, defaults.overscan.after),
		},
	};
}

/** Whether a document of `blocks` blocks renders virtually. */
export function isVirtual(config: ResolvedVirtual, blocks: number): boolean {
	return (
		config.mode === "on" || (config.mode === "auto" && blocks > config.after)
	);
}

/** Whether to download the code now, without waiting for a hover or a render. */
export function preloadsNow(config: ResolvedVirtual, blocks: number): boolean {
	if (config.mode === "off" || config.preload !== "idle") return false;
	return config.mode === "on" || blocks > config.preloadAfter;
}

/** Whether a hover on the mode button should download the code. */
export function preloadsOnHover(
	config: ResolvedVirtual,
	blocks: number,
): boolean {
	return config.preload !== false && isVirtual(config, blocks);
}

/** A stable key for memoizing options passed inline. */
export function virtualKey(value: VirtualSwitch | undefined): string {
	return typeof value === "object" ? JSON.stringify(value) : String(value);
}
