/**
 * The parts of the editor that are used here. Only their shape matters, so
 * this package and the editor do not depend on each other.
 */
export interface Editor {
	readonly root: HTMLElement | null;
}
