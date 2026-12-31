/** Drawn as those of the editor: 24 wide, lines of 1.7 with round ends. */
const icon = (paths: string) =>
	`<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;

export const icons = {
	formula: icon(
		'<path d="M17.5 7.5V6A1.5 1.5 0 0 0 16 4.5H6.5l6.5 7.5-6.5 7.5H16a1.5 1.5 0 0 0 1.5-1.5v-1.5"/>',
	),
	/** In a text: a root, since a small x between lines is only a blot. */
	inline: icon(
		'<path d="M3.5 13h2.2l3.1 6 3.7-14h8"/><path d="m13.7 10.5 5.3 7M19 10.5l-5.3 7"/>',
	),
	/** From a line of its own into the text around it. */
	intoText: icon(
		'<path d="M4 4.5h16M4 19.5h16M4 12h2M18 12h2"/><path d="m9 8.5 6 7M15 8.5l-6 7"/>',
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
