import { createElement as h, useState } from "react";
import { createRoot } from "react-dom/client";
import { FolioModular } from "@folio/editor/modular-react";

const root = createRoot(document.querySelector("#editor"));
function App() {
	const [value, setValue] = useState("Alpha");
	return h("div", null,
		h(FolioModular, { value, label: "React editor", onChange: (event) => setValue(event.html) }),
		h("output", null, value),
		h("button", { onClick: () => setValue("External") }, "Replace"));
}
root.render(h(App));
document.querySelector("#unmount").onclick = () => root.unmount();
