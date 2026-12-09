import { useEffect, useRef } from "react";
import {
	createModularEditor,
	type EditorOptions,
	type ModularEditor,
} from "./modular";

export interface FolioModularProps
	extends Omit<EditorOptions, "text" | "html"> {
	value?: string;
	defaultValue?: string;
	className?: string;
	onReady?: (editor: ModularEditor) => void;
	onError?: (error: unknown) => void;
}

/** HTML is the controlled value. Changing the extension graph requires remounting. */
export function FolioModular(props: FolioModularProps) {
	const host = useRef<HTMLDivElement>(null);
	const instance = useRef<ModularEditor>(null);
	const current = useRef(props);
	useEffect(() => {
		current.current = props;
	}, [props]);
	useEffect(() => {
		if (!host.current) return;
		const initial = current.current;
		const editor = createModularEditor(host.current, {
			...initial,
			html: initial.value ?? initial.defaultValue,
			onChange: (content) => current.current.onChange?.(content),
		});
		instance.current = editor;
		let active = true;
		void editor.ready.then(
			() => {
				if (active) current.current.onReady?.(editor);
			},
			(error: unknown) => {
				if (active) current.current.onError?.(error);
			},
		);
		return () => {
			active = false;
			instance.current = null;
			editor.destroy();
		};
	}, []);
	useEffect(() => {
		const editor = instance.current;
		if (!editor) return;
		editor.update({
			label: props.label,
			placeholder: props.placeholder,
			readOnly: props.readOnly,
		});
		if (props.value !== undefined && props.value !== editor.getHTML())
			editor.setHTML(props.value);
	}, [props.label, props.placeholder, props.readOnly, props.value]);
	return <div className={props.className} ref={host} />;
}
