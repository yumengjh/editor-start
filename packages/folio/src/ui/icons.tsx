import {
	createContext,
	type ReactNode,
	type SVGProps,
	useContext,
} from "react";
import type { VersionIcons } from "./versions/icons";

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

/** The skin's own drawings, by icon name (see skin.ts). */
export const SkinIcons = createContext<
	Readonly<Record<string, string | undefined>> | undefined
>(undefined);

export function make(paths: ReactNode, name: string, stroke = 1.7) {
	function Icon({ size = 16, ...rest }: IconProps) {
		const drawn = useContext(SkinIcons)?.[name];
		return (
			<svg
				key={drawn === undefined ? "own" : "skin"}
				width={size}
				height={size}
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				strokeWidth={stroke}
				strokeLinecap="round"
				strokeLinejoin="round"
				aria-hidden="true"
				focusable="false"
				{...(drawn === undefined
					? { children: paths }
					: { dangerouslySetInnerHTML: { __html: drawn } })}
				{...rest}
			/>
		);
	}
	Icon.displayName = `Icon${name}`;
	return Icon;
}

export type IconComponent = ReturnType<typeof make>;

export const Icons = {
	Text: make(<path d="M6 5.5h12M12 5.5V19" />, "Text"),
	H1: make(
		<>
			<path d="M4 6v12M12 6v12M4 12h8" />
			<path d="M17 10l2.5-2V18" />
		</>,
		"H1",
	),
	H2: make(
		<>
			<path d="M4 6v12M12 6v12M4 12h8" />
			<path d="M16 10a2.2 2.2 0 0 1 4.3.6c0 1.6-4.3 4.2-4.3 7.4h4.5" />
		</>,
		"H2",
	),
	H3: make(
		<>
			<path d="M4 6v12M12 6v12M4 12h8" />
			<path d="M16 8.5h4l-2.2 3a2.3 2.3 0 1 1-2 3.6" />
		</>,
		"H3",
	),
	Bullet: make(
		<>
			<path d="M9.5 6h10M9.5 12h10M9.5 18h10" />
			<circle cx="5" cy="6" r="1.25" fill="currentColor" stroke="none" />
			<circle cx="5" cy="12" r="1.25" fill="currentColor" stroke="none" />
			<circle cx="5" cy="18" r="1.25" fill="currentColor" stroke="none" />
		</>,
		"Bullet",
	),
	Numbered: make(
		<>
			<path d="M10 6h9.5M10 12h9.5M10 18h9.5" />
			<path d="M4.2 5.2 5.5 4.5v4.5" strokeWidth={1.3} />
			<path
				d="M4.1 13.8a1.3 1.3 0 0 1 2.5.5c0 .9-2.5 1.8-2.5 3.2h2.6"
				strokeWidth={1.3}
			/>
		</>,
		"Numbered",
	),
	Todo: make(
		<>
			<rect x="4" y="4" width="16" height="16" rx="4.5" />
			<path d="m8.3 12.3 2.6 2.6 4.8-5.3" />
		</>,
		"Todo",
	),
	Quote: make(
		<>
			<path d="M4.5 5v14M9 7h11M9 12h11M9 17h6.5" />
		</>,
		"Quote",
	),
	Code: make(
		<>
			<rect x="3" y="4.5" width="18" height="15" rx="3" />
			<path d="m9.7 9.2-2.8 2.8 2.8 2.8M14.3 9.200l2.8 2.8-2.8 2.8" />
		</>,
		"Code",
	),
	CodeInline: make(
		<path d="M9 7.5 4.5 12 9 16.5M15 7.5l4.5 4.5-4.5 4.5" />,
		"CodeInline",
	),
	Divider: make(
		<>
			<rect x="6" y="3.5" width="12" height="4.7" rx="1.6" />
			<path d="M3.5 12h17" />
			<rect x="6" y="15.8" width="12" height="4.7" rx="1.6" />
		</>,
		"Divider",
	),
	Image: make(
		<>
			<rect x="3" y="4.5" width="18" height="15" rx="3" />
			<circle cx="8.3" cy="9.5" r="1.6" />
			<path d="m3.5 17 4.3-4.2a1.5 1.5 0 0 1 2.1 0l2.6 2.6 2.3-2.2a1.5 1.5 0 0 1 2 0l4 3.7" />
		</>,
		"Image",
	),
	Paperclip: make(
		<path d="M20 11.5 12 19.4a5 5 0 0 1-7-7l8.3-8.3a3.3 3.3 0 0 1 4.7 4.7l-8.3 8.2a1.7 1.7 0 0 1-2.4-2.4l7.6-7.5" />,
		"Paperclip",
	),
	Smile: make(
		<>
			<circle cx="12" cy="12" r="8.5" />
			<path d="M8.5 14a4.2 4.2 0 0 0 7 0" />
			<circle cx="9" cy="9.8" r="1" fill="currentColor" stroke="none" />
			<circle cx="15" cy="9.8" r="1" fill="currentColor" stroke="none" />
		</>,
		"Smile",
	),
	Sticker: make(
		<path d="M12.5 3.8H7.8a4 4 0 0 0-4 4v8.4a4 4 0 0 0 4 4h8.4a4 4 0 0 0 4-4v-4.7M20.2 11.5l-7.7-7.7v3.7a4 4 0 0 0 4 4Z" />,
		"Sticker",
	),
	StickerLine: make(
		<>
			<path d="M4 4.5h16M4 19.5h16" />
			<rect x="7" y="8" width="10" height="8" rx="2" />
		</>,
		"StickerLine",
	),
	StickerFree: make(
		<>
			<path d="M4 5h16M4 10h4M4 15h4M4 20h16" />
			<rect x="11" y="8.5" width="9.5" height="8" rx="2" />
		</>,
		"StickerFree",
	),
	StickerBehind: make(
		<>
			<rect
				x="4"
				y="4"
				width="12"
				height="12"
				rx="2.5"
				strokeDasharray="2.6 2.6"
			/>
			<path d="M10 11.5h10M10 16h10M10 20.5h7" />
		</>,
		"StickerBehind",
	),
	TurnLeft: make(
		<>
			<rect x="4" y="10" width="12" height="10" rx="2.5" />
			<path d="M20 13V9.5A4.5 4.5 0 0 0 15.5 5H10M12.7 2.3 10 5l2.7 2.7" />
		</>,
		"TurnLeft",
	),
	Layout: make(
		<>
			<rect x="7" y="8" width="10" height="8" rx="2" />
			<path d="M4 4h16M4 20h16" />
		</>,
		"Layout",
	),
	Reset: make(<path d="M5 12a7 7 0 1 0 2.3-5.2M7.5 3v4.2h4.2" />, "Reset"),
	Crop: make(
		<path d="M7 3v11a3 3 0 0 0 3 3h11M3 7h11a3 3 0 0 1 3 3v11" />,
		"Crop",
	),
	Scissors: make(
		<>
			<circle cx="6.5" cy="7" r="2.7" />
			<circle cx="6.5" cy="17" r="2.7" />
			<path d="M8.8 8.5 20 16.5M8.8 15.5 20 7.5" />
		</>,
		"Scissors",
	),
	Shrink: make(
		<path d="M10 4.5V10H4.5M4 4l6 6M14 19.5V14h5.5M20 20l-6-6" />,
		"Shrink",
	),
	Shade: make(
		<>
			<circle cx="12" cy="12" r="8" />
			<path d="M12 4a8 8 0 0 1 0 16Z" fill="currentColor" stroke="none" />
		</>,
		"Shade",
	),
	Wand: make(
		<path d="m4.5 19.5 10-10M12.5 7.5l4 4M17 3.5v3M15.5 5h3M19.5 9.5v2.6M18.2 10.8h2.6M8.5 4v2.6M7.2 5.3h2.6" />,
		"Wand",
	),
	Flip: make(
		<path d="M12 3.5v17M9 7.5 3.5 17H9ZM15 7.5l5.5 9.5H15Z" />,
		"Flip",
	),
	Swap: make(<path d="M4 9h14l-3.5-3.5M20 15H6l3.5 3.5" />, "Swap"),
	Expand: make(
		<path d="M14 4.5h5.5V10M19.5 4.5 13 11M10 19.5H4.5V14M4.5 19.5 11 13" />,
		"Expand",
	),
	Table: make(
		<>
			<rect x="3" y="4.5" width="18" height="15" rx="3" />
			<path d="M3 9.5h18M3 14.5h18M12 9.5v10" />
		</>,
		"Table",
	),
	Info: make(
		<>
			<circle cx="12" cy="12" r="8.5" />
			<path d="M12 11v5" />
			<circle cx="12" cy="8" r=".6" fill="currentColor" />
		</>,
		"Info",
	),
	Bulb: make(
		<>
			<path d="M9 17.5h6M10 21h4" />
			<path d="M12 3a6 6 0 0 0-3.6 10.8c.6.5 1 1.2 1 2V17h5.2v-1.2c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z" />
		</>,
		"Bulb",
	),
	Warning: make(
		<>
			<path d="M10.3 4.2L2.8 17.5A2 2 0 0 0 4.5 20.5h15a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0z" />
			<path d="M12 9.5v4" />
			<circle cx="12" cy="16.8" r=".6" fill="currentColor" />
		</>,
		"Warning",
	),
	Danger: make(
		<>
			<path d="M8.2 3h7.6L21 8.2v7.6L15.8 21H8.2L3 15.8V8.2z" />
			<path d="M12 8v5" />
			<circle cx="12" cy="16" r=".6" fill="currentColor" />
		</>,
		"Danger",
	),
	Bold: make(
		<path
			d="M7.5 5h5.5a3.5 3.5 0 0 1 0 7H7.5zM7.5 12h6.25a3.5 3.5 0 0 1 0 7H7.5z"
			strokeWidth={1.9}
		/>,
		"Bold",
	),
	Italic: make(<path d="M10.5 5h7M6.5 19h7M14 5l-4 14" />, "Italic"),
	Strike: make(
		<>
			<path d="M4.5 12h15" />
			<path d="M16.2 7.6C15.6 6 14 5 12 5 9.6 5 7.8 6.3 7.8 8.2c0 1.3.8 2.3 2.4 3" />
			<path d="M8 16.3c.6 1.6 2.1 2.7 4.3 2.7 2.5 0 4.2-1.3 4.2-3.2 0-.7-.2-1.3-.6-1.8" />
		</>,
		"Strike",
	),
	Link: make(
		<>
			<path d="M10.6 13.4a3.8 3.8 0 0 0 5.4 0l2.8-2.8a3.8 3.8 0 0 0-5.4-5.4l-1.1 1.1" />
			<path d="M13.4 10.6a3.8 3.8 0 0 0-5.4 0l-2.8 2.8a3.8 3.8 0 0 0 5.4 5.4l1.1-1.1" />
		</>,
		"Link",
	),
	Unlink: make(
		<>
			<path d="M15 13.5l3.7-3.7a3.8 3.8 0 0 0-5.4-5.4L10.5 7" />
			<path d="M9 10.5l-3.7 3.7a3.8 3.8 0 0 0 5.4 5.4l2.8-2.6" />
			<path d="M4 4l16 16" />
		</>,
		"Unlink",
	),
	Plus: make(<path d="M12 5v14M5 12h14" />, "Plus"),
	Grip: make(
		[6, 12, 18].map((y) => (
			<g key={y}>
				<circle cx="9" cy={y} r="1.5" fill="currentColor" stroke="none" />
				<circle cx="15" cy={y} r="1.5" fill="currentColor" stroke="none" />
			</g>
		)),
		"Grip",
	),
	Trash: make(
		<>
			<path d="M4.5 6.5h15M9.5 6.5V5a1.2 1.2 0 0 1 1.2-1.2h2.6A1.2 1.2 0 0 1 14.5 5v1.5M6.3 6.5l.8 11.9a2 2 0 0 0 2 1.9h5.8a2 2 0 0 0 2-1.9l.8-11.9M10.2 10.2v6.3M13.8 10.2v6.3" />
		</>,
		"Trash",
	),
	Copy: make(
		<>
			<rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2.5" />
			<path d="M15.5 5.5a2 2 0 0 0-2-1.5H6a2 2 0 0 0-2 2v7.5a2 2 0 0 0 1.5 2" />
		</>,
		"Copy",
	),
	Wrap: make(
		<path d="M4 6h16M4 12h12.5a3 3 0 0 1 0 6H12M14 15.5 11.5 18l2.5 2.5M4 18h3.5" />,
		"Wrap",
	),
	LineNumbers: make(
		<path d="M11 6h9M11 12h9M11 18h9M4.5 5l1.5-1v5M4.4 15.2a1.5 1.5 0 0 1 2.9.5c0 1.2-2.9 2.3-2.9 4.1h3" />,
		"LineNumbers",
	),
	Duplicate: make(
		<>
			<rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2.5" />
			<path d="M15.5 5.5a2 2 0 0 0-2-1.5H6a2 2 0 0 0-2 2v7.5a2 2 0 0 0 1.5 2M14.2 11.7v5M11.7 14.2h5" />
		</>,
		"Duplicate",
	),
	Cut: make(
		<>
			<circle cx="6.5" cy="17.5" r="2.5" />
			<circle cx="17.5" cy="17.5" r="2.5" />
			<path d="M8 15.5 17 4M16 15.5 7 4" />
		</>,
		"Cut",
	),
	ArrowUp: make(<path d="M12 19V5M6 11l6-6 6 6" />, "ArrowUp"),
	ArrowDown: make(<path d="M12 5v14M6 13l6 6 6-6" />, "ArrowDown"),
	Heading: make(<path d="M6.5 5v14M17.5 5v14M6.5 12h11" />, "Heading"),
	/** Three strokes, each heavier. */
	Weight: make(
		<>
			<path d="M5 5v14" strokeWidth={1.3} />
			<path d="M11 5v14" strokeWidth={2.6} />
			<path d="M18.2 5v14" strokeWidth={4.6} />
		</>,
		"Weight",
	),
	TextStyle: make(
		<path d="M3 18 8 6l5 12M4.7 14h6.6M20.5 12.2V18M20.5 15.1a2.7 2.7 0 1 1-5.4 0 2.7 2.7 0 0 1 5.4 0z" />,
		"TextStyle",
	),
	Highlight: make(
		<path d="M14.5 4.5l5 5L12 17H7.5V12.5zM5 20.5h14" />,
		"Highlight",
	),
	TurnInto: make(
		<path d="M4 8.5h15M15.5 5 19 8.5 15.5 12M20 15.5H5M8.5 12 5 15.5 8.5 19" />,
		"TurnInto",
	),
	SelectBlock: make(
		<>
			<path d="M4 8.5V6a2 2 0 0 1 2-2h2.5M15.5 4H18a2 2 0 0 1 2 2v2.5M20 15.5V18a2 2 0 0 1-2 2h-2.5M8.5 20H6a2 2 0 0 1-2-2v-2.5M8.5 10h7M8.5 14h4.5" />
		</>,
		"SelectBlock",
	),
	SelectAll: make(
		<>
			<rect
				x="4"
				y="4"
				width="16"
				height="16"
				rx="3"
				strokeDasharray="3.2 2.6"
			/>
			<path d="M8.5 9h7M8.5 12h7M8.5 15h7" />
		</>,
		"SelectAll",
	),
	HideKeyboard: make(
		<>
			<rect x="3" y="3.5" width="18" height="11.5" rx="3" />
			<circle cx="7.2" cy="7.4" r=".95" fill="currentColor" stroke="none" />
			<circle cx="12" cy="7.4" r=".95" fill="currentColor" stroke="none" />
			<circle cx="16.8" cy="7.4" r=".95" fill="currentColor" stroke="none" />
			<path d="M8.5 11.3h7m-6 7 2.5 2.5 2.5-2.5" />
		</>,
		"HideKeyboard",
	),
	Undo: make(
		<>
			<path d="M8.5 5 4.5 9l4 4" />
			<path d="M4.5 9H14a5.5 5.5 0 0 1 0 11h-3" />
		</>,
		"Undo",
	),
	Redo: make(
		<>
			<path d="m15.5 5 4 4-4 4" />
			<path d="M19.5 9H10a5.5 5.5 0 0 0 0 11h3" />
		</>,
		"Redo",
	),
	Sun: make(
		<>
			<circle cx="12" cy="12" r="4" />
			<path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4" />
		</>,
		"Sun",
	),
	Moon: make(
		<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" />,
		"Moon",
	),
	Monitor: make(
		<>
			<rect x="3" y="4" width="18" height="12.5" rx="2.5" />
			<path d="M8.5 20.5h7M12 16.5v4" />
		</>,
		"Monitor",
	),
	Pen: make(
		<>
			<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z" />
			<path d="M13.5 6.5l4 4" />
		</>,
		"Pen",
	),
	Split: make(
		<>
			<rect x="3" y="4" width="18" height="16" rx="2.5" />
			<path d="M12 4v16" />
		</>,
		"Split",
	),
	Markdown: make(
		<>
			<rect x="2.5" y="5" width="19" height="14" rx="2.5" />
			<path d="M6 15V9l2.5 3L11 9v6" />
			<path d="M16 9v6M13.8 12.8L16 15l2.2-2.2" />
		</>,
		"Markdown",
	),
	Eye: make(
		<>
			<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
			<circle cx="12" cy="12" r="2.8" />
		</>,
		"Eye",
	),
	Toolbar: make(
		<>
			<rect x="3" y="4.5" width="18" height="15" rx="2.5" />
			<path d="M3 9.5h18" />
			<path d="M6.5 7h.01M9.5 7h.01M12.5 7h.01" />
		</>,
		"Toolbar",
	),
	Outline: make(<path d="M4 6h16M8 12h12M12 18h8" />, "Outline"),
	Download: make(
		<>
			<path d="M12 4v11M7 10.5l5 5 5-5" />
			<path d="M4.5 19.5h15" />
		</>,
		"Download",
	),
	Upload: make(
		<>
			<path d="M12 16V5M7 9.5l5-5 5 5" />
			<path d="M4.5 19.5h15" />
		</>,
		"Upload",
	),
	FilePlus: make(
		<>
			<path d="M14 3.5H7.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8z" />
			<path d="M14 3.5V8h4.5M12 11v6M9 14h6" />
		</>,
		"FilePlus",
	),
	Sliders: make(
		<>
			<path d="M4 7h10M18 7h2M4 17h2M10 17h10" />
			<circle cx="16" cy="7" r="2" />
			<circle cx="8" cy="17" r="2" />
		</>,
		"Sliders",
	),
	Keyboard: make(
		<>
			<rect x="3" y="6" width="18" height="12.5" rx="3" />
			<circle cx="7" cy="10.2" r=".95" fill="currentColor" stroke="none" />
			<circle cx="10.3" cy="10.2" r=".95" fill="currentColor" stroke="none" />
			<circle cx="13.7" cy="10.2" r=".95" fill="currentColor" stroke="none" />
			<circle cx="17" cy="10.2" r=".95" fill="currentColor" stroke="none" />
			<path d="M8.5 14.5h7" />
		</>,
		"Keyboard",
	),
	Check: make(<path d="M5 12.5l4.5 4.5L19 7.5" />, "Check"),
	/** Yes to the first piece of a line, the rest of which stays dotted. */
	TakeWord: make(
		<>
			<path d="M4.5 9.7l3.3 3.3L14 6.2M4 18.5h7.5" />
			<path d="M15.6 18.5h.01M19.8 18.5h.01" strokeWidth={2.4} />
		</>,
		"TakeWord",
	),
	/** Another in its place: round and round. */
	Another: make(
		<>
			<path d="M19.2 10.5A7.5 7.5 0 0 0 5.6 8.2M4.8 13.5a7.5 7.5 0 0 0 13.6 2.3" />
			<path d="M5.2 4.4v4h4M18.8 19.6v-4h-4" />
		</>,
		"Another",
	),
	/** A panel at the side of the page, or over it. */
	SideDock: make(
		<path d="M7 4.5h10a3.5 3.5 0 0 1 3.5 3.5v8a3.5 3.5 0 0 1-3.5 3.5H7A3.5 3.5 0 0 1 3.5 16V8A3.5 3.5 0 0 1 7 4.5zM14.3 4.5v15" />,
		"SideDock",
	),
	SideFloat: make(
		<path d="M20.5 9V8A3.5 3.5 0 0 0 17 4.5H7A3.5 3.5 0 0 0 3.5 8v8A3.5 3.5 0 0 0 7 19.5h2M14 12h5a1.8 1.8 0 0 1 1.8 1.8v4.4A1.8 1.8 0 0 1 19 20h-5a1.8 1.8 0 0 1-1.8-1.8v-4.4A1.8 1.8 0 0 1 14 12z" />,
		"SideFloat",
	),
	Close: make(<path d="M6 6l12 12M18 6L6 18" />, "Close"),
	ChevronDown: make(<path d="M7 10l5 5 5-5" />, "ChevronDown"),
	ChevronUp: make(<path d="M7 14l5-5 5 5" />, "ChevronUp"),
	ChevronLeft: make(<path d="M14.5 6l-6 6 6 6" />, "ChevronLeft"),
	ChevronRight: make(<path d="M9.5 6l6 6-6 6" />, "ChevronRight"),
	Globe: make(
		<>
			<circle cx="12" cy="12" r="8.5" />
			<path d="M3.5 12h17M12 3.5c2.3 2.4 3.4 5.2 3.4 8.5s-1.1 6.1-3.4 8.5c-2.3-2.4-3.4-5.2-3.4-8.5S9.7 5.9 12 3.5z" />
		</>,
		"Globe",
	),
	Focus: make(
		<>
			<path d="M4 9V6a2 2 0 0 1 2-2h3M15 4h3a2 2 0 0 1 2 2v3M20 15v3a2 2 0 0 1-2 2h-3M9 20H6a2 2 0 0 1-2-2v-3" />
			<circle cx="12" cy="12" r="2.5" />
		</>,
		"Focus",
	),
	Columns: make(
		<>
			<path d="M8 4v16M16 4v16" opacity=".4" />
			<path d="M3.5 12h17" />
			<path d="M6.5 9L3.5 12l3 3M17.5 9l3 3-3 3" />
		</>,
		"Columns",
	),
	RowAdd: make(
		<>
			<rect x="3.5" y="4.5" width="17" height="9" rx="2" />
			<path d="M12 16.5v5M9.5 19h5" />
		</>,
		"RowAdd",
	),
	ColAdd: make(
		<>
			<rect x="3.5" y="3.5" width="9" height="17" rx="2" />
			<path d="M16.5 12h5M19 9.5v5" />
		</>,
		"ColAdd",
	),
	AlignLeft: make(<path d="M4 6h16M4 10h10M4 14h16M4 18h10" />, "AlignLeft"),
	AlignCenter: make(
		<path d="M4 6h16M7 10h10M4 14h16M7 18h10" />,
		"AlignCenter",
	),
	AlignRight: make(
		<path d="M4 6h16M10 10h10M4 14h16M10 18h10" />,
		"AlignRight",
	),
	Logo: make(
		<>
			<rect x="4" y="3.5" width="16" height="17" rx="3.5" />
			<path d="M8.5 8.5h7M8.5 12h7M8.5 15.5h4" />
		</>,
		"Logo",
	),
	Underline: make(
		<path d="M7 4.5V11a5 5 0 0 0 10 0V4.5M5.5 19.5h13" />,
		"Underline",
	),
	Painter: make(
		<>
			<rect x="5" y="3.5" width="11.5" height="5.5" rx="1.5" />
			<path d="M16.5 6.25h2.25v5H12v2.25" />
			<rect x="10.5" y="13.5" width="3" height="7" rx="1" />
		</>,
		"Painter",
	),
	Eraser: make(
		<>
			<path d="M8.5 19.5h11" />
			<path d="M5.6 14.4l8.3-8.3a2 2 0 0 1 2.8 0l2.2 2.2a2 2 0 0 1 0 2.8l-8.2 8.4H8.9l-3.3-3.3a1.3 1.3 0 0 1 0-1.8z" />
			<path d="M9.6 10.4l5 5" />
		</>,
		"Eraser",
	),
	Indent: make(
		<>
			<path d="M4 5.5h16M11 10h9M11 14h9M4 18.5h16" />
			<path d="M4.5 9.5 7.5 12l-3 2.5" />
		</>,
		"Indent",
	),
	Outdent: make(
		<>
			<path d="M4 5.5h16M11 10h9M11 14h9M4 18.5h16" />
			<path d="M7.5 9.5 4.5 12l3 2.5" />
		</>,
		"Outdent",
	),
	MergeCells: make(
		<>
			<rect x="3" y="5" width="18" height="14" rx="2" />
			<path d="M6 12h4M8.4 10l2 2-2 2M18 12h-4M15.6 10l-2 2 2 2" />
		</>,
		"MergeCells",
	),
	SplitCells: make(
		<>
			<rect x="3" y="5" width="18" height="14" rx="2" />
			<path d="M12 5v14M9.5 12H6M7.6 10l-2 2 2 2M14.5 12H18M16.4 10l2 2-2 2" />
		</>,
		"SplitCells",
	),
	CellFill: make(
		<path d="m18.5 11-7.8-7.8L2.6 11.3a1.6 1.6 0 0 0 0 2.3l5.2 5.2a1.6 1.6 0 0 0 2.3 0L18.5 11ZM5.4 2.6l3.4 3.4M2.4 12.8h14.3M21.8 19.6a1.8 1.8 0 1 1-3.6 0c0-1.5 1.5-2.2 1.8-3.7.3 1.5 1.8 2.2 1.8 3.7Z" />,
		"CellFill",
	),
	BordersAll: make(
		<path d="M4 4.5h16v15H4zM4 12h16M12 4.5v15" strokeLinejoin="miter" />,
		"BordersAll",
	),
	BordersInner: make(
		<>
			<path d="M4 12h16M12 4.5v15" />
			<path d="M4 4.5h16v15H4z" strokeDasharray="0.1 3.1" opacity={0.6} />
		</>,
		"BordersInner",
	),
	BordersOuter: make(
		<>
			<path d="M4 4.5h16v15H4z" strokeLinejoin="miter" />
			<path d="M7.2 12h9.8M12 7.6v9" strokeDasharray="0.1 3.1" opacity={0.6} />
		</>,
		"BordersOuter",
	),
	BordersNone: make(
		<path
			d="M4 4.5h16v15H4zM7.2 12h9.8M12 7.6v9"
			strokeDasharray="0.1 3.1"
			opacity={0.6}
		/>,
		"BordersNone",
	),
	TableOptions: make(
		<>
			<path d="M20.5 7.5H11M13 16.5H3.5" />
			<circle cx="7" cy="7.5" r="2.8" />
			<circle cx="17" cy="16.5" r="2.8" />
		</>,
		"TableOptions",
	),
	RowAbove: make(
		<>
			<rect x="4" y="10.5" width="16" height="9" rx="1.5" />
			<path d="M12 3v5M9.5 5.5h5" />
		</>,
		"RowAbove",
	),
	RowBelow: make(
		<>
			<rect x="4" y="4.5" width="16" height="9" rx="1.5" />
			<path d="M12 16v5M9.5 18.5h5" />
		</>,
		"RowBelow",
	),
	ColLeft: make(
		<>
			<rect x="10.5" y="4" width="9" height="16" rx="1.5" />
			<path d="M5.5 9.5v5M3 12h5" />
		</>,
		"ColLeft",
	),
	ColRight: make(
		<>
			<rect x="4.5" y="4" width="9" height="16" rx="1.5" />
			<path d="M18.5 9.5v5M16 12h5" />
		</>,
		"ColRight",
	),
	RowDelete: make(
		<>
			<rect x="4" y="8" width="16" height="8" rx="1.5" />
			<path d="M9.5 10.5l5 3M14.5 10.5l-5 3" />
		</>,
		"RowDelete",
	),
	ColDelete: make(
		<>
			<rect x="8" y="4" width="8" height="16" rx="1.5" />
			<path d="M10.5 9.5l3 5M13.5 9.5l-3 5" />
		</>,
		"ColDelete",
	),
	AlignJustify: make(
		<path d="M4 6h16M4 10h16M4 14h16M4 18h16" />,
		"AlignJustify",
	),
	LineHeight: make(
		<path d="M6 5v14M3.5 7.5 6 5l2.5 2.5M3.5 16.5 6 19l2.5-2.5M11 6h9M11 12h9M11 18h9" />,
		"LineHeight",
	),
};

/** "A" over a bar in the current text color. */
export function FontColorIcon({
	color,
	size = 16,
}: {
	color: string;
	size?: number;
}) {
	return (
		<svg
			width={size}
			height={size}
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth={1.6}
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
			focusable="false"
		>
			<path d="M7 15 12 3.5 17 15M8.7 11h6.6" />
			<rect
				x="4"
				y="18"
				width="16"
				height="3"
				rx="1"
				fill={color}
				stroke="none"
			/>
		</svg>
	);
}

/** A highlighter over a bar in the current background color. */
export function HighlightIcon({
	color,
	size = 16,
}: {
	color: string;
	size?: number;
}) {
	return (
		<svg
			width={size}
			height={size}
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth={1.6}
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
			focusable="false"
		>
			<path d="M14.5 2.8 19.2 7.5 12 14.7H8.3V11z" />
			<path d="M11.2 6.1 15.9 10.8M8.3 14.7 6.6 16.3" />
			<rect
				x="4"
				y="18"
				width="16"
				height="3"
				rx="1"
				fill={color}
				stroke="none"
			/>
		</svg>
	);
}

/** Every built-in icon, those of the version history too. */
export type IconName = keyof typeof Icons | keyof typeof VersionIcons;
