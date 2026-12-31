import { useOverlays } from "@yumg/float-glass/react";
import {
	type FormEvent,
	type ReactNode,
	useId,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { Button } from "../button/Button";

export interface FormDialogProps {
	title: string;
	children: ReactNode;
	submitLabel: string;
	pendingLabel?: string;
	cancelLabel: string;
	/** Fallback message for failures without an Error message. */
	errorLabel: string;
	/** Capture the opener before show() blurs it. */
	returnFocusTo: HTMLElement | null;
	onSubmit(values: FormData): void | Promise<void>;
}

/** Open with show(<FormDialog ... />, { modal: true }). */
export function FormDialog({
	title,
	children,
	submitLabel,
	pendingLabel,
	cancelLabel,
	errorLabel,
	returnFocusTo,
	onSubmit,
}: FormDialogProps) {
	const { overlay, close } = useOverlays();
	const open = overlay !== null;
	const titleId = useId();
	const dialog = useRef<HTMLDialogElement>(null);
	const opener = useRef(returnFocusTo);
	const active = useRef(false);
	const submitting = useRef(false);
	const [pending, setPending] = useState(false);
	const [error, setError] = useState("");

	useLayoutEffect(() => {
		const el = dialog.current;
		if (!el || !open) return;
		active.current = true;
		// The native modal handles Tab, focus placement and background inertness.
		el.showModal();
		return () => {
			active.current = false;
			el.close();
			if (opener.current?.isConnected)
				opener.current.focus({ preventScroll: true });
		};
	}, [open]);

	useLayoutEffect(() => {
		if (error && open) {
			const fields = dialog.current?.querySelector("fieldset");
			const target =
				fields?.querySelector<HTMLElement>('[aria-invalid="true"]:enabled') ??
				fields?.querySelector<HTMLElement>(
					'input:enabled:not([type="hidden"]), textarea:enabled, select:enabled',
				) ??
				dialog.current?.querySelector<HTMLButtonElement>(
					'button[type="submit"]',
				);
			target?.focus();
		}
	}, [error, open]);

	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (submitting.current || !active.current) return;
		const values = new FormData(event.currentTarget);
		submitting.current = true;
		setPending(true);
		setError("");
		try {
			await onSubmit(values);
		} catch (reason) {
			if (active.current) {
				setError(
					reason instanceof Error && reason.message.trim()
						? reason.message
						: errorLabel,
				);
				setPending(false);
				submitting.current = false;
			}
			return;
		}
		// A host may have already navigated away or opened something else.
		if (active.current) close();
	}

	return (
		<dialog
			ref={dialog}
			className="ui-glass fgu-form-dialog"
			aria-labelledby={titleId}
			onCancel={(event) => {
				event.preventDefault();
				if (!submitting.current) close();
			}}
			onPointerDown={(event) => {
				if (event.target !== dialog.current || submitting.current) return;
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
			<form aria-busy={pending || undefined} onSubmit={submit}>
				<h2 id={titleId}>{title}</h2>
				<fieldset disabled={pending} className="fgu-form-fields">
					{children}
				</fieldset>
				{error && (
					<p role="alert" className="fgu-form-error">
						{error}
					</p>
				)}
				<div className="fgu-form-actions">
					<Button disabled={pending} onClick={() => close()}>
						{cancelLabel}
					</Button>
					<Button
						type="submit"
						variant="primary"
						loading={pending}
						loadingLabel={pendingLabel}
					>
						{submitLabel}
					</Button>
				</div>
			</form>
		</dialog>
	);
}
