# Folio

**面向复杂文档的人机协同编辑系统**：人在正文里指出哪里要改，AI 提出改动，改动用红绿标在原来的位置，由人一处一处决定。没有接受之前，文档一个字都不变。

它也是一个可以装进自己网页的富文本编辑器，像 Notion 一样按块编辑，存成 Markdown。原生 JavaScript、React、Vue 都能接，小到评论框，大到几百万字的长文档；不用 AI 时，AI 插件不用装。

**在线体验：<https://yueditor.yumg.cn/>**，不用注册，手机上也能打开。

<p align="center"><a href="docs/images/review.webp"><img src="docs/images/review.webp" width="720" alt="一篇技术方案：文字、表格和代码的改动都用红绿标在原处，右边的卡片写着谁改的、为什么"></a></p>

- **再复杂的改动也看得清**：文字标到字，表格标到格，代码按行，图片并排；换了位置的用线连起来，必须一起改的绑在一起决定。用你自己的模型和密钥。
- **十万块也不卡**：约 500 万字的文档 0.6 秒打开，按键到显示约 5 毫秒，滚动 60 帧。见[性能](#性能)。
- **一行代码就能用**：工具栏、`/` 菜单、大纲、查找、自动保存、版本历史都装好了，不要的逐个关掉。
- **手机上也好写**：键盘上方的工具栏跟着光标变，能跨段选字、拖动选格、双指调图片。
- **数据在自己手里**：默认只存在浏览器里；要多设备同步，就接自己的后端，可以端到端加密。
- **下载得少**：首次约 195 KB（gzip，不含 React），其余用到才下载；只显示文档时约 31 KB。

Folio 是编辑器的名字，npm 上的包名是 [`@yumg/yueditor`](https://www.npmjs.com/package/@yumg/yueditor)。想看一个用它做的完整应用，有笔记本[鱼忘](https://github.com/yumengjh/yuwang)，也可以[直接打开](https://bw.yumg.cn/)。

[先试一试](#先试一试) · [用起来](#用起来) · [让 AI 改文档](#让-ai-改文档) · [版本历史和画板](#版本历史和画板) · [插件](#插件) · [性能](#性能) · [已知限制](#已知限制) · [文档](#文档)

## 先试一试

打开[演示站](https://yueditor.yumg.cn/)，写的内容只保存在你的浏览器里。

- **看 AI 怎么改**：右上角“⋯” → “审阅和试用 AI” → “模拟 AI 连着改几处”，然后逐处点 ✓ 或 ✕。
- **和 AI 对话**：点右上角的星光。默认是一个假的模型，在网页里自己回答，不花钱，也不外发。
- **换成真的模型**：点对话顶上的“假的模型” → “加一个连接…”，粘贴自己的 API key。密钥只存在这个浏览器里，网页直接连模型的服务，不经过演示站。
- **换样子**：“⋯”里可以换主题、外观和语言。

## 用起来

<p align="center"><a href="docs/images/editor.webp"><img src="docs/images/editor.webp" width="720" alt="编辑器：上面一排工具，左边是大纲，正文里有图片、待办和表格，选中的字上方浮着格式按钮"></a></p>

```bash
pnpm add @yumg/yueditor react react-dom
```

```ts
import { createEditor } from "@yumg/yueditor";
import "@yumg/yueditor/style.css";

createEditor("#editor", { storageKey: "my-doc" }); // 自动保存在浏览器里，带版本历史
```

在 React 里是一个组件：

```tsx
import { FolioEditor } from "@yumg/yueditor/react";
import "@yumg/yueditor/style.css";

<FolioEditor defaultValue="# 你好" onSave={(editor) => save(editor.getMarkdown())} />
```

容器要有高度，编辑器会撑满它。界面是用 React 写的，所以原生和 Vue 页面也要装 `react` 和 `react-dom`，但你不用写 React。[Vue 的写法](packages/folio/README.md#vue)、[用 `<script>` 引入](packages/folio/README.md#cdn-引入)和全部[配置项](packages/folio/README.md#配置项)见包文档。

> [插件](#插件)里的 AI、待办、画板和浮岛在 npm 上，包名写在表里；其余的还没有发布，要从仓库的 `packages/` 里构建。

不同的场景这样用：

| 场景 | 用什么 |
| --- | --- |
| 评论框、公告、短表单 | `layout: "compact"`，关掉用不到的按钮 |
| 笔记、知识库 | 默认配置加 `storageKey`；多设备同步接 [Node 版](packages/server/README.md)或 [Rust 版](packages/server-rs/README.md)的服务核心 |
| 让 AI 参与修改 | 加 [`agent`](packages/agent/README.md) 插件 |
| 审阅别人的修改 | 编辑器自带，[`editor.review.show()`](packages/folio/README.md#审阅改动) |
| 论文、报告 | 加 [`document`](packages/document/README.md) 插件：编号、题注、引用、分页、Word 和 PDF |
| 只显示，不编辑 | [只读渲染器](packages/folio/README.md#只读渲染器) `@yumg/yueditor/render`，可以在服务端生成 |

## 让 AI 改文档

让 AI 改一篇有表格、代码和几十个小节的文档，难的不是生成文字，而是**看清它改了什么、只留下想要的、不弄坏别的**。这里 AI 只提议，由人决定：你指出哪里要改，它把改动标在原来的位置，你逐处接受、拒绝，或者直接改它提议的字。

<table>
<tr>
<td width="50%" valign="top"><a href="docs/images/marks.webp"><img src="docs/images/marks.webp" alt="正文里标了几处，编号贴着字；右边的卡片里一处正在改，显示着步骤，另一处已经改好等着决定"></a><br><b>在原处</b>：选中几个字按 <code>⌘⇧M</code>，在卡片里写一句“改短”。过程、回答和决定都在这张卡片上，最多 3 处同时做</td>
<td width="50%" valign="top"><a href="docs/images/collab.webp"><img src="docs/images/collab.webp" alt="左边是正文，AI 的三处改动用红色标出；右边是对话，列着计划、检查和用量"></a><br><b>在对话里</b>：对整篇说要求，看它列计划、分步改、对照要求再检查一遍</td>
</tr>
<tr>
<td width="50%" valign="top"><a href="docs/images/agent-start.webp"><img src="docs/images/agent-start.webp" alt="助手第一次打开的三个瞬间：光沿着窗口流动，中间一颗星；光往下收，内容显出来；星星落进发送按钮，荡开一圈光"></a><br><b>启动动画</b>：第一次打开时才下载对话的代码，等待时是一颗星；到了以后，光收成输入框，星星落进发送按钮。0.3 秒内就到的不显示，也可以关掉</td>
<td width="50%" valign="top"><a href="docs/images/phone.webp"><img src="docs/images/phone.webp" alt="手机上的两个画面：正文里的红绿对照，底部是上一处、下一处、拒绝和接受；对话从底部升起，上面仍看得到正文"></a><br><b>手机上</b>：对照和决定都在底部，拇指够得到；对话从下面升起，正文仍看得见</td>
</tr>
</table>

- **自己的模型和密钥**：在网页里直接连，不经过服务器。
- **不用等**：AI 在改的时候你照常写；随时能停下，或者补一句“再短一点”。
- **原文后来又改了也不怕**：改的是不同的字就自动合并，改到同样的字才停下来让人选。
- **能反悔**：撤回只退那一次决定，后来写的字都在；谁改的、为什么、怎么决定的，都有记录。
- **能扩展**：技能（SKILL.md）、说明（AGENTS.md）、联网、生图、外部 MCP 工具。网页之外的 AI 也能通过 [MCP](packages/mcp-rs/README.md) 读文档、提改动。

### 每种改动都有合适的对比方式

一次改动常常同时动了文字、表格、代码和先后次序，还可能来自几个人，[开头那张图](docs/images/review.webp)就是这样。点图看大图：


<table>
<tr>
<td width="50%" valign="top"><a href="docs/images/review-code.webp"><img src="docs/images/review-code.webp" alt="代码里加了两行，改了一行，改过的部分颜色更深"></a><br><b>代码</b>：按行对比，行内再标出改了哪几个字</td>
<td width="50%" valign="top"><a href="docs/images/review-table.webp"><img src="docs/images/review-table.webp" alt="表格里加了一列，删了一行，改了两格"></a><br><b>表格</b>：加的列、删的行整条标出，其余标到格</td>
</tr>
<tr>
<td width="50%" valign="top"><a href="docs/images/review-conflict.webp"><img src="docs/images/review-conflict.webp" alt="同一段有两种改法，卡片里列出来让人选；下面一段的原文后来又改过，现在的和提议的并排"></a><br><b>互相矛盾</b>：两个人改了同样的字，或原文后来又变了，列出来选一种</td>
<td width="50%" valign="top"><a href="docs/images/review-group.webp"><img src="docs/images/review-group.webp" alt="接口改名涉及的三段都亮着，卡片上写着一起决定"></a><br><b>一起决定</b>：漏一处就会出错的，绑在一起接受或拒绝</td>
</tr>
<tr>
<td width="50%" valign="top"><a href="docs/images/review-move.webp"><img src="docs/images/review-move.webp" alt="两段换了位置，新旧位置写着同样的编号，用虚线连着"></a><br><b>换位置</b>：两头都标出来，写同样的编号，用线连着；又移又改的两样都标</td>
<td width="50%" valign="top"><a href="docs/images/review-picture.webp"><img src="docs/images/review-picture.webp" alt="旧的结构图是红底，新的结构图是绿底，左右并排"></a><br><b>图片</b>：新旧并排</td>
</tr>
</table>

这部分和 AI 无关，同事的建议、旧版本也用它显示。用法见 [`packages/agent`](packages/agent/README.md)，为什么这样设计见[设计文档](docs/design/2026-12-26-agent.md)。

## 版本历史和画板

<table>
<tr>
<td width="50%" valign="top"><a href="docs/images/versions.webp"><img src="docs/images/versions.webp" alt="版本历史的双栏对比：左边是评审前，右边是当前文档，表格、文字和代码的差异逐行对齐"></a><br><b>版本对比，双栏</b>：先找出增删改移的块，再标出字词的差异，左右对齐着滚动</td>
<td width="50%" valign="top"><a href="docs/images/versions-single.webp"><img src="docs/images/versions-single.webp" alt="版本历史的单栏对比，只留下改过的五处"></a><br><b>单栏，仅看改动</b>：没变的收起来；可以整篇、单块或逐处恢复</td>
</tr>
<tr>
<td width="50%" valign="top"><a href="docs/images/split-dark.webp"><img src="docs/images/split-dark.webp" alt="深色主题下的双栏对照：左边是 Markdown 源码，右边是渲染的结果"></a><br><b>源码和结果并排</b>：滚动和光标互相跟着；深色、浅色和两种外观随时换</td>
<td width="50%" valign="top"><a href="docs/images/board.webp"><img src="docs/images/board.webp" alt="画板：便笺、流程图和手写"></a><br><b>画板</b>：在文档里插入一块无限画布，手写、便笺、形状和连线；也能单独使用</td>
</tr>
</table>

块类型、Markdown 快捷输入、跨块选字、图片、贴纸、同步等全部功能，见[功能和限制](docs/features.md)。

## 插件

编辑器自带写作要用的基本功能，其余的用哪个装哪个，不装的不下载。插件之间互不依赖。

```bash
pnpm add @yumg/yueagent @yumg/yuetodo @yumg/float-glass
```

```ts
const todo = todoPlugin(); // 每个插件只创建一次
const agent = createAgent({ chat: true }); // 正文里的标记，和右边的对话

createEditor("#editor", { plugins: [todo, agent], skin: floatGlass });
```

| 包 | 加上什么 |
| --- | --- |
| [`agent`](packages/agent/README.md)<br>`@yumg/yueagent` | **AI**：在正文里标记、在右边对话，改动逐处审阅 |
| [`document`](packages/document/README.md) | **长文档**：标题编号、题注、引用、目录、分页预览，打开和存成 Word。演示站还没有装 |
| [`board`](packages/board/README.md)<br>`@yumg/yueboard` | **无限画布**：手写、便笺、形状和连线，放进文档或单独使用；也能[直接在文字上画](packages/board/README.md#直接在文字上画) |
| [`todo`](packages/todo/README.md)<br>`@yumg/yuetodo` | **待办**：日期、重要、步骤进度，Markdown 用 Obsidian Tasks 的写法 |
| [`math`](packages/math/README.md) | **数学公式**：打 `$x^2$` 就是行内公式，`$$` 单独一行，边写边看 |
| [`mermaid`](packages/mermaid/README.md) | **图表**：流程图、时序图、思维导图、甘特图，从现成的小图开始改 |
| [`timetable`](packages/timetable/README.md) | **课程表**：单双周、大节、撞课提醒，能贴进教务系统的课表 |
| [`outline`](packages/outline/README.md) | **目录**：在正文右边，可以收成一列短横；手机上是抽屉 |
| [`place`](packages/place/README.md) | **续读**：长文档再打开，就在上次离开的地方 |
| [`paper`](packages/paper/README.md) | **页面背景**：点阵、方格、横线或空白 |
| [`images`](packages/images/README.md) | **图床**：图片传到自己的 GitHub 仓库或 S3，能清理没人用的 |
| [`clipboard`](packages/clipboard/README.md) | **粘贴和复制**：从网页、AI 对话、Word、Excel、VS Code 粘贴时保留结构 |
| [`loading`](packages/loading/README.md) | **加载动画**：等编辑器时光标写出两行，0.3 秒内加载完就不出现 |
| [`float-glass`](packages/float-glass/README.md)<br>`@yumg/float-glass` | **整套外观“浮岛”**：毛玻璃、细线条图标，开头那张图用的就是它 |
| [`emoji`](packages/emoji/README.md)、[`fonts`](packages/fonts/README.md) | **字体**：各种设备上一样的 emoji；给手机用的宋体、仿宋、楷体 |

想自己写：新的块、按钮、面板、`/` 菜单项、快捷键和输入规则，写在一个对象里就行，见[插件接口](packages/folio/README.md#插件)和[自定义块](packages/folio/README.md#自定义块)。

## 性能

生产构建，Apple M5，Chromium 151，视口 1280 × 720：

| 指标 | 1,000 块 | 10,000 块 | 100,000 块 |
| --- | ---: | ---: | ---: |
| 打开到可编辑 | 80 ms | 117 ms | 584 ms |
| 按键到下一帧 p95 | 4.6 ms | 4.5 ms | 5.1 ms |
| 滚动 | 59.9 fps | 59.9 fps | 59.9 fps |

想自己试，打开 [10 万块的文档](https://yueditor.yumg.cn/?bench=100000)；也可以在仓库里运行 `pnpm bench`。测量方法、完整数据和优化前后的对比见[性能基线](docs/design/perf-baseline.md)。

## 已知限制

- **没有多人实时协作。** 同步是给一个人的几台设备用的：同一块两边都改过，就两个版本都保留。
- 不接后端时，数据只在当前浏览器里；没有提供上传函数时，图片和附件直接存进文档，会让它变大。
- 主要在 Chromium 上测试。Safari、Firefox 和不同的手机输入法，还需要更多真机检查。
- 手机上不能拖动排序，用工具栏的上移、下移。

完整的清单见[功能和限制](docs/features.md#已知限制)。

## 文档

- [编辑器的包文档](packages/folio/README.md)：安装、配置项、实例方法、插件、自定义块，接入前建议看[注意事项](packages/folio/README.md#注意事项)
- [功能和限制](docs/features.md)：自带的全部功能和接入的细节
- [参与开发](docs/development.md)：仓库结构、命令、部署，和每一部分为什么这样设计

在本地运行演示站，需要 Node.js 22 以上：

```bash
git clone https://github.com/yumengjh/editor-start.git
cd editor-start
corepack enable
pnpm install --frozen-lockfile
cp .env.example .env
pnpm dev                 # http://localhost:3000
```

遇到问题或有想法，欢迎提 [issue](https://github.com/yumengjh/editor-start/issues)。

## 许可证

[MIT](LICENSE)
