import {
	drawIcon,
	type IconSource,
	useOverlays,
} from "@yumg/float-glass/react";
import { useEffect, useId, useRef } from "react";

export interface ActionSheetAction {
	id: string;
	label: string;
	icon?: IconSource;
	danger?: boolean;
	disabled?: boolean;
	onSelect(): void;
}

export interface ActionSheetProps {
	title: string;
	description?: string;
	actions: readonly ActionSheetAction[];
	cancelLabel: string;
	/** The trigger before show() moves focus. */
	returnFocusTo: HTMLElement | null;
}

/** A bottom sheet of choices. Open via show(node, { modal: true }). */
export function ActionSheet({
	title,
	description,
	actions,
	cancelLabel,
	returnFocusTo,
}: ActionSheetProps) {
	const { close, overlay } = useOverlays();
	const open = overlay !== null;
	const titleId = useId();
	const descriptionId = useId();
	const dialog = useRef<HTMLDialogElement>(null);
	const heading = useRef<HTMLHeadingElement>(null);
	const opener = useRef(returnFocusTo);
	useEffect(() => {
		const el = dialog.current;
		if (!open || !el) return;
		el.showModal();
		// Start on the title so Enter cannot accidentally run the first action.
		heading.current?.focus({ preventScroll: true });
		return () => {
			el.close();
			if (opener.current?.isConnected)
				opener.current.focus({ preventScroll: true });
		};
	}, [open]);

	return (
		<dialog
			ref={dialog}
			className="ui-glass fgu-action-sheet"
			aria-labelledby={titleId}
			aria-describedby={description ? descriptionId : undefined}
			onCancel={(event) => {
				event.preventDefault();
				close();
			}}
			onPointerDown={(event) => {
				if (event.target !== event.currentTarget) return;
				const rect = event.currentTarget.getBoundingClientRect();
				if (
					event.clientX < rect.left ||
					event.clientX > rect.right ||
					event.clientY < rect.top ||
					event.clientY > rect.bottom
				)
					close();
			}}
		>
			<div className="fgu-sheet-heading">
				<h2 ref={heading} tabIndex={-1} id={titleId}>
					{title}
				</h2>
				{description && <p id={descriptionId}>{description}</p>}
			</div>
			{actions.map((action) => (
				<button
					key={action.id}
					type="button"
					disabled={action.disabled}
					data-danger={action.danger || undefined}
					onClick={() => close(action.onSelect)}
				>
					{action.icon && (
						<span aria-hidden="true">{drawIcon(action.icon, 21)}</span>
					)}
					{action.label}
				</button>
			))}
			<button
				type="button"
				className="fgu-sheet-cancel"
				onClick={() => close()}
			>
				{cancelLabel}
			</button>
		</dialog>
	);
}
