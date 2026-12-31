/** Drawn as those of the editor: 24 wide, lines of 1.7 with round ends. */
const icon = (paths: string) =>
	`<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;

export const icons = {
	diagram: icon(
		'<rect x="3.5" y="4" width="9" height="6.5" rx="2"/><rect x="11.5" y="13.5" width="9" height="6.5" rx="2"/><path d="M7 10.5V14a2.7 2.7 0 0 0 2.7 2.7h1.8"/>',
	),
	edit: icon(
		'<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
	),
	wrong: icon(
		'<path d="M10.3 4.2 2.8 17.5a2 2 0 0 0 1.7 3h15a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0z"/><path d="M12 9.5v4"/><circle cx="12" cy="16.8" r="1" fill="currentColor" stroke="none"/>',
	),
	copy: icon(
		'<rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2.5"/><path d="M15.5 5.5a2 2 0 0 0-2-1.5H6a2 2 0 0 0-2 2v7.5a2 2 0 0 0 1.5 2"/>',
	),
	check: icon('<path d="m5 12.5 4.5 4.5L19 7.5"/>'),
};
