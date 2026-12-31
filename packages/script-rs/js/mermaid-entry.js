/**
 * Mermaid for the scripts of the crates: `loadLibrary("mermaid")` leaves it as
 * `yueditorMermaid`. By then `ready` is kept: all kinds of diagrams are there.
 */
import { whole } from "../../mermaid/src/whole.ts";
import { currentEngine } from "../../mermaid/src/engine.ts";

export const renderSync = (text, options) =>
	currentEngine().renderSync(text, options);
export const ready = whole;
