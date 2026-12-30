const icon = (body: string) =>
	`<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const icons = {
	/** What a mark looks like in the text: a number, and a dashed line. */
	mark: icon(
		'<circle cx="12" cy="9.3" r="5.5"/><path d="m11 7.9 1.4-1v4.9M4.5 19.3h2.8M10.6 19.3h2.8M16.7 19.3h2.8"/>',
	),
	/** Words, and behind the caret those that could come next. */
	predict: icon(
		'<path d="M4 9h7M4 15h4.5"/><path d="M14 5.5v13M12.2 5.5h3.6M12.2 18.5h3.6"/><path d="M18.5 9h.01M21 9h.01M18.5 15h.01" stroke-width="2.4"/>',
	),
	/** All marks, one below the other. */
	list: icon(
		'<circle cx="6" cy="7" r="1.6"/><circle cx="6" cy="12" r="1.6"/><circle cx="6" cy="17" r="1.6"/><path d="M11 7h8.5M11 12h8.5M11 17h8.5"/>',
	),
	less: icon('<path d="M6.5 12h11"/>'),
	more: icon('<path d="M12 6.5v11M6.5 12h11"/>'),
	trash: icon(
		'<path d="M4.5 6.5h15M9.5 6.5V5a1.2 1.2 0 0 1 1.2-1.2h2.6A1.2 1.2 0 0 1 14.5 5v1.5M6.3 6.5l.8 11.9a2 2 0 0 0 2 1.9h5.8a2 2 0 0 0 2-1.9l.8-11.9M10.2 10.2v6.3M13.8 10.2v6.3"/>',
	),
	collapse: icon('<path d="m6.5 14.5 5.5-5.5 5.5 5.5"/>'),
	undo: icon(
		'<path d="M8.5 5 4.5 9l4 4"/><path d="M4.5 9H14a5.5 5.5 0 0 1 0 11h-3"/>',
	),
	next: icon('<path d="m9.5 6 6 6-6 6"/>'),
	/** A star that sparkles: who one talks to is no person. */
	chat: icon(
		'<path d="M10.4 4.8c.9 5.9 2.7 7.7 8.6 8.6-5.9.9-7.7 2.7-8.6 8.6-.9-5.9-2.7-7.7-8.6-8.6 5.9-.9 7.7-2.7 8.6-8.6z"/><path d="M18.9 1.7c.4 2.4 1.1 3.1 3.5 3.5-2.4.4-3.1 1.1-3.5 3.5-.4-2.4-1.1-3.1-3.5-3.5 2.4-.4 3.1-1.1 3.5-3.5z" fill="currentColor" stroke="none"/>',
	),
	back: icon('<path d="m14.5 6-6 6 6 6"/>'),
	down: icon('<path d="M12 5.5v13M6.5 13l5.5 5.5 5.5-5.5"/>'),
	unfold: icon('<path d="m8 10 4 4 4-4"/>'),
	close: icon('<path d="m7 7 10 10M17 7 7 17"/>'),
	check: icon('<path d="m5.5 12.5 4.2 4.3L18.5 7.5" stroke-width="2.2"/>'),
	send: icon('<path d="M12 18.5v-13M6.5 11 12 5.5l5.5 5.5"/>'),
	stop: icon(
		'<rect x="7.5" y="7.5" width="9" height="9" rx="2" fill="currentColor" stroke="none"/>',
	),
	copy: icon(
		'<rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2.5"/><path d="M15.5 5.5A2 2 0 0 0 13.5 4H6a2 2 0 0 0-2 2v7.5a2 2 0 0 0 1.5 2"/>',
	),
	/** Below the lines that are there. */
	insert: icon(
		'<path d="M5 5.5h14M5 10h8M12 13v6.5M8.8 16.3l3.2 3.2 3.2-3.2"/>',
	),
	history: icon(
		'<path d="M4.5 12a7.5 7.5 0 1 0 2.4-5.5L4.5 8.7"/><path d="M4.5 4.7v4h4M12 8v4.2l2.8 1.7"/>',
	),
	/** The same again, another way: two paths out of one. */
	fork: icon(
		'<circle cx="7" cy="5.5" r="2.2"/><circle cx="7" cy="18.5" r="2.2"/><circle cx="17" cy="8.5" r="2.2"/><path d="M7 7.7v8.6M17 10.7c0 3.6-4.5 3-8 5.4"/>',
	),
	/** Round and round until it is right. */
	persist: icon(
		'<path d="M4.6 10.4a7.6 7.6 0 0 1 13.2-3.6l1.7 1.9M19.4 13.6a7.6 7.6 0 0 1-13.2 3.6l-1.7-1.9"/><path d="M19.5 4.7v4h-4M4.5 19.3v-4h4"/><path d="m9.6 12.2 1.8 1.8 3.2-3.6"/>',
	),
	read: icon(
		'<path d="M12 7c-1.8-1.3-4.3-1.8-7.5-1.7v12.2c3.2-.1 5.7.4 7.5 1.7 1.8-1.3 4.3-1.8 7.5-1.7V5.3C16.3 5.2 13.8 5.7 12 7zM12 7v12"/>',
	),
	find: icon('<circle cx="11" cy="11" r="6"/><path d="m15.5 15.5 4 4"/>'),
	web: icon(
		'<circle cx="12" cy="12" r="7.8"/><path d="M4.5 12h15M12 4.2c2.2 2.2 3.2 4.9 3.2 7.8s-1 5.6-3.2 7.8c-2.2-2.2-3.2-4.9-3.2-7.8s1-5.6 3.2-7.8z"/>',
	),
	memory: icon('<path d="M7 4.5h10v15l-5-3.7-5 3.7z"/>'),
	ask: icon(
		'<path d="M9 9.2a3 3 0 1 1 4.6 2.5c-1 .7-1.6 1.3-1.6 2.5M12 17.7v.1"/>',
	),
	paint: icon(
		'<rect x="4" y="5" width="16" height="14" rx="2.5"/><circle cx="9" cy="10" r="1.5"/><path d="m5 17 4.5-4 3 2.5 3-3 4 3.5"/>',
	),
	tool: icon(
		'<path d="M14.5 6.2a4 4 0 0 0-5 5L4.7 16a2.3 2.3 0 0 0 3.3 3.3l4.8-4.8a4 4 0 0 0 5-5L15.3 12 12 8.7z"/>',
	),
	another: icon(
		'<path d="M19.5 12a7.5 7.5 0 1 1-2.4-5.5l2.4 2.2"/><path d="M19.5 4.7v4h-4"/>',
	),
	newChat: icon(
		'<path d="M12.5 5H7a2.5 2.5 0 0 0-2.5 2.5V17A2.5 2.5 0 0 0 7 19.5h9.5A2.5 2.5 0 0 0 19 17v-5.5"/><path d="m18 4.2 1.8 1.8-7.3 7.3-2.5.7.7-2.5z"/>',
	),
	settings: icon(
		'<path d="M4.5 8h7.2M16.3 8h3.2M4.5 16h3.2M12.3 16h7.2"/><circle cx="14" cy="8" r="2.3"/><circle cx="10" cy="16" r="2.3"/>',
	),
	edit: icon('<path d="M14.8 5.2 18.8 9.2 9 19l-5 1 1-5z"/>'),
	show: icon(
		'<path d="M3.5 12S6.5 6.5 12 6.5 20.5 12 20.5 12 17.5 17.5 12 17.5 3.5 12 3.5 12z"/><circle cx="12" cy="12" r="2.5"/>',
	),
	hide: icon(
		'<path d="M9.7 6.8A8.3 8.3 0 0 1 12 6.5c5.5 0 8.5 5.5 8.5 5.5a14 14 0 0 1-2.3 2.9M6.3 8.4A14 14 0 0 0 3.5 12s3 5.5 8.5 5.5a8.3 8.3 0 0 0 3.3-.7M4.5 4.5l15 15"/>',
	),
};
