import type { ReactNode } from "react";
import { drawIcon, type IconSource } from "./Icon";
import { useUi } from "./UiProvider";

export function IconButton(props: {
	icon: IconSource;
	label: string;
	disabled?: boolean;
	/** Gets the button, for what opens from it. */
	onClick(button: HTMLButtonElement): void;
}) {
	return (
		<button
			type="button"
			className="ui-btn"
			aria-label={props.label}
			title={props.label}
			disabled={props.disabled}
			// Text being written keeps its caret and keyboard.
			onMouseDown={(e) => e.preventDefault()}
			onClick={(e) => props.onClick(e.currentTarget)}
		>
			{drawIcon(props.icon)}
		</button>
	);
}

/** A button with words, for an island or a bar. */
export function TextButton(props: {
	label: string;
	icon?: IconSource;
	danger?: boolean;
	disabled?: boolean;
	onClick(button: HTMLButtonElement): void;
}) {
	return (
		<button
			type="button"
			className={`ui-btn ui-text${props.danger ? " ui-danger" : ""}`}
			disabled={props.disabled}
			onClick={(e) => props.onClick(e.currentTarget)}
		>
			{props.icon ? drawIcon(props.icon, 22) : null}
			{props.label}
		</button>
	);
}

/** What floats over a page: back at the left, and one island at the right. */
export function Islands({
	onBack,
	left,
	children,
}: {
	/** Shows the way back. */
	onBack?(): void;
	/** In place of the way back. */
	left?: ReactNode;
	children?: ReactNode;
}) {
	const { labels } = useUi();
	return (
		<div className="ui-layer">
			<div className="ui-edge" />
			{left || onBack ? (
				<div className="ui-glass ui-top-left">
					{left ?? (
						<IconButton
							icon="back"
							label={labels.back}
							onClick={() => onBack?.()}
						/>
					)}
				</div>
			) : null}
			{children ? (
				<div className="ui-glass ui-top-right">{children}</div>
			) : null}
		</div>
	);
}

/** The islands at the bottom of a page: they stay above the keyboard. */
export function BottomBar({ children }: { children?: ReactNode }) {
	return (
		<div className="ui-layer ui-bottom">
			<div className="ui-bottom-bar">{children}</div>
		</div>
	);
}

/** A page that scrolls behind its islands. Its parent has a height. */
export function Screen(props: {
	title: string;
	/** The title is not drawn: only told to those who cannot see the page. */
	bare?: boolean;
	/** A line under the title. */
	note?: string;
	/** Shows the way back. */
	onBack?(): void;
	/** In place of the way back. */
	left?: ReactNode;
	actions?: ReactNode;
	children?: ReactNode;
}) {
	return (
		<div className="ui-screen">
			<main className="ui-scroll">
				<h1 className="ui-title" data-bare={props.bare || undefined}>
					{props.title}
				</h1>
				{props.note ? <p className="ui-title-note">{props.note}</p> : null}
				{props.children}
			</main>
			<Islands onBack={props.onBack} left={props.left}>
				{props.actions}
			</Islands>
		</div>
	);
}
