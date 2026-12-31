/** All of Mermaid. `whole`: once every kind of diagram is there. */
import {
	getRegisteredDiagramsMetadata,
	type PreloadRequest,
	preload,
	renderSync,
} from "mermaid";
import { type Engine, setEngine } from "./engine";

/** Those that a diagram can ask for by itself. */
const THEMES = [
	"default",
	"dark",
	"redux-color",
	"redux",
	"redux-dark",
	"redux-dark-color",
	"classic",
	"classic-dark",
	"forest",
	"neutral",
	"base",
	"neo",
	"neo-dark",
];

const wishes: PreloadRequest[] = [
	{ themes: THEMES },
	// One by one: among them is "error", which has nothing to load.
	...getRegisteredDiagramsMetadata().map(({ id }) => ({ types: [id] })),
];

export const whole = Promise.allSettled(
	wishes.map((wish) => preload(wish)),
).then(() => setEngine({ renderSync } as Engine));
