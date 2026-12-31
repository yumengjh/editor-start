import { OverlayHost, ToastHost, UiProvider } from "@yumg/float-glass/react";
import type { ComponentProps, CSSProperties, HTMLAttributes } from "react";

export interface GlassProviderProps
	extends ComponentProps<typeof UiProvider>,
		Omit<HTMLAttributes<HTMLDivElement>, "style"> {
	theme?: "light" | "dark" | "auto";
	glass?: boolean;
	/** Only one host should subscribe to the global toast store. */
	toastHost?: boolean;
	style?: CSSProperties & Partial<Record<`--ui-${string}`, string>>;
}

/** One themed application surface, including its local overlay host. */
export function GlassProvider({
	theme = "auto",
	glass = true,
	toastHost = true,
	labels,
	overlays,
	edgeSwipeBack,
	children,
	...root
}: GlassProviderProps) {
	return (
		<div
			{...root}
			data-skin="float-glass"
			data-theme={theme}
			data-glass={glass ? "on" : "off"}
		>
			<UiProvider
				labels={labels}
				overlays={overlays}
				edgeSwipeBack={edgeSwipeBack}
			>
				{children}
				<OverlayHost />
				{toastHost && <ToastHost />}
			</UiProvider>
		</div>
	);
}
