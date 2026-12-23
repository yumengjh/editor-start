import type { ShapeKind } from "../core/model";
import { shapePath } from "../core/shapes";

const icon = (body: string, size = 24) =>
	`<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const icons = {
	undo: icon(
		'<path d="M8.5 5 4.5 9l4 4"/><path d="M4.5 9H14a5.5 5.5 0 0 1 0 11h-3"/>',
	),
	redo: icon(
		'<path d="m15.5 5 4 4-4 4"/><path d="M19.5 9H10a5.5 5.5 0 0 0 0 11h3"/>',
	),
	more: icon(
		'<circle cx="12" cy="12" r="9"/><g fill="currentColor" stroke="none"><circle cx="8" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="16" cy="12" r="1.2"/></g>',
	),
	dots: icon(
		'<g fill="currentColor" stroke="none"><circle cx="6" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="18" cy="12" r="1.7"/></g>',
	),
	plus: icon('<path d="M12 6v12M6 12h12"/>', 20),
	minus: icon('<path d="M6 12h12"/>', 20),
	check: icon('<path d="m5.5 12.5 4.2 4.300L18.5 7.5" stroke-width="2.2"/>'),
	draw: icon(
		'<path d="M14.8 5.2 18.8 9.2 9 19l-5 1 1-5z"/><path d="m12.7 7.3 4 4"/><path d="M13.5 20c2-1.6 3.3.6 4.7.2.8-.2 1.3-.7 1.8-1.2"/>',
	),
	sticky: icon(
		'<path d="M5.5 4h13A1.5 1.5 0 0 1 20 5.500V14l-6 6H5.500A1.5 1.5 0 0 1 4 18.500v-13A1.5 1.5 0 0 1 5.5 4z"/><path d="M20 14h-4.500a1.5 1.5 0 0 0-1.5 1.500V20"/><path d="M8 8.500h8M8 12h4.5"/>',
	),
	shape: icon(
		'<rect x="3.5" y="3.5" width="11" height="11" rx="2"/><path d="M17.2 9.700a5.7 5.7 0 1 1-7.5 7.5"/>',
	),
	text: icon(
		'<path d="M4 7.500V6a2 2 0 0 1 2-2h1.500M16.5 4H18a2 2 0 0 1 2 2v1.500M20 16.500V18a2 2 0 0 1-2 2h-1.500M7.5 20H6a2 2 0 0 1-2-2v-1.5"/><path d="M8 9V8h8v1M12 8v8M10.5 16h3"/>',
	),
	image: icon(
		'<rect x="3" y="4.5" width="18" height="15" rx="3"/><circle cx="8.3" cy="9.5" r="1.6"/><path d="m3.5 17 4.3-4.200a1.5 1.5 0 0 1 2.1 0l2.6 2.6 2.3-2.200a1.5 1.5 0 0 1 2 0l4 3.7"/>',
	),
	duplicate: icon(
		'<rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2.5"/><path d="M15.5 5.500A2 2 0 0 0 13.5 4H6a2 2 0 0 0-2 2v7.500a2 2 0 0 0 1.5 2"/><path d="M14.2 11.700v5M11.7 14.200h5"/>',
	),
	trash: icon(
		'<path d="M4.5 6.500h15M9.5 6.500V5a1.2 1.2 0 0 1 1.2-1.200h2.600A1.2 1.2 0 0 1 14.5 5v1.500M6.3 6.500l.8 11.900A2 2 0 0 0 9.1 20.300h5.800a2 2 0 0 0 2-1.900l.8-11.900M10.2 10.200v6.300M13.8 10.200v6.3"/>',
	),
	type: icon(
		'<path d="M3.5 18 8 6.5 12.5 18M5 14.300h6"/><path d="M20.5 11.500V18M20.5 14.700a3 3 0 1 1-6 0 3 3 0 0 1 6 0z"/>',
	),
	line: icon('<path d="M5 19 19 5"/>'),
	stroke: icon(
		'<path d="M4 6.500h16" stroke-width="1.2"/><path d="M4 11.500h16" stroke-width="2.2"/><path d="M4 17.500h16" stroke-width="3.6"/>',
	),
	alignLeft: icon('<path d="M4 6.500h16M4 12h10M4 17.500h13"/>', 20),
	alignCenter: icon('<path d="M4 6.500h16M7 12h10M5.5 17.500h13"/>', 20),
	alignRight: icon('<path d="M4 6.500h16M10 12h10M7 17.500h13"/>', 20),
	bold: icon(
		'<path d="M7.5 5h5a3.5 3.5 0 0 1 0 7h-5zM7.5 12h6a3.5 3.5 0 0 1 0 7h-6z" stroke-width="2.2"/>',
		20,
	),
	solid: icon('<path d="M4 12h16" stroke-width="2"/>', 20),
	dashed: icon(
		'<path d="M4 12h3.500M10.3 12h3.500M16.6 12H20" stroke-width="2"/>',
		20,
	),
	straight: icon('<path d="M5 18 19 6"/>', 20),
	curved: icon('<path d="M4 18c8 0 8-12 16-12"/>', 20),
	arrowStart: icon('<path d="M20 12H4.500M10 6.5 4.5 12l5.5 5.5"/>', 20),
	arrowEnd: icon('<path d="M4 12h15.500M14 6.500l5.5 5.5-5.5 5.5"/>', 20),
	fit: icon(
		'<path d="M4 9V6a2 2 0 0 1 2-2h3M15 4h3a2 2 0 0 1 2 2v3M20 15v3a2 2 0 0 1-2 2h-3M9 20H6a2 2 0 0 1-2-2v-3"/><rect x="8.5" y="8.5" width="7" height="7" rx="1.2"/>',
		20,
	),
	export: icon(
		'<path d="M12 14.500V4M8.3 7.5 12 3.800l3.7 3.700M8 10.500H6.500a2 2 0 0 0-2 2V18a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-5.500a2 2 0 0 0-2-2H16"/>',
		20,
	),
	selectAll: icon(
		'<rect x="4" y="4" width="16" height="16" rx="3" stroke-dasharray="2.5 3"/><path d="m8.5 12.3 2.4 2.4 4.6-5"/>',
		20,
	),
	edit: icon('<path d="M14.8 5.2 18.8 9.2 9 19l-5 1 1-5z"/>', 20),
	copy: icon(
		'<rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2.5"/><path d="M15.5 5.500A2 2 0 0 0 13.5 4H6a2 2 0 0 0-2 2v7.500a2 2 0 0 0 1.5 2"/>',
		20,
	),
	cut: icon(
		'<circle cx="6.5" cy="17.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/><path d="M8 15.5 17 4M16 15.5 7 4"/>',
		20,
	),
	paste: icon(
		'<rect x="5" y="5" width="14" height="15.5" rx="2.5"/><path d="M9 6.500V5a1.5 1.5 0 0 1 1.5-1.500h3A1.5 1.5 0 0 1 15 5v1.500z"/>',
		20,
	),
	front: icon('<path d="M12 15V4.500M8 8.300l4-4 4 4M5 19.500h14"/>', 20),
	forward: icon('<path d="M12 18V6.500M8 10.300l4-4 4 4"/>', 20),
	backward: icon('<path d="M12 6v11.500M8 13.700l4 4 4-4"/>', 20),
	back: icon('<path d="M12 9v10.500M8 15.700l4 4 4-4M5 4.500h14"/>', 20),
	trashSmall: icon(
		'<path d="M4.5 6.500h15M9.5 6.500V5a1.2 1.2 0 0 1 1.2-1.200h2.600A1.2 1.2 0 0 1 14.5 5v1.500M6.3 6.500l.8 11.900A2 2 0 0 0 9.1 20.300h5.800a2 2 0 0 0 2-1.900l.8-11.9"/>',
		20,
	),
	board: icon(
		'<rect x="3" y="4.5" width="18" height="15" rx="3"/><path d="M7 15.500c1.5-5 3.2-6.5 4.2-5.7 1.3 1-1.3 4.2.3 4.9 1.7.7 2.3-3 5.5-3.2"/>',
	),
} as const;

/** A shape as a button icon. */
export function shapeIcon(kind: ShapeKind): string {
	const wide = ["rounded", "rect", "parallelogram", "arrow", "bubble", "cloud"];
	const w = wide.includes(kind) ? 28 : 25;
	const height = wide.includes(kind) ? 20 : 25;
	return `<svg width="34" height="34" viewBox="0 0 34 34" fill="currentColor" aria-hidden="true"><path transform="translate(${(34 - w) / 2} ${(34 - height) / 2})" d="${shapePath(kind, w, height)}"/></svg>`;
}

const lineIcon = (body: string) =>
	`<svg width="34" height="34" viewBox="0 0 34 34" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
