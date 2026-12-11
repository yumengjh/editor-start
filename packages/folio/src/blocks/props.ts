export const CALLOUT_VARIANTS = ["note", "tip", "warning", "danger"] as const;
export type CalloutVariant = (typeof CALLOUT_VARIANTS)[number];

export function headingLevel(value: unknown): number {
	return typeof value === "number" &&
		Number.isInteger(value) &&
		value >= 1 &&
		value <= 6
		? value
		: 1;
}

export function calloutVariant(value: unknown): CalloutVariant {
	return CALLOUT_VARIANTS.find((variant) => variant === value) ?? "note";
}

export type Align = "left" | "center" | "right" | null;

export function tableAlignment(value: unknown): Align {
	return value === "left" || value === "center" || value === "right"
		? value
		: null;
}
