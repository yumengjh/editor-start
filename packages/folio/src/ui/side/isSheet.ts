const matches = (query: string) => window.matchMedia(query).matches;

/** Where a side panel comes up from the bottom: a narrow window, or a phone on its side. */
export const isSheet = () =>
	matches("(max-width: 720px)") ||
	(matches("(pointer: coarse)") &&
		Math.min(window.screen.width, window.screen.height) <= 480);
