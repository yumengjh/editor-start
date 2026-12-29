import type { EditorStorage } from "@yumg/yueditor/storage";

/** Where the choice is kept: on this device, as a phone may not want it. */
export const PREDICT = "yueditor.agent.predict";

/** Whether it is switched on: then what asks the model is fetched at once. */
export function isPredicting(device?: EditorStorage["device"]): boolean {
	const found = device?.get(PREDICT) as { on?: unknown } | null | undefined;
	return found?.on === true;
}
