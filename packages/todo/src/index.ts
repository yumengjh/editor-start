/**
 * The to-dos of Yueditor as a task list:
 *
 * ```ts
 * import { createEditor } from "@yumg/yueditor";
 * import { todoPlugin } from "@yumg/yuetodo";
 * import "@yumg/yuetodo/style.css";
 *
 * createEditor("#editor", { plugins: [todoPlugin()] });
 * ```
 */
export { type TodoPlugin, type TodoPluginOptions, todoPlugin } from "./plugin";
export * from "./tasks";