export const lineIcons = {
	line: lineIcon('<path d="M6 28 28 6"/>'),
	lineArrow: lineIcon('<path d="M6 28 27 7M16 6.500h11.500V18"/>'),
	connector: lineIcon('<path d="M5 26c12 0 8-17 22-17M20.5 3 27.5 9l-7 6"/>'),
};

/**
 * The tools in the drawing tray, standing up like pens in a case. `--yb-tip`
 * is the color they draw with.
 */
const TIP = 'style="fill:var(--yb-tip)"';
const barrel = (x: number, y: number, w: number) =>
	`<path fill="#fbfbfd" d="M${x} ${y}h${w}v${96 - y}h${-w}z"/><path fill="#000" opacity=".05" d="M${x} ${y}h${w * 0.2}v${96 - y}h${-w * 0.2}z"/><path fill="#000" opacity=".1" d="M${x + w * 0.74} ${y}h${w * 0.26}v${96 - y}h${-w * 0.26}z"/><path fill="#fff" d="M${x + w * 0.26} ${y}h${w * 0.14}v${96 - y}h${-w * 0.14}z"/>`;
const tool = (body: string) =>
	`<svg width="36" height="96" viewBox="0 0 36 96" aria-hidden="true">${body}</svg>`;
const band = (x: number, w: number) =>
	`<path ${TIP} d="M${x} 44h${w}v7h${-w}z"/><path fill="#000" opacity=".12" d="M${x + w * 0.74} 44h${w * 0.26}v7h${-w * 0.26}z"/>`;

