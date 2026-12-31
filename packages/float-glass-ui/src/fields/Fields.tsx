import {
	type ComponentPropsWithoutRef,
	forwardRef,
	type ReactNode,
	useId,
} from "react";

interface FieldText {
	label: string;
	hint?: string;
	/** A nonempty message marks the control invalid and is announced when added. */
	error?: string;
}

type InputProps = Omit<ComponentPropsWithoutRef<"input">, "type" | "children">;

export interface TextFieldProps extends InputProps, FieldText {
	type?: "text" | "email" | "password" | "search" | "tel" | "url" | "number";
}

export interface TextAreaProps
	extends ComponentPropsWithoutRef<"textarea">,
		FieldText {}

export interface SelectProps
	extends ComponentPropsWithoutRef<"select">,
		FieldText {}

export interface CheckboxProps extends InputProps, FieldText {}

type CommonProps = FieldText &
	Pick<InputProps, "id" | "required" | "aria-invalid" | "aria-describedby">;

/** Keep refs, names, validation attributes and native events on the control. */
function useField<T extends CommonProps>({ label, hint, error, ...native }: T) {
	const uid = useId();
	const id = native.id || uid;
	const hintId = `${uid}-hint`;
	const errorId = `${uid}-error`;
	const description = [
		native["aria-describedby"],
		hint && hintId,
		error && errorId,
	]
		.filter(Boolean)
		.join(" ");

	const props = {
		...native,
		id,
		"aria-invalid": error ? true : native["aria-invalid"],
		"aria-describedby": description || undefined,
	};

	function render(control: ReactNode, kind?: "checkbox" | "dropdown") {
		const title = (
			<span className="fgui-field-label">
				{label}
				{native.required && <span aria-hidden="true"> *</span>}
			</span>
		);
		return (
			<div className="fgui-field" data-kind={kind}>
				<label htmlFor={id}>
					{kind !== "checkbox" && title}
					{control}
					{kind === "checkbox" && title}
				</label>
				{hint && (
					<span id={hintId} className="fgui-field-hint">
						{hint}
					</span>
				)}
				{error && (
					<span id={errorId} className="fgui-field-error" role="alert">
						{error}
					</span>
				)}
			</div>
		);
	}

	return { props, render };
}

export const TextField = forwardRef<HTMLInputElement, TextFieldProps>(
	function TextField(options, ref) {
		const { props, render } = useField(options);
		return render(<input type="text" {...props} ref={ref} />);
	},
);

export const TextArea = forwardRef<HTMLTextAreaElement, TextAreaProps>(
	function TextArea(options, ref) {
		const { props, render } = useField(options);
		return render(<textarea rows={3} {...props} ref={ref} />);
	},
);

export const Select = forwardRef<HTMLSelectElement, SelectProps>(
	function Select(options, ref) {
		const { props, render } = useField(options);
		const listbox = props.multiple || (props.size ?? 1) > 1;
		return render(
			<select
				{...props}
				ref={ref}
				data-fgui-dropdown={listbox ? undefined : ""}
			/>,
			listbox ? undefined : "dropdown",
		);
	},
);

export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(
	function Checkbox(options, ref) {
		const { props, render } = useField(options);
		return render(<input {...props} type="checkbox" ref={ref} />, "checkbox");
	},
);
