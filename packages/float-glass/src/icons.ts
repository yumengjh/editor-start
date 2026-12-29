/**
 * The icons of docs/design/float-glass-ui.md, as the inside of an SVG with
 * `viewBox="0 0 24 24"`, stroked 1.7 wide with round ends.
 */
export const icons = {
	back: '<path d="M14.5 5.5 8 12l6.5 6.5"/>',
	next: '<path d="m9.5 6 6 6-6 6"/>',
	/** For a round button: no circle of its own. */
	more: '<circle cx="5.6" cy="12" r="1.75" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.75" fill="currentColor" stroke="none"/><circle cx="18.4" cy="12" r="1.75" fill="currentColor" stroke="none"/>',
	plus: '<path d="M12 6v12M6 12h12"/>',
	minus: '<path d="M6 12h12"/>',
	check: '<path d="m5.5 12.5 4.2 4.3L18.5 7.5" stroke-width="2.2"/>',
	/** Change this one. */
	edit: '<path d="M14.8 5.2 18.8 9.2 9 19l-5 1 1-5z"/>',
	/** Write a new one. */
	write:
		'<path d="M12 4.5H7.5a3 3 0 0 0-3 3v9a3 3 0 0 0 3 3h9a3 3 0 0 0 3-3V12"/><path d="m9.8 14.2.6-2.9 7.7-7.7a1.63 1.63 0 0 1 2.3 2.3l-7.7 7.7z"/>',
	settings:
		'<path d="M4 8h7.5M16.5 8H20M4 16h3.5M12.5 16H20"/><circle cx="14" cy="8" r="2.5"/><circle cx="10" cy="16" r="2.5"/>',
	stack:
		'<rect x="4" y="9.5" width="16" height="10.5" rx="3"/><path d="M5.8 6.6h12.4M8 3.8h8"/>',
	move: '<path d="M4 8a2 2 0 0 1 2-2h3l2 2h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><path d="M9 13.5h5.5M12.3 11.3l2.2 2.2-2.2 2.2"/>',
	close: '<path d="m6.5 6.5 11 11M17.5 6.5l-11 11"/>',
	search: '<circle cx="10.8" cy="10.8" r="6.3"/><path d="m15.5 15.5 4.3 4.3"/>',
	selectAll:
		'<rect x="4" y="4" width="16" height="16" rx="3.5" stroke-dasharray="3.2 2.6"/><path d="M8.5 9h7M8.5 12h7M8.5 15h7"/>',
	pin: '<path d="M12 15v5.5M8.3 3.8h7.4M9.4 3.8v5.4L6.9 12.4a1.6 1.6 0 0 0 1.3 2.6h7.6a1.6 1.6 0 0 0 1.3-2.6l-2.5-3.2V3.8"/>',
	unpin:
		'<path d="M12 15v5.5M8.6 3.8h7.1M14.6 3.8v5.4l2.5 3.2a1.6 1.6 0 0 1 .2 1.6M9.4 8.6v.6l-2.5 3.2A1.6 1.6 0 0 0 8.2 15h7.3M4.5 4.5l15 15"/>',
	/** With other devices. Two arrows: one alone is "restore". */
	sync: '<path d="M19.6 10.4A8 8 0 0 0 5.4 7.5"/><path d="M4.9 3.6v4.3h4.3"/><path d="M4.4 13.6a8 8 0 0 0 14.2 2.9"/><path d="M19.1 20.4v-4.3h-4.3"/>',
	copy: '<rect x="8.5" y="8.5" width="11.5" height="11.5" rx="3"/><path d="M15.5 5.7A2 2 0 0 0 13.5 4H7a3 3 0 0 0-3 3v6.5a2 2 0 0 0 1.7 2"/>',
	/** Earlier versions; going back to one is "restore". */
	history:
		'<path d="M4.3 5v4.6h4.6"/><path d="M4.8 9.6A8 8 0 1 1 4 13"/><path d="M12 8.2V12l2.8 1.9"/>',
	/** One paragraph, the others fade. */
	focus:
		'<path d="M4 9V6.5a2.5 2.5 0 0 1 2.5-2.5H9M15 4h2.5A2.5 2.5 0 0 1 20 6.5V9M20 15v2.5a2.5 2.5 0 0 1-2.5 2.5H15M9 20H6.5A2.5 2.5 0 0 1 4 17.5V15"/><path d="M8.5 12h7"/>',
	keyboard:
		'<rect x="3" y="6" width="18" height="12.5" rx="3"/><path d="M7 10.2h.01M10.3 10.2h.01M13.7 10.2h.01M17 10.2h.01M8.5 14.5h7"/>',
	/** Bring files in; the other way is "share". */
	import:
		'<path d="M12 3.8v10.7M8.2 11 12 14.8 15.8 11"/><path d="M8 9.5H7a2 2 0 0 0-2 2V18a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6.5a2 2 0 0 0-2-2h-1"/>',
	/** To read only. */
	read: '<path d="M3 12c1.9-3.8 5.1-5.8 9-5.8s7.1 2 9 5.8c-1.9 3.8-5.1 5.8-9 5.8S4.9 15.8 3 12z"/><circle cx="12" cy="12" r="2.6"/>',
	restore: '<path d="M4.3 5v4.6h4.6"/><path d="M4.8 9.6A8 8 0 1 1 4 13"/>',
	share:
		'<path d="M12 14.5V3.8M8.2 7.3 12 3.5l3.8 3.8M8 10.5H7a2 2 0 0 0-2 2V18a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5.5a2 2 0 0 0-2-2h-1"/>',
	file: '<path d="M13.5 3.8H7.5a2 2 0 0 0-2 2v12.4a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8.8zM13.5 3.8v5h5M9 13.2h6M9 16.5h4"/>',
	grid: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.8"/>',
	/** The headings of a text. */
	outline: '<path d="M4.5 6.5h15M8.5 12h11M12.5 17.5h7"/>',
	/** Put the lists beside the page away, or back. */
	sidebar:
		'<rect x="3.5" y="5" width="17" height="14" rx="3.2"/><path d="M9.5 5v14"/>',
	list: '<path d="M9 6.5h11M9 12h11M9 17.5h11M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01"/>',
	calendar:
		'<path d="M4 10h16M8 3.5v3M16 3.5v3M6 5h12a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z"/>',
	/** An assistant does it. */
	spark:
		'<path d="M11 4.5c.7 4 2.5 5.8 6.5 6.5-4 .7-5.8 2.5-6.5 6.5-.7-4-2.5-5.8-6.5-6.5 4-.7 5.8-2.5 6.5-6.5Z"/><path d="M18.5 15.5v4M16.5 17.5h4"/>',
	/** At a time that was chosen. */
	bell: '<path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.3 1.3H5.2z"/><path d="M10.3 20.3h3.4M12 5.5V3.8"/>',
	select:
		'<circle cx="12" cy="12" r="8.3"/><path d="m8.5 12.3 2.5 2.5 4.6-5.3"/>',
	image:
		'<rect x="4" y="5" width="16" height="14" rx="3"/><circle cx="9" cy="10" r="1.5"/><path d="m5 17 4.4-3.8 2.6 2 3.6-3.6 4.2 4"/>',
	scribble:
		'<path d="M4 15.5c3-9 7.5-11 8.5-8.5S7 17 9.5 18.5s6-9.5 8-8-3 7 2.5 6.5"/>',
	clip: '<path d="m19 11.5-7.300 7.300a4.5 4.5 0 0 1-6.400-6.400l7.600-7.600a3 3 0 0 1 4.300 4.300l-7.5 7.5a1.5 1.5 0 0 1-2.200-2.200l6.800-6.700"/>',
	up: '<path d="M12 19V5.5M6.5 11 12 5.5l5.5 5.5"/>',
	down: '<path d="M12 5v13.5M6.5 13l5.5 5.5 5.5-5.5"/>',
	trash:
		'<path d="M4.5 6.5h15M9.5 6.5V5a1.2 1.2 0 0 1 1.2-1.2h2.6A1.2 1.2 0 0 1 14.5 5v1.5M6.3 6.5l.8 11.9a2 2 0 0 0 2 1.9h5.8a2 2 0 0 0 2-1.9l.8-11.9M10.2 10.2v6.3M13.8 10.2v6.3"/>',
} as const satisfies Record<string, string>;

export type IconName = keyof typeof icons;

/** A whole icon as markup, for pages without React. Colored by `color`. */
export const iconSvg = (name: IconName, size = 24) =>
	`<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`;
