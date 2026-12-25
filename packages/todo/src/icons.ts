const icon = (body: string) =>
	`<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const icons = {
	calendar: icon(
		'<rect x="4" y="5" width="16" height="15" rx="3"/><path d="M4 9.800h16M8.5 3v3.500M15.5 3v3.500"/>',
	),
	/** At a time of that day. */
	bell: icon(
		'<path d="M6.500 16.500V11a5.500 5.500 0 0 1 11 0v5.500l1.300 1.300H5.200z"/><path d="M10.300 20.300h3.400M12 5.500V3.800"/>',
	),
	star: icon(
		'<path d="m12 3.800 2.500 5.100 5.600.8-4 4 .9 5.600-5-2.700-5 2.700.9-5.600-4-4 5.600-.8z"/>',
	),
	back: icon('<path d="m14.500 6-6 6 6 6"/>'),
	forward: icon('<path d="m9.500 6 6 6-6 6"/>'),
};