export const penArt = {
	pen: tool(
		`<path ${TIP} d="M18 3.500c.8 0 1.3.5 1.6 1.300L24 20H12l4.4-15.200c.3-.8.8-1.3 1.6-1.300z"/><path fill="#c7c7cc" d="M11.5 20h13l1.5 8H10z"/><path fill="#000" opacity=".12" d="M21 20h3.500l1.5 8h-4z"/>${barrel(9, 28, 18)}${band(9, 18)}`,
	),
	marker: tool(
		`<path ${TIP} d="M13 18v-8.500a2 2 0 0 1 1.1-1.800l6.8-3.300A1.5 1.5 0 0 1 23 5.700V18z"/><path fill="#d6d6db" d="M12 18h12l3.5 11h-19z"/><path fill="#000" opacity=".12" d="M20.5 18H24l3.5 11h-5.500z"/>${barrel(7.5, 29, 21)}${band(7.5, 21)}`,
	),
	pencil: tool(
		`<path fill="#efcf9f" d="M18 4 27 31H9z"/><path fill="#000" opacity=".08" d="M18 4 27 31h-6z"/><path ${TIP} d="M18 3.500c.6 0 1 .3 1.2.9l2.3 7.100h-7l2.3-7.100c.2-.6.6-.9 1.2-.9z"/>${barrel(9, 30, 18)}<path fill="#fbfbfd" d="M9 31q3-5 6 0 3-5 6 0 3-5 6 0v2H9z"/>${band(9, 18)}`,
	),
	eraser: tool(
		`<path fill="#ff9da6" d="M10 26V13a7 7 0 0 1 7-7h2a7 7 0 0 1 7 7v13z"/><path fill="#000" opacity=".08" d="M21.5 6.500A7 7 0 0 1 26 13v13h-4.500z"/><path fill="#c7c7cc" d="M9 25h18v7H9z"/><path fill="#000" opacity=".1" d="M9 27.500h18v1.500H9z"/>${barrel(9, 32, 18)}`,
	),
	lasso: tool(
		`<path fill="#8e8e93" d="M18 4c.7 0 1.2.4 1.5 1.200L24 20H12l4.5-14.800C16.8 4.4 17.3 4 18 4z"/><path fill="#c7c7cc" d="M11.5 20h13l1.5 8H10z"/>${barrel(9, 28, 18)}<ellipse cx="18" cy="46" rx="5.5" ry="7" fill="none" stroke="#007aff" stroke-width="1.7" stroke-dasharray="2.6 2.2"/>`,
	),
} as const;
