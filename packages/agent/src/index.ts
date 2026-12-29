/**
 * Marks in the text of Yueditor: point at places, say what to do about them.
 *
 * ```ts
 * import { createEditor } from "@yumg/yueditor";
 * import { createAgent } from "@yumg/yueagent";
 * import "@yumg/yueagent/style.css";
 *
 * createEditor("#editor", { plugins: [createAgent()] });
 * ```
 */
export type { AgentEditor } from "./editor";
export { icons } from "./icons";
export type { ChatOptions } from "./panel";
export {
	type AgentOptions,
	type AgentPlugin,
	createAgent,
	type Lines,
} from "./plugin";
export type { Tool } from "./run/host";
export type { Item, SettingStore } from "./run/settings";
export type { RunStore } from "./run/talk";
export type { ToolUse } from "./run/tried";
export type { Command, Connection, KeyStore, Run } from "./run/types";
export type { Mark, MarkPart, MarkStore, Place } from "./types";
