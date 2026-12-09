# 模块化编辑器：接入、配置与操作

适用于公开 npm 包 `@yumg/yueditor@0.1.0` 的模块化入口。它是一套独立的轻量编辑器，基于浏览器的 contentEditable 原生命令，没有块模型、标题、拖动手柄、选中浮动工具栏、斜杠菜单和 Markdown 快捷输入。需要这些界面时，用完整编辑器并按[场景开关功能](../packages/folio/README.md#按场景开关功能)配置（含 `layout: "compact"` 输入框样式）；只要一个不带 React 的最小输入框时才用本页的入口。完整编辑器的配置（虚拟滚动、版本库、双栏、原有工具栏）仍见[完整组件 README](../packages/folio/README.md)，不适用于本页。维护者可读[分包设计与改动记录](design/modular-editor.md)。

## 1. 选入口并安装

| 使用场景 | 导入 | 还需要安装 |
| --- | --- | --- |
| 原生 DOM、纯 HTML、其他框架手动挂载 | `@yumg/yueditor/modular` 的 `createModularEditor` | 无框架依赖 |
| React | `@yumg/yueditor/modular-react` 的 `FolioModular` | 宿主已有 React / React DOM 即可 |
| Vue 3 | `@yumg/yueditor/vue` 的 `FolioVue` | 宿主已有 Vue 即可，不需要 React |
| 仍要完整的长文档工作台 | `@yumg/yueditor/load-full` 的 `mountFullEditor` | React / React DOM，按需导入 `@yumg/yueditor/style.css` |

```sh
npm install @yumg/yueditor@0.1.0
```

## 2. 完整基础配置表

不存在一个把工具都打开的 `preset` 或 `theme` 参数。**功能和 UI 由 `extensions` 选择，CSS 由宿主另行导入**。三个入口的公共项一致：

| 配置项 | 类型 / 默认值 | 如何使用 |
| --- | --- | --- |
| `extensions` | `readonly EditorExtension[] = []` | 挂载时注册功能或 UI。空数组是纯文本，不请求可选功能；运行中换扩展需要重新挂载 |
| `label` | `string = "Editor"` | 编辑区的无障碍名称，不会显示可见字段标题 |
| `placeholder` | `string = ""` | 空编辑区提示；不导入默认 CSS 时，宿主需自行渲染 |
| `readOnly` | `boolean = false` | 禁止原生编辑与格式操作；内置工具栏 CSS 会在只读时隐藏工具栏。自绘控件需跟着禁用或隐藏 |

各入口另有以下参数与事件：

| 入口 | 参数 / 事件 | 类型与行为 |
| --- | --- | --- |
| 原生 | `target` | `HTMLElement \| string`，必填；字符串是选择器 |
| 原生 | `text`、`html` | 可选初值，均为字符串。给了 `html` 时优先；否则取 `text` 或空字符串。纯文本模式会舍弃 HTML 格式 |
| 原生 | `onChange` | `({ text, html }) => void`，用户编辑后触发；初始化、`setText` 和默认的 `setHTML` 不回调 |
| React | `value`、`defaultValue` | 可选 HTML 字符串；给 `value` 是受控模式，优先于只在初次挂载读取的 `defaultValue` |
| React | `className` | 可选字符串，给宿主容器加类名 |
| React | `onChange`、`onReady`、`onError` | 分别接收 `{ text, html }`、就绪后的实例、初始化错误 |
| Vue | `modelValue` / `v-model`、`defaultValue` | 可选 HTML 字符串；`modelValue` 优先，`defaultValue` 只作初值 |
| Vue | `update:modelValue`、`change`、`ready`、`error` | 分别收到 HTML、`{ text, html }`、就绪后的实例、初始化错误；组件引用也暴露 `editor` |

React 和 Vue 都可更新 `label`、`placeholder`、`readOnly` 和受控值；编辑器扩展配置设在挂载阶段。换配置时，先保存 `getHTML()`，用新 `key` 挂载，再传回初值。若切成纯文本，格式会丢失。

## 3. 功能与 UI 配置表

下表路径均相对于 `@yumg/yueditor/`。**列出某个按钮不等于装上它的命令**，两者都要显式选择。

| 子路径 | 配置参数和默认值 | 装上后可做什么 |
| --- | --- | --- |
| `features/formatting` | `formatting(marks = ["bold", "italic", "strike"])`，支持 `bold`、`italic`、`strike`、`underline` | 只注册所列格式；加粗、斜体、下划线支持 Ctrl/⌘ + B/I/U。首次调用才加载命令实现 |
| `features/lists` | `lists(kinds = ["bulletList", "orderedList"])` | 按配置支持无序或有序列表；首次使用列表命令才加载实现 |
| `features/links` | `links()`，无参数 | `run("link", url)` 或 `run("unlink")`；没有默认 URL 输入框，宿主提供地址。接受显式的 HTTP、HTTPS、mailto URL |
| `features/markdown` | `markdown()`，无参数 | `await run("exportMarkdown")` 返回 Markdown 字符串；调用时才加载序列化器。不等同于完整编辑器的 Markdown 输入模式 |
| `features/snapshots` | `snapshots()`，无参数 | `saveSnapshot`、`restoreSnapshot`、`compareSnapshot` 接收快照名；快照保存在当前实例内存里，只有对比时才加载 diff |
| `features/toolbar` | `toolbar(items)`，必填数组；`[]` 不渲染按钮但仍会装载工具栏模块 | 顶部工具栏，不是选中悬浮栏。安装扩展时加载 UI，依赖的编辑命令仍可在首次点击时再加载 |
| `features/counter` | `counter(label = "characters")` | 在编辑区下方显示 Unicode 码点数（含空白；组合表情可能计为多个）；挂载时加载计数 UI，可单独导入其 CSS |

`ToolbarItem` 的全部字段：

| 字段 | 类型 | 含义 |
| --- | --- | --- |
| `command` | `string`，必填 | 已安装的命令名；未知命令调用时会报错 |
| `label` | `string`，必填 | 无障碍名称、提示文字；文字模式下也用作按钮内容 |
| `value` | `string`，可选 | 转交给 `editor.run(command, value)` 的固定值，如链接 URL |
| `appearance` | `"icon" \| "text"`，默认使用内置图标（若有） | 已知格式命令可选文字；没有内置图标的命令回退到文字。**0.1.0 不支持向默认按钮直接传自定义 SVG**，自绘请用宿主工具栏 |

### 自定义扩展对象

| 字段 | 类型 / 默认行为 |
| --- | --- |
| `id` | `string`，必填。同一编辑器中必须唯一 |
| `rich` | `boolean`，可选；没有任何扩展设为 `true` 时，编辑区保持纯文本 |
| `setup(editor)` | 必填，可同步或异步。接收实例，可注册命令、挂载元素或订阅内容；返回函数用于销毁时清理 |

### CSS 变量与默认值

| 变量 | 默认值 |
| --- | --- |
| `--fo-modular-border` | `#8e93a262` |
| `--fo-modular-focus` | 输入区默认 `#5b74d8`；工具栏按钮焦点环未配置时用 `currentColor` |
| `--fo-modular-min-height` | `5.5em` |
| `--fo-toolbar-bg` | 当前文字颜色的 4%，混入透明 |
| `--fo-toolbar-active-fg` | `currentColor` |
| `--fo-toolbar-active-bg` | 当前文字颜色的 12%，混入透明 |
| `--fo-toolbar-active-border` | 当前文字颜色的 18%，混入透明 |

## 4. 三种操作方式

### 纯文本：不开任何扩展

```js
import { createModularEditor } from "@yumg/yueditor/modular";

const editor = createModularEditor("#comment", {
  label: "评论正文",
  placeholder: "写下你的想法…",
  extensions: [],
});
await editor.ready;
console.log(editor.getText()); // 表单提交时读取
// 页面卸载时：editor.destroy()
```

这段代码不引入框架、功能、工具栏、图标或包 CSS。若要默认输入区边框和占位样式，可由构建工具另行导入 `@yumg/yueditor/modular.css`。

### 默认 UI：单独选择功能和按钮

```js
import { createModularEditor } from "@yumg/yueditor/modular";
import { formatting } from "@yumg/yueditor/features/formatting";
import { toolbar } from "@yumg/yueditor/features/toolbar";
import "@yumg/yueditor/modular.css";
import "@yumg/yueditor/features/toolbar.css";

const editor = createModularEditor("#editor", {
  label: "评论正文",
  extensions: [
    formatting(["bold", "italic"]),
    toolbar([
      { command: "bold", label: "加粗" },
      { command: "italic", label: "斜体", appearance: "text" },
    ]),
  ],
});
await editor.ready;
```

默认 CSS 可以完全不导入。只换配色时，给 `.fo-modular` 设置 `--fo-modular-border`、`--fo-modular-focus`、`--fo-modular-min-height`，工具栏用 `--fo-toolbar-bg`、`--fo-toolbar-active-fg`、`--fo-toolbar-active-bg`、`--fo-toolbar-active-border`。若用自定义 CSS，可对 `.fo-m-surface`、`.fo-m-toolbar` 写自己的规则。浏览器不经过构建时用 `<link rel="stylesheet">` 导入实际 CSS 文件。

### 自绘 UI：配置功能，不导入工具栏

```html
<button id="bold" type="button">加粗</button>
<div id="editor"></div>
```

```js
import { createModularEditor } from "@yumg/yueditor/modular";
import { formatting } from "@yumg/yueditor/features/formatting";

const editor = createModularEditor("#editor", {
  extensions: [formatting(["bold"])],
});
await editor.ready;
const button = document.querySelector("#bold");
button.addEventListener("mousedown", event => event.preventDefault());
button.addEventListener("click", async () => {
  if (editor.hasCommand("bold")) await editor.run("bold");
});
```

宿主可将按钮换成自己的 SVG、组件库或文本，并自行处理焦点和选中态。React 可在 `onReady`、Vue 可在 `@ready` 拿到同一个实例 API。示例里会在宿主侧监听 DOM 选区，并非 SDK 已经有一套可跨框架订阅的格式状态 API。

## 5. 实例 API 速查

| 调用 | 用途 |
| --- | --- |
| `ready: Promise<void>`、`destroy()` | 等扩展装载；卸载时清理 DOM、事件和已注册命令 |
| `getText()`、`getHTML()`、`getContent()` | 分别读纯文本、规范化 HTML、或 `{ text, html }` |
| `setText(value)`、`setHTML(value, { notify?: boolean })` | 覆盖内容。需要让 `setHTML` 触发宿主 `onChange` 时显式传 `notify: true` |
| `update({ label?, placeholder?, readOnly? })`、`focus()` | 更新这三个属性，或将焦点给编辑区 |
| `hasCommand(name)`、`run(name, value?)` | 检查和执行已安装命令，返回 `Promise<unknown>` |
| `registerCommand(name, run)` | 注册自定义命令，返回注销函数；不可重名 |
| `subscribe(listener)` | 订阅派发的内容变化并返回取消订阅函数；不是光标或选区状态监听 |
| `mount("before" \| "after", node)` | 插入自定义 DOM，返回卸载函数 |
| `element`、`surface`、`native(command, value?)` | 容器、可编辑 DOM 和更底层的浏览器命令；常规宿主应优先用 `run` |

## 6. 真实运行源码和检查方法

- [原生 HTML / ESM 源码](https://yueditor-demo.yumg.cn/source/index.html.txt)
- [React 自绘工具栏源码](https://yueditor-demo.yumg.cn/source/react.html.txt)
- [Vue 无头配置源码](https://yueditor-demo.yumg.cn/source/vue.html.txt)

也可对每个演示页面直接 **查看网页源代码**。打开 DevTools → Network，勾选 Disable cache：以评论进入时不应下载列表、Markdown；切公告时才加载这些扩展，点击导出才加载序列化器；切「纯文本」重新打开页面，工具栏、格式模块和 React 自绘图标都不应请求。原生页不会请求 React 或 Vue 的运行时。

IIFE/UMD 是无构建的 DOM 核心入口：`dist/folio.iife.js` 或 `dist/folio.umd.js` 暴露 `window.Folio.createModularEditor`，CommonJS 可 `require("@yumg/yueditor/umd")`。要按需选择可选扩展，用对应的 ESM 子路径；不要用内置 React 的完整版 standalone 代替模块入口。
