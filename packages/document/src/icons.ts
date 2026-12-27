const icon = (body: string) =>
	`<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const icons = {
	style: icon(
		'<path d="M3.500 18 8.300 6l4.800 12M5.200 14h6.200"/><path d="M16 9h4.500M16 13.500h4.500M16 18h4.500"/>',
	),
	/** Two sliders: how something looks can be set. */
	adjust: icon(
		'<path d="M4 8h8.500M17.500 8H20M4 16h2.500M11.500 16H20"/><circle cx="15" cy="8" r="2.500"/><circle cx="9" cy="16" r="2.500"/>',
	),
	document: icon(
		'<path d="M7.500 3.800h6l4.700 4.700v9.700a2 2 0 0 1-2 2H7.500a2 2 0 0 1-2-2V5.800a2 2 0 0 1 2-2z"/><path d="M13.300 4v4.700H18M8.800 13h6.400M8.800 16.500h4"/>',
	),
	reference: icon(
		'<path d="M10 7H7a2.500 2.500 0 0 0-2.500 2.500V17A2.500 2.500 0 0 0 7 19.500h7.500A2.500 2.500 0 0 0 17 17v-3"/><path d="M11.500 13c.3-4.300 2.800-6.300 8-6.300M16.500 3.700l3 3-3 3"/>',
	),
	caption: icon(
		'<rect x="4" y="4.500" width="16" height="10.500" rx="2.500"/><path d="M7.500 19h9"/>',
	),
	toc: icon(
		'<path d="M4 6.500h10M7 12h7M7 17.500h7M18.500 6.500H20M18.500 12H20M18.500 17.500H20"/>',
	),
	pageBreak: icon(
		'<path d="M6 4v4.500h12V4M6 20v-4.500h12V20M3.500 12h1.800M8.300 12h2.200M13.500 12h2.200M18.700 12h1.800"/>',
	),
	word: icon(
		'<path d="M7.500 3.800h6l4.700 4.700v9.700a2 2 0 0 1-2 2H7.500a2 2 0 0 1-2-2V5.800a2 2 0 0 1 2-2z"/><path d="m8.300 11.500 1.700 5.500 1.850-4.700L13.700 17l1.700-5.500"/>',
	),
	openWord: icon(
		'<path d="M18.200 11V8.500L13.500 3.800h-6a2 2 0 0 0-2 2v12.400a2 2 0 0 0 2 2H11"/><path d="M13.500 3.800v4.700h4.700M19.500 17.200h-6M16 14.500l-2.700 2.700L16 19.900"/>',
	),
	print: icon(
		'<path d="M7.500 9V4.500h9V9M7.500 16.500H6a2 2 0 0 1-2-2V11a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v3.500a2 2 0 0 1-2 2h-1.500"/><path d="M7.500 13.500h9v6h-9z"/>',
	),
	cover: icon(
		'<rect x="5.500" y="3.500" width="13" height="17" rx="2"/><path d="M8.800 8.500h6.400M10.300 11.500h3.400M9.500 17h5"/>',
	),
	left: icon('<path d="M4.500 6.500h15M4.500 12h9M4.500 17.500h12"/>'),
	center: icon('<path d="M4.500 6.500h15M7.500 12h9M6 17.500h12"/>'),
	right: icon('<path d="M4.500 6.500h15M10.500 12h9M7.500 17.500h12"/>'),
	justify: icon('<path d="M4.500 6.500h15M4.500 12h15M4.500 17.500h15"/>'),
	next: icon('<path d="m9.500 6 6 6-6 6"/>'),
	back: icon('<path d="m14.500 6-6 6 6 6"/>'),
	reset: icon(
		'<path d="M5.200 9.500A7.300 7.300 0 1 1 4.800 13.500"/><path d="M4.500 5v4.700h4.700"/>',
	),
	bulleted: icon(
		'<path d="M9.500 6.500H20M9.500 12H20M9.500 17.500H20"/><path d="M4.800 6.500h.01M4.800 12h.01M4.800 17.500h.01" stroke-width="2.800"/>',
	),
	numbered: icon(
		'<path d="M10.500 6.500H20M10.500 12H20M10.500 17.500H20"/><path d="M4.300 5.200 5.800 4.300V9M4 14.600c.2-1.500 2.800-1.400 2.700.1-.1 1.200-1.700 1.900-2.700 3.300h2.900" stroke-width="1.400"/>',
	),
	todo: icon(
		'<rect x="4.500" y="4.500" width="15" height="15" rx="4"/><path d="m8.700 12.200 2.300 2.300 4.400-4.700"/>',
	),
	quote: icon('<path d="M5 5.500v13M9.500 7H20M9.500 12H20M9.500 17h6.500"/>'),
	callout: icon(
		'<circle cx="12" cy="12" r="8"/><path d="M12 11.200v4.600"/><path d="M12 8.200h.01" stroke-width="2.200"/>',
	),
	code: icon(
		'<path d="m8.500 7.500-4.500 4.500 4.500 4.500M15.500 7.500 20 12l-4.500 4.500"/>',
	),
};
