# 参与开发

仓库里有什么、怎么运行、怎么测和怎么部署。只是想用编辑器，看 [README](../README.md) 和[包文档](../packages/folio/README.md)就够了。

## 在本地运行

```bash
corepack enable          # 或 npx pnpm@11.10.0
pnpm install --frozen-lockfile
cp .env.example .env
pnpm dev                 # http://localhost:3000
```

`pnpm-workspace.yaml` 中设置了 `nodeLinker: hoisted` 与 `packageImportMethod: copy`，因为在虚拟机共享目录上 pnpm 默认的符号链接 / 硬链接安装会报 `EIO`。如果项目放在普通磁盘上，可以删除这两行。

在手机和电脑上试同一篇：构建时设 `VITE_SYNC_URL`（例如 `/api/yueditor`），首页的文档就和那里的[服务核心](../packages/server/README.md)同步，文字和画的都在内，每 3 秒取一次。不设时只存在各自的浏览器里，线上的演示站就是这样。演示站不带登录，这样构建的不要放到公网。

## 命令

| 命令 | 作用 |
| --- | --- |
| `pnpm dev` | 开发服务器 |
| `pnpm build` / `pnpm start` | 生产构建 / 运行 |
| `pnpm build:pages` | 静态构建到 `.output/public`，默认部署在 `/editor-start/` 子路径（`FOLIO_PAGES_BASE` 可改） |
| `pnpm bench` | 性能套件：1 千、1 万、10 万块的打开、输入、滚动和内存，结果写入 `bench/results/` |
| `pnpm test` | Vitest：Markdown 往返、行内运算、编辑命令、撤销与源码同步、BlockTree、虚拟列表、版本 diff 与存储、文案、自定义块 |
| `cd packages/folio && pnpm build` | 构建编辑器包（按需分包 ESM、单文件 ESM、CDN IIFE/UMD、样式和类型声明） |
| `cd packages/server && pnpm build` | 构建服务核心包（ESM 与类型声明；先构建编辑器包，类型声明要用它的） |
| `cd packages/board && pnpm build` | 构建画板包（ESM、CDN IIFE、样式和类型声明） |
| `cd packages/todo && pnpm build` | 构建待办插件（ESM、样式和类型声明） |
| `cd packages/timetable && pnpm build` | 构建课程表插件（ESM、样式和类型声明） |
| `cd packages/math && pnpm build` | 构建公式插件（ESM、样式、字体和类型声明） |
| `cd packages/mermaid && pnpm build` | 构建图表插件（按种类分开的 ESM、样式和类型声明） |
| `cd packages/paper && pnpm build` | 构建页面背景插件（ESM、样式和类型声明） |
| `cd packages/outline && pnpm build` | 构建目录插件（ESM、样式和类型声明） |
| `cd packages/place && pnpm build` | 构建续读插件（ESM、样式和类型声明） |
| `cd packages/images && pnpm build` | 构建图床插件（ESM、样式和类型声明） |
| `cd packages/clipboard && pnpm build` | 构建剪贴板插件（ESM 和类型声明） |
| `cd packages/loading && pnpm build` | 构建加载动画插件（ESM 和类型声明） |
| `cd packages/document && pnpm build` | 构建文档插件（ESM、样式和类型声明） |
| `cd packages/agent && pnpm build` | 构建标记和对话的插件（ESM、样式和类型声明） |
| `cd packages/float-glass && pnpm build` | 构建主题包（ESM、样式和类型声明） |
| `cd packages/server-rs && cargo test` | Rust 服务核心的单元测试；先 `cargo build --release --example serve`，`pnpm test` 就会连同与 TypeScript 核心的对照测试一起跑，否则跳过 |
| `cd packages/render-rs && node js/build.mjs && cargo test` | 重新打包 Rust 渲染用的脚本和样式，再测。改了渲染、浮岛的只读样式，或者课程表、待办、画板、文字上的笔迹、公式、图表、页面背景的样子以后都要做，先构建编辑器；结果一起提交。公式和图表还要先 `node js/fixture.mjs`，它用 Node 画出对照的样本 |
| `cd packages/script-rs && node js/build.mjs` | 重新打包 Mermaid，升级它或改了图表的 `engine.ts` 以后做；`mcp-rs` 的脚本用它自己的 `js/build.mjs` |
| `pnpm typecheck` | TypeScript 检查 |
| `pnpm check` | Biome 检查（格式化可用 `pnpm biome check --write`） |
| `pnpm test:e2e` | Playwright（需先 `pnpm exec playwright install chromium`），含 ESM 分包、CDN 单文件和慢网下载失败检查。默认测编辑器自带的外观，`E2E_SKIN=float-glass` 用浮岛再测一遍，`E2E_BROWSER=webkit` 用 Safari 的内核测（先 `pnpm exec playwright install webkit`） |

