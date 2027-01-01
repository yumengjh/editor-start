/**
 * Room beside the text, in the editor itself: `editor.setRoom()`. For what a
 * plugin has there for as long as one writes, without being a panel, such as a
 * list of the headings.
 */

/** From the edges of the editor, px: the text begins and ends clear of them. */
export interface TextRoom {
	left?: number;
	right?: number;
}

export interface RoomState {
	/** How wide the editor is, without a panel that is docked beside the document. */
	width: number;
	/**
	 * There are cards to show beside the text, at its right: changes that somebody
	 * proposes, or what plugins say about places. They take 312px from the end of
	 * the text on, or go to the bottom.
	 */
	cards: boolean;
}

export interface RoomAPI {
	/**
	 * Keep room beside the text. It stays in the middle where that is enough,
	 * moves aside where it is not, and gets narrower last. Each `owner` (a
	 * plugin's name) says what it needs, and the most of it counts; null: nothing.
	 * Not in the split view, nor in a compact editor: these have none to give.
	 */
	setRoom(owner: string, room: TextRoom | null): void;
	/** What there is to share, now and whenever that changes; returns what ends it. */
	subscribeRoom(listener: (state: RoomState) => void): () => void;
}
