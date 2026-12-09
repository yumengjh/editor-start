import type { ReactNode, SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

/** Same drawing style as ui/icons.tsx. */
function make(paths: ReactNode, name: string) {
	function Icon({ size = 16, ...rest }: IconProps) {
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
				{...rest}
			>
				{paths}
			</svg>
		);
	}
	Icon.displayName = `Icon${name}`;
	return Icon;
}

export const VersionIcons = {
	History: make(
		<>
			<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3" />
			<path d="M4.5 4.5v3h3" />
			<path d="M12 8.5V12l2.5 1.8" />
		</>,
		"History",
	),
	Back: make(<path d="M19 12H5M11 6l-6 6 6 6" />, "Back"),
	ChevronUp: make(<path d="M7 14l5-5 5 5" />, "ChevronUp"),
	ChevronDown: make(<path d="M7 10l5 5 5-5" />, "ChevronDown"),
	Restore: make(
		<>
			<path d="M9 14l-4-4 4-4" />
			<path d="M5 10h9a5 5 0 0 1 0 10h-3" />
		</>,
		"Restore",
	),
	Save: make(
		<>
			<path d="M6 4h9.5L19 7.5V19a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z" />
			<path d="M8.5 4v4.5h6V4M8 20v-5.5h8V20" />
		</>,
		"Save",
	),
	Pen: make(
		<path d="M14.5 5.5l4 4M4.5 19.5l1-4.5L15 5.5a1.4 1.4 0 0 1 2 0l1.5 1.5a1.4 1.4 0 0 1 0 2L9 18.5z" />,
		"Pen",
	),
	Trash: make(
		<>
			<path d="M4.5 7h15M9.5 7V5h5v2" />
			<path d="M6.5 7l.8 12a1 1 0 0 0 1 1h7.4a1 1 0 0 0 1-1l.8-12" />
		</>,
		"Trash",
	),
	Swap: make(
		<>
			<path d="M7 7h12l-3.5-3.5" />
			<path d="M17 17H5l3.5 3.5" />
		</>,
		"Swap",
	),
	Columns: make(
		<>
			<rect x="3.5" y="5" width="17" height="14" rx="2" />
			<path d="M12 5v14" />
		</>,
		"Columns",
	),
	Rows: make(
		<>
			<rect x="3.5" y="5" width="17" height="14" rx="2" />
			<path d="M7 9.5h10M7 14.5h7" />
		</>,
		"Rows",
	),
	Pin: make(
		<>
			<path d="M9 4h6l-1 5 3 3v1.5H7V12l3-3z" />
			<path d="M12 13.5V20" />
		</>,
		"Pin",
	),
	More: make(
		<>
			<circle cx="6" cy="12" r="0.9" fill="currentColor" />
			<circle cx="12" cy="12" r="0.9" fill="currentColor" />
			<circle cx="18" cy="12" r="0.9" fill="currentColor" />
		</>,
		"More",
	),
	Download: make(
		<>
			<path d="M12 4.5v10M7.5 10.5l4.5 4.5 4.5-4.5" />
			<path d="M5 19.5h14" />
		</>,
		"Download",
	),
	Compare: make(
		<>
			<circle cx="7" cy="7" r="2.5" />
			<circle cx="17" cy="17" r="2.5" />
			<path d="M7 9.5V14a3 3 0 0 0 3 3h4.5M17 14.5V10a3 3 0 0 0-3-3H9.5" />
		</>,
		"Compare",
	),
	Search: make(
		<>
			<circle cx="11" cy="11" r="6" />
			<path d="M15.5 15.5L20 20" />
		</>,
		"Search",
	),
	Check: make(<path d="M5 12.5l4.5 4.5L19 7.5" />, "Check"),
	Close: make(<path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />, "Close"),
};
