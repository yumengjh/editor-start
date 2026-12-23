import { icons as app } from "./icons";

/**
 * The editor's icons that are drawn anew for this look, by the editor's names.
 * The rest of its set already is of the same family. The arrows of `Undo` or
 * the bars of `AlignLeft` need no second version.
 *
 * Frames are 17 wide with corners of 3.5, sheets of paper have corners of 2,
 * a plus is 12 long, and anything that saves or opens a file has the tray of
 * the share icon.
 */
export const editorIcons = {
	// Shared with the parts for apps.
	Back: app.back,
	ChevronRight: app.next,
	Close: app.close,
	More: app.more,
	Pen: app.edit,
	Pin: app.pin,
	Plus: app.plus,
	Restore: app.restore,
	Search: app.search,
	SelectAll: app.selectAll,
	Sliders: app.settings,
	Trash: app.trash,
	Upload: app.share,

	Download:
		'<path d="M12 3.8v10.7M8.2 11 12 14.8l3.8-3.8M8 9H7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2h-1"/>',
	/** Keeps a version: a bookmark, not a floppy disk. */
	Save: '<path d="M8 4h8a2 2 0 0 1 2 2v13.6a.5.5 0 0 1-.8.4L12 16l-5.2 4a.5.5 0 0 1-.8-.4V6a2 2 0 0 1 2-2z"/>',
	FilePlus:
		'<path d="M13.5 3.8h-6a2 2 0 0 0-2 2v12.4a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8.8zM13.5 3.8v5h5M12 11.7v5M9.5 14.2h5"/>',
	/** The panel at the side, and the island of tools at the bottom. */
	Outline:
		'<rect x="3.5" y="4.5" width="17" height="15" rx="3.5"/><path d="M9.7 4.5v15M6 8.3h1.2M6 11.2h1.2M6 14.1h1.2"/>',
	Toolbar:
		'<rect x="3.5" y="4.5" width="17" height="15" rx="3.5"/><path d="M8.5 15.6h7" stroke-width="2.2"/>',
	Split:
		'<rect x="3.5" y="4.5" width="17" height="15" rx="3.5"/><path d="M12 4.5v15"/>',
	Monitor:
		'<rect x="3.5" y="4.5" width="17" height="12" rx="3"/><path d="M8.8 20h6.4M12 16.5V20"/>',
	/** Without its frame, as dense as its neighbours in the switch. */
	Markdown:
		'<path d="M3.5 17V7l4.5 5.5L12.5 7v10M18 7v9.7M14.9 13.8l3.1 3.1 3.1-3.1"/>',
	/** A brush: the roller was all corners. */
	Painter:
		'<path d="m10.3 12.4 7-7.7a1.76 1.76 0 0 1 2.5 2.5l-7.7 7"/><path d="M8.9 12.5a3.3 3.3 0 0 1 3.3 3.3c0 2.5-2 4.2-4.7 4.2-1.5 0-2.9-.5-3.8-1.4 1.3-.4 1.9-1.3 1.9-2.8a3.3 3.3 0 0 1 3.3-3.3z"/>',
	Danger:
		'<path d="M9 3.8h6a2 2 0 0 1 1.4.6l3.2 3.2A2 2 0 0 1 20.2 9v6a2 2 0 0 1-.6 1.4l-3.2 3.2a2 2 0 0 1-1.4.6H9a2 2 0 0 1-1.4-.6l-3.2-3.2A2 2 0 0 1 3.8 15V9a2 2 0 0 1 .6-1.4l3.2-3.2A2 2 0 0 1 9 3.8zM12 8v4.5"/><circle cx="12" cy="15.9" r="1" fill="currentColor" stroke="none"/>',
	Info: '<circle cx="12" cy="12" r="8.3"/><path d="M12 11.3v4.7"/><circle cx="12" cy="8.2" r="1" fill="currentColor" stroke="none"/>',
	Warning:
		'<path d="M10.3 4.6 3.2 17a2 2 0 0 0 1.7 3h14.2a2 2 0 0 0 1.7-3L13.7 4.6a2 2 0 0 0-3.4 0zM12 9.3v4"/><circle cx="12" cy="16.5" r="1" fill="currentColor" stroke="none"/>',

	// Rows and columns of a table.
	RowAdd:
		'<rect x="4" y="4.5" width="16" height="8.5" rx="2.6"/><path d="M12 16v5M9.5 18.5h5"/>',
	ColAdd:
		'<rect x="4.5" y="4" width="8.5" height="16" rx="2.6"/><path d="M16 12h5M18.5 9.5v5"/>',
	RowAbove:
		'<rect x="4" y="11" width="16" height="8.5" rx="2.6"/><path d="M12 3v5M9.5 5.5h5"/>',
	RowBelow:
		'<rect x="4" y="4.5" width="16" height="8.5" rx="2.6"/><path d="M12 16v5M9.5 18.5h5"/>',
	ColLeft:
		'<rect x="11" y="4" width="8.5" height="16" rx="2.6"/><path d="M5.5 9.5v5M3 12h5"/>',
	ColRight:
		'<rect x="4.5" y="4" width="8.5" height="16" rx="2.6"/><path d="M18.5 9.5v5M16 12h5"/>',
	RowDelete:
		'<rect x="3.5" y="7.7" width="17" height="8.6" rx="2.6"/><path d="m10.3 10.3 3.4 3.4M13.7 10.3l-3.4 3.4"/>',
	ColDelete:
		'<rect x="7.7" y="3.5" width="8.6" height="17" rx="2.6"/><path d="m10.3 10.3 3.4 3.4M13.7 10.3l-3.4 3.4"/>',
} as const satisfies Record<string, string>;
