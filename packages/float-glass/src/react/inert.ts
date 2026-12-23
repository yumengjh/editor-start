import { version } from "react";

const takesBoolean = Number.parseInt(version, 10) >= 19;

/** The `inert` attribute: React 18 passes on what it does not know as text. */
export const inert = (on: boolean) =>
	(takesBoolean ? { inert: on } : on ? { inert: "" } : {}) as {
		inert?: boolean;
	};
