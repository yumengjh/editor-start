/** The paper: what a document says about it, and what that means. */
import type { PageSetup } from "./types";

/** In millimetres, upright. */
export const PAPERS = {
	A4: [210, 297],
	A5: [148, 210],
	B5: [176, 250],
	Letter: [215.9, 279.4],
} as const;
export type Paper = keyof typeof PAPERS;

/** Above and below, then left and right: what Word calls them. */
export const MARGINS = {
	normal: [25.4, 31.8],
	moderate: [25.4, 19.1],
	narrow: [12.7, 12.7],
} as const;
export type Margin = keyof typeof MARGINS;

export const FOOTERS = ["none", "plain", "word", "total"] as const;
export type Footer = (typeof FOOTERS)[number];

export interface Page {
	paper: Paper;
	margin: Margin;
	footer: Footer;
	width: number;
	height: number;
	top: number;
	side: number;
	landscape: boolean;
	header: boolean;
	frame: boolean;
}

const one = <T extends string>(all: readonly T[], value: unknown, or: T): T =>
	all.includes(value as T) ? (value as T) : or;

/** It comes from a file: anything that is not known is as if it was not there. */
export function pageOf(setup: PageSetup | undefined): Page {
	const paper = one(Object.keys(PAPERS) as Paper[], setup?.paper, "A4");
	const margin = one(Object.keys(MARGINS) as Margin[], setup?.margin, "normal");
	const [short, long] = PAPERS[paper];
	const [top, side] = MARGINS[margin];
	const landscape = setup?.landscape === true;
	return {
		paper,
		margin,
		footer: one(FOOTERS, setup?.footer, "plain"),
		width: landscape ? long : short,
		height: landscape ? short : long,
		top: landscape ? side : top,
		side: landscape ? top : side,
		landscape,
		header: setup?.header === true,
		frame: setup?.frame === true,
	};
}
