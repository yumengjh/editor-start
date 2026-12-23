import {
	defineComponent,
	h,
	onBeforeUnmount,
	onMounted,
	type PropType,
	ref,
	watch,
} from "vue";
import { createBoard } from "./index";
import type { Board, BoardOptions } from "./options";

export * from "./index";

/**
 * `<YueBoard :options="options" @ready="(board) => …" />`. Changing `options`
 * updates the board; `data` and `storageKey` are read once.
 */
export const YueBoard = defineComponent({
	name: "YueBoard",
	props: {
		options: {
			type: Object as PropType<BoardOptions>,
			default: () => ({}),
		},
	},
	emits: { ready: (_board: Board) => true },
	setup(props, { emit }) {
		const host = ref<HTMLElement | null>(null);
		let board: Board | null = null;
		onMounted(() => {
			if (!host.value) return;
			board = createBoard(host.value, props.options);
			emit("ready", board);
		});
		watch(
			() => ({ ...props.options, data: undefined }),
			({ data: _, storageKey: __, ...options }) => board?.update(options),
		);
		onBeforeUnmount(() => {
			board?.destroy();
			board = null;
		});
		return () => h("div", { ref: host, style: { height: "100%" } });
	},
});
