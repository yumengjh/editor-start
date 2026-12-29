const icon = (body: string) =>
	`<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

const CLOUD =
	'<path d="M7.2 18.5a4.2 4.2 0 0 1-.6-8.35 5.6 5.6 0 0 1 10.9 1.1 3.7 3.7 0 0 1-.3 7.25"/>';
export const icons = {
	send: icon(`${CLOUD}<path d="M12 20v-7.5M9 15.2l3-3 3 3"/>`),
	back: icon(`${CLOUD}<path d="M12 12v7.7M9 17l3 3 3-3"/>`),
};
