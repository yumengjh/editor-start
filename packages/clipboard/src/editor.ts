/**
 * The parts of the editor that are used here. Only their shape matters, so
 * this package and the editor do not depend on each other.
 */
export interface Marks {
	bold?: true;
	italic?: true;
	underline?: true;
	strike?: true;
	code?: true;
	link?: string;
}
export interface Run {
	text: string;
	marks?: Marks;
}
export interface Block {
	id: string;
	type: string;
	props: Record<string, unknown>;
	content?: Run[];
}
export interface PastedData {
	html: string;
	text: string;
	files: readonly File[];
	getData(type: string): string;
}
export type Pasted =
	/** Editors before `plain` leave it out: one undo then takes back all. */
	{ blocks: Block[]; plain?: Block[] } | { text: string };
export interface PasteTools {
	createBlock(
		type: string,
		props?: Record<string, unknown>,
		content?: Run[],
	): Block;
	parseMarkdown(markdown: string): Block[];
	isMarkdown(text: string): boolean;
	toRuns(blocks: readonly Block[]): Run[];
	marksOf(style: string): Marks;
	/** Not in editors before formulas. */
	pieceOf?(element: Element): Run | null;
}
export interface CopiedData {
	text: string;
	html: string;
}
