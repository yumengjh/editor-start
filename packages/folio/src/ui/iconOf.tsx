import type { IconSource } from "../options";
import { IconSlot } from "./CustomButton";
import type { IconComponent } from "./icons";

/** An icon given as markup, an element or a component, as a component. */
export function iconOf(icon: IconSource | undefined): IconComponent {
	if (typeof icon === "function") return icon as IconComponent;
	const Icon = ({ size = 16 }: { size?: number }) =>
		icon === undefined ? (
			<svg
				width={size}
				height={size}
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				strokeWidth={1.7}
				aria-hidden="true"
			>
				<rect x="4" y="4" width="16" height="16" rx="3" />
			</svg>
		) : (
			<span style={{ display: "inline-flex", width: size, height: size }}>
				<IconSlot icon={icon} />
			</span>
		);
	return Icon as unknown as IconComponent;
}
