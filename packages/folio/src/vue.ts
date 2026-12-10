import {
	defineComponent,
	h,
	onBeforeUnmount,
	onMounted,
	type PropType,
	shallowRef,
	watch,
} from "vue";
import {
	createModularEditor,
	type EditorContent,
	type EditorExtension,
	type ModularEditor,
} from "./modular";

/** Framework-native Vue host; v-model is canonical HTML. React is not required. */
export const FolioVue = defineComponent({
	name: "FolioVue",
	props: {
		modelValue: String,
		defaultValue: String,
		extensions: Array as PropType<readonly EditorExtension[]>,
		label: String,
		// `false` hides the placeholder; without a default Vue would turn a
		// missing Boolean-typed prop into false.
		placeholder: {
			type: [String, Boolean] as PropType<string | false>,
			default: undefined,
		},
		readOnly: Boolean,
	},
	emits: {
		"update:modelValue": (_value: string) => true,
		change: (_value: EditorContent) => true,
		ready: (_editor: ModularEditor) => true,
		error: (_error: unknown) => true,
	},
	setup(props, { emit, expose }) {
		const host = shallowRef<HTMLElement>();
		const instance = shallowRef<ModularEditor>();
		expose({ editor: instance });
		onMounted(() => {
			if (!host.value) return;
			const editor = createModularEditor(host.value, {
				html: props.modelValue ?? props.defaultValue,
				extensions: props.extensions,
				label: props.label,
				placeholder: props.placeholder,
				readOnly: props.readOnly,
				onChange(content) {
					emit("update:modelValue", content.html);
					emit("change", content);
				},
			});
			instance.value = editor;
			void editor.ready.then(
				() => {
					if (instance.value === editor) emit("ready", editor);
				},
				(error: unknown) => {
					if (instance.value === editor) emit("error", error);
				},
			);
		});
		watch(
			() => [props.label, props.placeholder, props.readOnly] as const,
			([label, placeholder, readOnly]) => {
				instance.value?.update({ label, placeholder, readOnly });
			},
		);
		watch(
			() => props.modelValue,
			(value) => {
				if (value !== undefined && value !== instance.value?.getHTML())
					instance.value?.setHTML(value);
			},
		);
		onBeforeUnmount(() => {
			instance.value?.destroy();
			instance.value = undefined;
		});
		return () => h("div", { ref: host });
	},
});
