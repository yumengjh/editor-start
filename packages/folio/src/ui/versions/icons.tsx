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
};
