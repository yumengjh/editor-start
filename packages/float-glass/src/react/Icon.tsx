import type { ReactElement } from "react";
import { type IconName, icons } from "../icons";

export function Icon({ name, size = 24 }: { name: IconName; size?: number }) {
	return (
		<svg
			width={size}
			height={size}
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.7"
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
			// biome-ignore lint/security/noDangerouslySetInnerHtml: this package's own drawings
			dangerouslySetInnerHTML={{ __html: icons[name] }}
		/>
	);
}

/** One of this package's icons by name, or an element of the app's own. */
export type IconSource = IconName | ReactElement;

export const drawIcon = (icon: IconSource, size?: number) =>
	typeof icon === "string" ? <Icon name={icon} size={size} /> : icon;
