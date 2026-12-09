import { createApp, h, ref } from "vue";
import { FolioVue } from "@folio/editor/vue";

const app = createApp({
	setup() {
		const value = ref("Alpha");
		return () => h("div", null, [
			h(FolioVue, { modelValue: value.value, label: "Vue editor", "onUpdate:modelValue": (next) => { value.value = next; } }),
			h("output", null, value.value),
			h("button", { onClick: () => { value.value = "External"; } }, "Replace"),
		]);
	},
});
app.mount("#editor");
document.querySelector("#unmount").onclick = () => app.unmount();
