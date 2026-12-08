# Folio

极简、基于块的 Markdown 富文本编辑器，目前只有前端。

仓库分为两部分：

- **`packages/folio/`**：编辑器本身，一个独立的包（`@folio/editor`），不依赖 TanStack、i18next 或 Tailwind。它提供原生挂载 API `createEditor()`、React 组件 `<FolioEditor />` 和不含 UI 的核心 `@folio/editor/core`。用法、配置项和自定义方式见 [packages/folio/README.md](packages/folio/README.md)。
- **`src/`**：基于 TanStack Start 模板的演示站。它像普通项目一样通过 `@folio/editor/react` 引入编辑器（`src/components/EditorPage.tsx`），并负责路由、SEO、页面主题和语言切换。中文站点在 `/`，英文站点在 `/en`；文档自动保存在 localStorage。

编辑器不使用组件库，图标全部为内联 SVG，样式完全隔离（类名带 `fo-` 前缀）。

## 快速开始

```bash
corepack enable          # 或 npx pnpm@11.10.0
pnpm install --frozen-lockfile
cp .env.example .env
pnpm dev                 # http://localhost:3000
```

`pnpm-workspace.yaml` 中设置了 `nodeLinker: hoisted` 与 `packageImportMethod: copy`，因为在 Parallels 共享目录上 pnpm 默认的符号链接 / 硬链接安装会报 `EIO`。如果项目放在普通磁盘上，可以删除这两行。

## 功能

| 类别 | 内容 |
| --- | --- |
| 模式 | 所见即所得、双栏对照（源码 ⇄ 渲染，滚动与光标双向同步）、源码（高亮 + 行号）、预览；`Ctrl/⌘ + ⇧ + 1–4` 切换 |
| 块类型 | 正文、标题 1–6、无序 / 有序 / 待办列表（可嵌套）、引用、提示框（4 种）、代码块（语法高亮）、表格、图片、分割线 |
| 行内格式 | 粗体、斜体、删除线、行内代码、链接；选中文字出现浮动工具栏 |
| 工具栏 | 顶部固定工具栏：块类型、行内格式、列表 / 引用、插入表格 / 图片 / 分割线；源码模式下插入 Markdown 语法；项目可配置、可加自定义按钮 |
| Markdown 快捷输入 | 行首 `# ` `- ` `1. ` `[] ` `> ` `!> `，回车触发 ```` ``` ```` 与 `---`；行内 `**粗体**` `*斜体*` `` `代码` `` `~~删除~~` |
| 块操作 | `/` 斜杠菜单、`+` 插入、拖动手柄排序、块菜单（转换 / 复制 / 移动 / 删除）、`Esc` 选中块、`⇧ ↑↓` 扩选、鼠标跨块拖选 |
| 剪贴板 | 选中块复制为 Markdown + HTML；粘贴 Markdown、网页 HTML、图片（转为 data URL）；粘贴链接到选区即生成链接 |
| 其他 | 撤销 / 重做（连续输入合并为一步）、大纲、字数 / 字符 / 阅读时间统计、专注模式、打字机滚动、宽屏、衬线字体、导入 `.md`（支持拖入）、导出 Markdown / HTML |

完整快捷键：编辑器内按 `Ctrl/⌘ + /`。

## 架构

```
packages/folio/src/
├── core.ts         入口：纯逻辑（不含 React）
├── index.ts        入口：createEditor 原生挂载 + 核心
├── react.ts        入口：<FolioEditor /> + 写自定义视图需要的 hooks
├── model/          文档模型：Block / Run / Marks、行内运算、块 schema 注册表
├── markdown/       Markdown ⇄ 块（解析器由各块 schema 提供）、HTML 导出、源码行映射
├── store/          EditorStore（状态、撤销栈、焦点调度）、编辑命令、localStorage 持久化
├── i18n/           内置中英文案、翻译函数
├── blocks/         内置块：schemas.ts（纯逻辑）+ 视图（TextBlock、CodeBlock、TableBlock…）+ 斜杠菜单项
├── dom/            光标偏移、粘贴转换
├── ui/             RichText（contenteditable 核心）、BlockList、菜单、工具栏、各模式视图、实例上下文
├── FolioEditor.tsx 组件：配置解析、顶栏、存储、快捷键、实例方法
├── vanilla.tsx     createEditor()
├── define.tsx      defineBlock()：自定义块（React 组件或纯 DOM 渲染函数）
├── options.ts      配置项与 API 类型
└── style.css       全部样式（作用域内的变量与 reset）
```

要点：

- **扁平块列表**：文档是 `Block[]`，嵌套用 `props.indent` 表示。拆分、合并、移动、跨块选择都是数组操作。
- **行内内容是 `Run[]`**（文本 + marks），不是 HTML。每个文本块是一个独立的 contenteditable：普通输入走浏览器原生路径；需要改变格式的输入（例如关掉粗体后继续打字）由 `beforeinput` 接管，写入模型后重新渲染。输入法组合期间不干预。
- **Markdown 是一种序列化格式**：所见即所得侧的修改会重新生成 Markdown；源码侧的修改按原文保存并重新解析，同时尽量保留块 id。两侧都会产生“块 ⇄ 源码行”映射，供双栏对照同步使用。
- **按实例隔离**：斜杠菜单、浮动工具栏、链接输入、DOM 查询都通过实例上下文（`ui/context.ts`）完成，没有全局状态；菜单渲染进每个实例自己的浮层容器 `.folio-layer`。
- 演示站通过 `tsconfig.json` 的 `paths` 和 `vite.config.ts` 的 `alias` 把 `@folio/editor` 指向 `packages/folio/src`，和从 npm 安装的用法一致。

## 扩展一个自定义块

```ts
import { defineBlock } from "@folio/editor";

defineBlock<{ src: string }>({
	type: "video",
	defaults: () => ({ src: "" }),
	render(el, { block }) {
		el.innerHTML = `<video controls src="${block.props.src}"></video>`;
	},
	slash: { label: "视频", keywords: ["video", "视频"] },
});
```

视图也可以是 React 组件；不提供 `toMarkdown` 时，块以 ```` ```block:<type> ```` 加 JSON 的形式无损保存在 Markdown 中。详见包文档。

## 命令

| 命令 | 作用 |
| --- | --- |
| `pnpm dev` | 开发服务器 |
| `pnpm build` / `pnpm start` | 生产构建 / 运行 |
| `pnpm test` | Vitest：Markdown 往返、行内运算、编辑命令、撤销与源码同步、文案、自定义块 |
| `cd packages/folio && pnpm build` | 构建编辑器包（ESM、单文件版、样式、类型声明） |
| `pnpm typecheck` | TypeScript 检查 |
| `pnpm check` | Biome 检查（格式化可用 `pnpm biome check --write`） |
| `pnpm test:e2e` | Playwright（需先 `pnpm exec playwright install chromium`） |

## 已知限制

- 文本选择以块为单位：跨块请用块选择（`Esc`、`⇧ ↑↓`、鼠标拖选），没有跨块的字符级选区。
- 图片以 data URL 存储，大图可能超出 localStorage 配额（状态栏会提示“保存失败”）。
- 目前只保存一篇文档；没有后端、协作和版本历史。
