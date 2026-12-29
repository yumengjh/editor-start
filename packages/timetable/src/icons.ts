const icon = (body: string) =>
	`<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const icons = {
	table: icon(
		'<rect x="4" y="5" width="16" height="15" rx="3"/><path d="M4 10h16M8.5 3v3.5M15.5 3v3.5M9.5 10v10"/>',
	),
	back: icon('<path d="M14.5 5.5 8 12l6.5 6.5"/>'),
	next: icon('<path d="m9.5 5.5 6.5 6.5-6.5 6.5"/>'),
	down: icon('<path d="m6 9.5 6 6 6-6"/>'),
	plus: icon('<path d="M12 5v14M5 12h14"/>'),
	minus: icon('<path d="M5 12h14"/>'),
	/** Something is made of what one gives it. */
	spark: icon(
		'<path d="M11 4.5c.7 4 2.5 5.8 6.5 6.5-4 .7-5.8 2.5-6.5 6.5-.7-4-2.5-5.8-6.5-6.5 4-.7 5.8-2.5 6.5-6.5Z"/><path d="M18.5 15.5v4M16.5 17.5h4"/>',
	),
	more: icon(
		'<g fill="currentColor" stroke="none"><circle cx="6" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="18" cy="12" r="1.6"/></g>',
	),
};