## 仓库里有什么

插件、外观和字体的包见[插件](../README.md#插件)，其余是：

- **`packages/folio/`**：编辑器本身，以 [`@yumg/yueditor`](https://www.npmjs.com/package/@yumg/yueditor) 发布到 npm，不依赖 TanStack、i18next 或 Tailwind。它提供原生挂载 API `createEditor()`、React 组件 `<FolioEditor />`、不含 UI 的核心 `@yumg/yueditor/core`，不依赖 React 的模块化入口 `@yumg/yueditor/modular`，以及只读渲染器 `@yumg/yueditor/render`（另有 `render-react`、`render-vue`、`render-server`）。用法、配置项和自定义方式见 [packages/folio/README.md](../packages/folio/README.md)。
- **`packages/server/`**：文档服务核心 `@yumg/yueditor-server`，给编辑器提供增量同步、冲突检测、服务端版本与恢复。它不是一个后端应用，而是一组嵌进宿主后端的函数：Web 标准的 `Request → Response` 处理器，可挂到 Hono、Express 等框架上，存储可用内存、SQLite（`node:sqlite`）或 PostgreSQL，鉴权由宿主决定。接入方式见 [packages/server/README.md](../packages/server/README.md)。
- **`packages/server-rs/`**：同一个文档服务核心的 Rust 实现 `yueditor-server`（尚未发布到 crates.io），协议和 SQLite 的表与上面相同，给 Rust 后端和内存小的服务器用。路由接在 axum 上，也可以不用 axum；还能存大文件（服务器的目录或 S3），端到端加密的同步要用它；还没有服务端版本和 PostgreSQL。见 [packages/server-rs/README.md](../packages/server-rs/README.md)。
- **`packages/mcp-rs/`**：让 AI agent 通过 MCP 读文档的 Rust 包 `yueditor-mcp`（尚未发布到 crates.io），和上面的服务核心一起嵌进后端，每把密钥有自己的权限，文档加密时也能用。能读、能提出改动等人接受，也能用你的说明、记忆和技能。见 [packages/mcp-rs/README.md](../packages/mcp-rs/README.md) 和[设计](design/2026-12-25-mcp.md)。
- **`packages/render-rs/`**：在 Rust 后端里把文档变成一整页 HTML 的包 `yueditor-render`（尚未发布到 crates.io），给公开的页面用，不需要 Node 或浏览器。跑的是编辑器自己的渲染代码和样式，所以和编辑器里一个样子，有深色，页面里没有脚本。见 [packages/render-rs/README.md](../packages/render-rs/README.md)。
- **`packages/script-rs/`**：上面两个 Rust 包共用的底层 `yueditor-script`：用 QuickJS 运行编辑器的脚本，有内存和时间的上限。见 [packages/script-rs/README.md](../packages/script-rs/README.md)。
- **`src/`**：基于 TanStack Start 模板的演示站。它像普通项目一样通过 `@folio/editor/react` 引入编辑器（`src/components/EditorPage.tsx`；`@folio/editor` 是指向 `packages/folio/src` 的别名），并负责路由、SEO、页面主题和语言切换。中文站点在 `/`，英文站点在 `/en`；文档自动保存在浏览器的 IndexedDB。`/board` 是单独使用的画板（`src/routes/board.tsx`），编辑器的 `/` 菜单里也有画板。整站有两种外观：浮岛和编辑器自带的，首页在右上角“⋯”里的“外观”切换，别的页面是调色板按钮，选择记在浏览器里（`src/lib/skin.ts`，第一次打开用哪种是里面的 `FIRST_SKIN`）；网址加 `?skin=float-glass` 或 `?skin=default` 可以临时指定。

编辑器不使用组件库，图标全部为内联 SVG，样式完全隔离（类名带 `fo-` 前缀）。

## 架构

```
packages/folio/src/
├── core.ts         入口：纯逻辑（不含 React）
├── index.ts        入口：createEditor 原生挂载 + 核心
├── react.ts        入口：<FolioEditor /> + 写自定义视图需要的 hooks
├── model/          文档模型：Block / Run / Marks、行内运算、块 schema 注册表
├── markdown/       Markdown ⇄ 块（解析器由各块 schema 提供）、HTML 导出、源码行映射
├── core/           BlockTree：分块 B+ 树，维护块顺序、高度与偏移（虚拟滚动和大纲用）
├── storage/        统一的存储：记录、驱动、设备上的小事，以及导出和导入
├── store/          EditorStore（状态、撤销栈、按块缓存的 Markdown、订阅）、编辑命令、IndexedDB 自动保存
├── source/         源码修改与块的对齐（保留未改动块的 id）
├── review/         提议的改动：算出、应用、和后来的文档合并（@yumg/yueditor/review，不碰页面）
├── versions/       版本：块内容哈希、分页清单、块级 diff、自动保存策略、保留与清理、存储、恢复
├── sync/           同步客户端（@yumg/yueditor/sync）：createHttpSync、离线基准、冲突处理、服务端版本；createLibrarySync：同步应用的全部文档；端到端加密、大文件、createVersionSync：同步版本历史
├── i18n/           内置中英文案、翻译函数
├── blocks/         内置块：schemas.ts（纯逻辑）+ 视图（TextBlock、CodeBlock、TableBlock…）+ 斜杠菜单项
├── dom/            光标偏移、粘贴（paste.ts 选用剪贴板格式，pasteHtml.ts、pasteText.ts 转换成块，只有基础的）、复制（copyText.ts，http 页面也能用；blockText.ts 块变成文字）
├── ui/             RichText（contenteditable 核心）、BlockList、菜单、工具栏、各模式视图、实例上下文
│   ├── virtual/    虚拟列表：高度估计、渲染窗口、滚动锚定、保留块
│   ├── selection/  跨块选区：模型、输入接管、绘制
│   ├── find/       全文查找
│   ├── versions/   历史面板与对比视图（entry.tsx 在主包，面板按需下载）
│   ├── review/     在正文里显示改动（host.ts 在主包，其余按需下载）
│   ├── plugins/    插件：收集各项、面板、快捷键、按钮位置
│   ├── keyboard/   手机键盘工具栏：场景与按钮、面板、键盘高度（按需下载）
│   ├── LazyPart.tsx 按需下载部分的加载提示、失败提示与重试
│   └── lazyImport.ts 下载失败后可重试的 import()
├── modular/ features/  模块化入口：DOM 编辑底座与按子路径导入的功能、界面
├── FolioEditor.tsx 组件：配置解析、顶栏、存储、快捷键、实例方法
├── vanilla.tsx     createEditor()
├── plugin.ts       插件的类型与 installPlugin()（不含 React）
├── define.tsx      defineBlock()、extendBlock()：自定义块与扩展已有的块（React 组件或纯 DOM）
├── options.ts      配置项与 API 类型
└── style.css       全部样式（作用域内的变量与 reset）

packages/server/src/
├── core.ts         createServerCore：推送、拉取、冲突判断、导入、维护、版本与恢复
├── fetch.ts hono.ts  Web 标准处理器与 Hono 适配（不依赖 Hono 本身）
├── versions.ts     服务端版本：复用编辑器的版本存储，存储接口是 KVStore
├── order.ts cursor.ts validate.ts  排序键、游标、请求校验
└── storage/        存储：内存、SQL（SQLite / PostgreSQL）、node:sqlite 执行器、一致性测试套件

packages/server-rs/
├── src/core.rs     ServerCore：推送、拉取、冲突判断、清理
├── src/http.rs     axum 路由（feature `axum`）
├── src/blobs/      大文件：上传、下载、清理，存在目录或 S3（feature `s3`）
├── src/validate.rs canonical.rs order.rs cursor.rs  请求校验、块哈希、排序键、游标，结果与 TypeScript 核心一致
├── src/storage/    存储接口 DocStore，内存与 SQLite（feature `sqlite`）
├── examples/serve.rs  试用和对照测试用的小服务
└── conformance.test.ts  把同样的请求发给两个核心，比较回答

packages/todo/src/
├── plugin.ts       todoPlugin()：插件对象，状态按编辑器分开
├── tasks.ts dates.ts  入口 /tasks：从块里取出待办、分组、日期计算
├── markdown.ts     `📅 2026-12-30 ⏫` 的读写
├── finished.ts     哪些已完成的待办可以收起
├── panel.ts        日期面板
└── style.css       全部样式（`yt-` 前缀）

packages/timetable/src/
├── plugin.ts       timetablePlugin()：插件对象
├── schema.ts markdown.ts  存成 Markdown、HTML 和文字；MCP 也用，不碰界面
├── model.ts lessons.ts    入口 /lessons：周数、单双周、某一天的课、现在和下一节
├── import.ts       读教务系统的课表和校历
├── view.ts         周表、一天、换周、拖着选
├── card.ts settings.ts layer.ts  加课、设置和导入的卡片
└── style.css       全部样式（`tt-` 前缀）

packages/math/src/
├── plugin.ts panel.ts signs.ts  mathPlugin()：插件对象、写公式的面板、常用符号
├── engine.ts       唯一画公式的地方，入口 /reader 也用；不碰 DOM
├── format.ts schema.ts tools.ts  Markdown 读写、块和行内的定义、给 AI 的工具
├── paste.ts        从网页的公式里取回源码
└── math.css editor.css  公式的样子 / 编辑时才要的

packages/mermaid/src/
├── plugin.ts panel.ts view.ts samples.ts  mermaidPlugin()：插件对象、源码面板、块、九种现成的图
├── engine.ts       唯一画图的地方，也管颜色和安全设置；不碰 DOM
├── load.ts all.ts  用到时才下载 / 一次全装上（服务端）
├── format.ts schema.ts tools.ts  Markdown 读写、块的定义、给 AI 的工具
└── mermaid.css editor.css  图的颜色 / 编辑时才要的

packages/paper/src/
├── plugin.ts       paperPlugin()：插件对象、设置里的那一行、全选删除时留住背景
├── schema.ts       块的定义，入口 /reader 也用；不碰 DOM
└── style.css       三种图案（`yp-` 前缀）

packages/outline/src/
├── plugin.ts       outlinePlugin()：插件对象、按钮、设置里的两行
├── view.ts         一个编辑器里的全部：什么时候出现什么，谁开着
├── fit.ts rows.ts  多宽放什么、哪些标题列出来；只有数字，不碰 DOM
├── list.ts dashes.ts drawer.ts pages.ts  列表 / 短横和卡片 / 抽屉 / 宿主的页
├── go.ts prefs.ts  跳过去、闪一下 / 选了什么，存在哪里
└── style.css       （`yol-` 前缀）

packages/place/src/
├── plugin.ts       placePlugin()：插件对象、设置里的那一行
├── follow.ts       打开时去哪里、什么时候记、什么时候提示
├── kept.ts         记什么、怎么找回来、存在哪里；不碰 DOM
└── hint.ts style.css  底部的提示（`ypl-` 前缀）

packages/clipboard/src/
├── plugin.ts       clipboardPlugin()：插件对象
├── read.ts         剪贴板里用哪一种格式；代码编辑器
├── html.ts text.ts 网页、AI 对话、Word 的 HTML，和纯文字 → 块
├── table.ts        纯文字里的表格：制表符分隔的，和只选中一部分的 Markdown 表格
├── guess.ts        没有任何标记的文字里的标题、表格和代码；label.ts 代码上方的标题栏文字
├── source.ts       写成文字的 HTML
└── copy.ts         复制出去的样式

packages/loading/src/
├── index.ts        loadingPlugin() 和 beginLoading()
├── wait.ts         什么时候出现、盖在哪里、什么时候接上、怎么收掉
└── writing.ts      光标和两行：等待时的一轮，和移到标题后面

packages/document/src/
├── plugin.ts       documentPlugin()：插件对象，块、按钮、面板都从这里接上
├── state.ts        一个编辑器的编号和样式表，文档变了就重算
├── resolve.ts styles.ts markdown.ts  入口 /model：编号和检查、样式、读写，不碰 DOM
├── panels.ts side.ts  样式和引用的面板，右侧的“文档”
└── style.css       全部样式（`yd-` 前缀），引用用的零宽字体由 tools/zero-font.py 生成

packages/agent/src/
├── plugin.ts       createAgent()：插件对象，状态按编辑器分开
├── places.ts text.ts  位置、范围的级别、引用的原文、断句
├── follow.ts       正文改了以后标记在哪里
├── state.ts        标记的加、改、去掉，保存和合并
├── card.ts         卡片
├── picking.ts      连着标，底部那一条
├── panel.ts        对话放进编辑器的侧面板，第一次打开才下载
├── loading.ts      下载对话时的星光，单独下载
├── chat/           对话的界面：输入框、过程、回答、连接、历史、设置；只认 run/types.ts 里的 Talk
├── run/            不带界面的部分：talk.ts 总装，proposals.ts 进审阅，tools.ts context.ts 工具和给模型的话，
│                   schedule.ts log.ts 先后和记录，connect.ts services.ts 连接，pi.ts 循环（发出去时才下载），
│                   settings.ts 设置的存储，skills.ts mcp.ts web.ts pictures.ts 技能、外部工具、联网、生图，
│                   own.ts 只有助手有的工具，budget.ts 上下文放不下时去掉什么，
│                   predict.ts 自动预测
└── style.css chat.css  全部样式（`ya-` 前缀）

packages/board/src/
├── index.ts        入口：createBoard、openBoard、数据与导出
├── block.ts        入口：编辑器的画板块（点开时才下载画板）
├── page.ts         入口：直接在文字上画的插件（按下画笔才下载 page/mode.ts）
├── page/           画在文字上的东西：数据与 HTML、挂在哪一段、画的时候的手势，lay.ts 跟着字走，
│                   compare.ts 对照，hand.ts 手绘的圈和线，draw.ts 助手的工具
├── react.tsx vue.ts render.ts  入口：组件封装；只生成 SVG，不含编辑代码
├── open.ts         openBoard：全屏打开
├── core/           纯逻辑：数据模型与检查、笔迹、几何、文字换行、绘制图元、SVG、编辑、撤销栈
├── view/           scene.ts 和 arrange.ts 是画板和文字上共用的（选中、添加、写字、拖动、连线），其余是画布、输入、图片与保存
├── ui/             工具条、面板、菜单、图标、颜色；inspector.ts 是选中以后的小条，两边共用
└── style.css       全部样式（`yb-` 前缀）
```

要点：

- **扁平块列表**：文档是 `Block[]`，嵌套用 `props.indent` 表示。拆分、合并、移动、跨块选择都是数组操作。
- **行内内容是 `Run[]`**（文本 + marks），不是 HTML。每个文本块是一个独立的 contenteditable：普通输入走浏览器原生路径；需要改变格式的输入（例如关掉粗体后继续打字）由 `beforeinput` 接管，写入模型后重新渲染。输入法组合期间不干预。
- **按需工作**：Markdown 按块缓存，只在需要时（保存版本、导出、切换到源码）生成；变化通知带上改动的块 id，订阅按块 id 区分，打一个字只重绘一个块。
- **块级版本**：每个块按内容算哈希，版本是块哈希的分页清单，相同的块只存一份；对比时先比清单找出增删改移，再只对改动的块做字词级 diff。
- **Markdown 是一种序列化格式**：所见即所得侧的修改会重新生成 Markdown；源码侧的修改按原文保存并重新解析，同时尽量保留块 id。两侧都会产生“块 ⇄ 源码行”映射，供双栏对照同步使用。
- **按实例隔离**：斜杠菜单、浮动工具栏、链接输入、DOM 查询都通过实例上下文（`ui/context.ts`）完成，没有全局状态；菜单渲染进每个实例自己的浮层容器 `.folio-layer`。
- 演示站通过 `tsconfig.json` 的 `paths` 和 `vite.config.ts` 的 `alias` 把 `@folio/editor` 指向 `packages/folio/src`，和从 npm 安装的用法一致。

## 扩展一个自定义块

```ts
import { defineBlock } from "@yumg/yueditor";

defineBlock<{ src: string }>({
	type: "video",
	defaults: () => ({ src: "" }),
	render(el, { block }) {
		const video = document.createElement("video");
		video.controls = true;
		video.src = block.props.src; // 用属性赋值，不要拼进 innerHTML
		el.replaceChildren(video);
	},
	slash: { label: "视频", keywords: ["video", "视频"] },
});
```

画板就是这样接进来的，它在单独的包里，编辑器不依赖它：

```ts
import { boardBlock } from "@yumg/yueboard/block";
import "@yumg/yueboard/style.css";

defineBlock(boardBlock());
```

给已有的块加字段和外观，或者还要加按钮、面板、快捷键，写成插件，待办插件就是这样：

```ts
import { todoPlugin } from "@yumg/yuetodo";
import "@yumg/yuetodo/style.css";

createEditor(el, { plugins: [todoPlugin()] });
```

视图也可以是 React 组件；不提供 `toMarkdown` 时，块以 ```` ```block:<type> ```` 加 JSON 的形式无损保存在 Markdown 中。接口的完整说明见[包文档的“插件”](../packages/folio/README.md#插件)。

## 演示站的其他页面

| 路径 | 是什么 |
| --- | --- |
| [`/`](https://yueditor.yumg.cn/)、[`/en`](https://yueditor.yumg.cn/en) | 首页，中文和英文，见[先试一试](../README.md#先试一试)。装了 AI、待办、剪贴板、加载动画、画板、文字上的画笔和浮岛 |
| [`/trial`](https://yueditor.yumg.cn/trial) | 给 AI 的标记和审阅它的改动，十一篇编的笔记，“⋯”里可以模拟 AI 接着改。只有中文，手机上也能试；笔记不保存，刷新就回到最初。首页没有链接过去 |
| [`/trial#mark`](https://yueditor.yumg.cn/trial#mark) | 其中专门试标记和对话的一篇，同样默认是假模型。别的直接打开也是 `#` 加名字：`meeting`、`since`、`polish`、`trip`、`moves`、`house`、`rewrite`、`code`、`two`、`long` |
| [`/board`](https://yueditor.yumg.cn/board) | 单独使用的画板；`?lang=en` 是英文 |
| [`/render`](https://yueditor.yumg.cn/render) | 只读渲染器，没有编辑器的代码；参数写在 `src/routes/render.tsx` 开头 |
| `/health` | 服务是否活着，返回 `{"status":"ok"}`，给测试和监控用 |

首页的参数：`?bench=100000` 载入一篇 10 万块的生成文档，不读写自己的文档，也不装 AI；`?readOnly=1` 只读；`?header=1` 显示编辑器自带的顶栏，不用首页的“⋯”（测试用）。`?skin=float-glass` 或 `?skin=default` 临时换外观，`/board`、`/render` 也认；`/trial` 固定用浮岛。

## 部署

网站由 Vercel 从 `main` 部署，不再通过 GitHub Pages 自动发布。推送到 `main` 不再自动跑 CI，检查在本地跑；需要时在 GitHub 的 Actions 页面手动运行 CI，提 Pull Request 时仍会自动运行。从 `main` 打与包版本一致的 `v*` tag 会通过 npm Trusted Publishing 发包。插件用 Actions → 发布插件 手动发，见[发包](../packages/folio/README.md#发包)。

两样会让演示站部署失败、而本机看不出来的事，都是 pnpm 11 的安装检查：

- **不装发布不到一天的包。** 锁文件里有这样的包，安装就报 `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION`。本机刚装过的会记着检查结果，不再报。不要关掉这个检查，用早一点的版本，或等满一天。
- **没有表过态的安装脚本会报错退出**（`ERR_PNPM_IGNORED_BUILDS`）。在 `pnpm-workspace.yaml` 的 `allowBuilds` 里写明 `true` 或 `false`；`protobufjs` 的脚本只看版本号，写的是 `false`。

加了依赖，推送之前在一份干净的克隆里用新的缓存试一次：`CI=1 pnpm install --frozen-lockfile --cache-dir <空目录>`，再 `CI=1 VERCEL=1 pnpm build`。

## 设计文档

- [文档服务核心（Server Core）](design/2026-12-10-server-core.md)：定位与边界、`blocks/v1` 模型、增量同步与冲突表、服务端版本与恢复、策略与鉴权、存储接口、客户端、以后怎么接 CRDT；Rust 实现，以及不打开编辑器时怎么同步整个应用
- [加密、大文件和同步的选项](design/2026-12-24-encrypted-sync.md)：服务端能看到什么、密钥、块怎么封、大文件接口 `blobs/v1`、版本历史和贴纸怎么同步、冲突副本
- [分包、按需加载与加载失败的处理](design/2026-12-10-code-splitting.md)：拆成哪些文件、什么时候下载、哪些能配置、网络慢和下载失败时的界面、编辑器本身的加载与服务端渲染、模块化入口、检查方法
- [移动端键盘工具栏与原生 app 接入](design/2026-12-23-mobile-keyboard-toolbar.md)：网页版的布局、按钮顺序与键盘处理（已实现），原生工具栏的接口与消息协议（设计）
- [表情的样式、贴纸与图片裁剪](design/2026-12-23-emoji-and-stickers.md)：表情字体的格式、按需下载的分组和各系统的差别；贴纸的数据、操作和面板接口；裁剪、抠图、压缩的做法。
- [画板（Yueboard）](design/2026-12-23-board.md)：为什么是独立的包、绘制与笔迹的存法、在文档里全屏编辑、有意没做的部分
- [在文字上画](design/2026-12-30-page-ink.md)：为什么不是画板的一种模式、插件怎么接管整页、笔迹挂在哪一段、换了宽度怎么还对着字、手势、试过不行的和已知的不足
- [助手怎么在文档里画](design/2026-12-30-ai-drawing.md)：让模型说“在哪句话旁边”，位置由程序算，看不懂图的模型也能用；怎么找空地方、真模型试出来的问题、现状和已知的缺陷
- [插件接口与待办插件](design/2026-12-24-plugins.md)：为什么给已有的块加内容而不是另做一种、哪些整页生效、插槽和面板怎么摆放、隐藏块的规则、没有采用的做法
- [在正文里审阅改动](design/2026-12-25-review.md)：改动的格式、为什么不放进文档、原文后来变了怎么办、和虚拟滚动及光标怎么相处
- [复盘：在正文里审阅改动](design/2026-12-25-review-retro.md)：出过哪些问题、为什么、以后怎么避免
- [编辑器里的 AI：标记和对话](design/2026-12-26-agent.md)：标记和执行为什么分开、正文旁边的卡片和右侧的对话怎么共用一份上下文、几处同时怎么办、流式和思考、保存和同步、怎么接到审阅、哪些模型服务能从网页直接连、逐条验收的清单；能点的原型在 `prototypes/agent/index.html`
- [文档系统：审计与方案](design/2026-12-26-document.md)（第一版能用了，没有装到演示站）：标题编号、样式、题注、引用、分页、模板、DOCX 怎么用插件做；现在有什么、缺什么，数据模型、Markdown 写法、分阶段和验收
- [存储，导出和导入](design/2026-12-28-storage.md)：为什么由核心给统一的接口而不是插件各存各的、数据分哪三层、密钥怎么对待、导出分哪几类、导入时合并还是覆盖、还没有做的
- [加载动画](design/2026-12-27-loading.md)：编辑器的和 AI 助手的各放在哪个包、怎么赶在编辑器之前开始、怎么接到标题和输入框、量过的帧数、试过没用的版本
- [接着上次的地方读](design/2027-01-01-reading-place.md)：记什么、存在哪里、几台设备怎么办、核心加了什么
- [目录插件](design/2027-01-01-outline.md)：为什么由插件接管、核心加了什么、短横和抽屉的手感怎么定的、试过不行的；先做的样品在 `prototypes/outline/index.html`
- [字体像语雀，字重可以调](design/2027-01-01-weight.md)：语雀用的是什么字体、哪些没有照搬、为什么只给四种粗细、标题字重为什么是设置
- [浮岛主题包与外观接口](design/2026-12-24-float-glass-theme.md)：为什么加 `skin` 选项、哪些没有采用、样式怎么组织
- [浮岛毛玻璃（Float Glass）UI 设计规范](design/float-glass-ui.md)：画板的界面风格，给其他项目和 agent 复用：令牌、组件、弹层、动效、图标、检查清单，以及画板全部功能与细节
- [超大文档编辑设计](design/2026-12-08-large-doc-collab-design.md)：块模型、虚拟滚动、版本与块级 diff、跨块选区与输入法；协作部分只是预留
- [输入法与跨块选区原型](design/ime-spike.md)：原型结论与手测清单（`prototypes/ime-selection/index.html`）
- [性能基线](design/perf-baseline.md)
