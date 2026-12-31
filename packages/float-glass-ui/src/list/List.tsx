import { drawIcon, type IconSource } from "@yumg/float-glass/react";
import { type ReactNode, useId } from "react";

export interface ListGroupProps {
	label: string;
	children: ReactNode;
	hint?: string;
}

export function ListGroup({ label, children, hint }: ListGroupProps) {
	const id = useId();
	return (
		<section
			className="fgui-list"
			aria-labelledby={id}
			aria-describedby={hint ? `${id}-hint` : undefined}
		>
			<h2 className="fgui-list-heading" id={id}>
				{label}
			</h2>
			<div className="ui-card">{children}</div>
			{hint && (
				<p className="fgui-list-hint" id={`${id}-hint`}>
					{hint}
				</p>
			)}
		</section>
	);
}

export interface ListRowProps {
	label: string;
	icon?: IconSource;
	description?: string;
	value?: string;
	trailing?: ReactNode;
	onClick?(button: HTMLButtonElement): void;
	/** Disables the row action. Independent trailing controls manage their own state. */
	disabled?: boolean;
	current?: boolean;
}

export function ListRow({
	label,
	icon,
	description,
	value,
	trailing,
	onClick,
	disabled,
	current,
}: ListRowProps) {
	const id = useId();
	const contents = (
		<>
			{icon && (
				<span className="ui-row-icon" aria-hidden="true">
					{drawIcon(icon, 20)}
				</span>
			)}
			<span className="fgui-list-text">
				<span className="ui-row-label" id={id}>
					{label}
				</span>
				{description && (
					<span className="fgui-list-detail" id={`${id}-detail`}>
						{description}
					</span>
				)}
			</span>
			{value && (
				<span className="ui-row-value" id={`${id}-value`}>
					{value}
				</span>
			)}
		</>
	);

	if (!onClick)
		return (
			<div className="ui-row fgui-list-row">
				{contents}
				{trailing}
			</div>
		);
	const button = (
		<button
			className="ui-row fgui-list-row"
			type="button"
			disabled={disabled}
			aria-current={current}
			aria-labelledby={value ? `${id} ${id}-value` : id}
			aria-describedby={description ? `${id}-detail` : undefined}
			onClick={(event) => onClick(event.currentTarget)}
		>
			{contents}
		</button>
	);
	if (trailing == null) return button;
	return (
		<div className="fgui-list-split">
			{button}
			{trailing}
		</div>
	);
}

export interface EmptyStateProps {
	title: string;
	description?: string;
	icon?: IconSource;
	action?: ReactNode;
}

export function EmptyState({
	title,
	description,
	icon,
	action,
}: EmptyStateProps) {
	const id = useId();
	return (
		<section className="fgui-list-empty" aria-labelledby={id}>
			{icon && <span aria-hidden="true">{drawIcon(icon, 28)}</span>}
			<h2 id={id}>{title}</h2>
			{description && <p>{description}</p>}
			{action}
		</section>
	);
}
