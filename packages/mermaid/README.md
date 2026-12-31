# @yumg/yuemermaid

[`@yumg/yueditor`](../folio/README.md) 的图表：流程图、时序图、思维导图、甘特图……用 [Mermaid](https://mermaid.js.org) 写，文档里直接是图。

- **从一张能用的图开始**：新建时有 9 种现成的小图可选，改几个字就行，不用先背语法。
- **边写边画**：点图，旁边打开源码，图跟着变。写到一半读不懂时留着上一张，停手以后才说第几行有什么问题，点一下就到那里。
- **处处一样**：编辑器、预览、只读渲染、公开网页（Rust）由同一个函数画，SVG 逐字相同。深色、浅色是同一张图，跟着页面变。
- **不拖慢别人**：没有图的文档只多 3 KB；有图时按种类下载，一种 170–210 KB（压缩后）。
- **带得走**：Markdown 里就是 ` ```mermaid `，GitHub、Obsidian、思源都认。
- **AI 会画**：助手和 MCP 能读、写、改，画不出来的会被退回去，说明在第几行。

为什么这样做见[设计](../../docs/design/2026-12-30-mermaid.md)。

> 还没有发布到 npm。目前可以在本仓库里从 `packages/mermaid/src` 引入，或先构建出 `dist`（`pnpm --dir packages/mermaid build`）。

## 使用

```ts
import { createEditor } from "@yumg/yueditor";
import { mermaidPlugin } from "@yumg/yuemermaid";
import "@yumg/yueditor/style.css";
import "@yumg/yuemermaid/style.css";

const mermaid = mermaidPlugin(); // 只创建一次，几个编辑器可以共用
createEditor("#editor", { plugins: [mermaid] });
```

没有选项。Mermaid 分成很多小文件，由你的打包工具原样带上，第一次遇到图时才下载。

### 怎么插入

| | |
| --- | --- |
| `/图表` 和“＋” | 新建并打开 |
| 打 ` ```mermaid ` | 打完最后一个字母就变成图表并打开，不用按回车；撤销一次变回打的字 |
| 粘贴 | Markdown 里的，网页上写明是 mermaid 的代码块，思源的 Mermaid 块 |
| 已有的代码块 | 语言是 `mermaid` 的，选中后有“画成图” |

### 编辑

第一下选中，再点一下打开。选中时上面有工具条：编辑、复制源码。画不出来时“编辑”的图标变成提醒，提示就是错在哪里。

| 按键 | |
| --- | --- |
| `⌘/Ctrl + Enter`、`Esc`、点别处 | 完成，写进文档，是一步撤销 |
| `Enter` | 换行，保持缩进 |
| `Tab` / `Shift + Tab` | 缩进、退回，可以选中几行一起 |
| `⌘/Ctrl + Shift + E` | 打开选中的图表 |

太宽的图最多缩到六成，再宽就左右滑，字不会小到看不清。编辑时图太高，会缩到面板旁边放得下。

## 样式

颜色从编辑器的变量来，换主题、换外观不用重画。要单独改，在 `.fo-mermaid` 上设 `--mermaid-*`，有哪些见 `src/mermaid.css`。源码里自己写了 `theme` 或 `themeVariables` 的，照它的颜色画，并垫一张白色（或深色）的底，不然深色页面上看不清。

思维导图、时间线、Git 分支的彩色是画进图里的，深浅两种页面上相同。

## 只显示，不编辑

```ts
import { installPlugin } from "@yumg/yueditor/core";
import { mermaidReader } from "@yumg/yuemermaid/reader"; // 不碰 DOM
import "@yumg/yuemermaid/style.css";

installPlugin(mermaidReader); // renderDocument、<FolioView> 会在需要时下载 Mermaid
```

服务端要先等它下载好，两种办法：

```ts
import { loadBlocks, renderToHtml } from "@yumg/yueditor/render-server";
await loadBlocks(blocks); // 只装这些图用得到的
renderToHtml({ blocks });

import "@yumg/yuemermaid/all"; // 或者一次全装上，之后都不用等
```

后端是 Rust 的，[`yueditor-render`](../render-rs/README.md) 已经带着它，有图的那一页才加载。只转换文档、不画的地方用 `mermaidFormats`。

| 函数 | |
| --- | --- |
| `mermaidHtml(code)` | 画成 HTML，要配 `style.css`。还没下载、或者画不出来时，里面是转义过的源码 |
| `mermaidError(code)` | 错在哪里：`{ kind, message, line, column, at, length }`，没有错、或还不知道，是 `null` |

## 给 AI

普通的编辑工具里写 ` ```mermaid ` 就行。另有 `set_diagram`：新建一张，或换掉一张的源码。写进文档之前先画一遍，画不出来就不写，告诉它第几行第几列、那一行是什么。原来就错着的不拦，用户自己写的也不拦。

## 限制

- 错误说明是 Mermaid 自己的英文，前面加上“第几行”。
- 安全级别固定为 `strict`，源码里改不了：标签里的 HTML、`javascript:` 链接、外部图片、自带的 CSS 都不生效。普通链接在只读时可以点。
- 最长 5 万个字符。
- `xychart` 这类图里，中文标签要加引号，这是 Mermaid 的语法。
- 甘特图的“今天”只精确到天。
- 导出 Word 时是源码的文字。复制到别的软件是代码块，不是图片。
- 用 Mermaid 13，画图的部分要 Chrome 93、Safari 16.4 以上。更旧的浏览器里，图的位置显示源码和“没有加载成功”，文档其余部分不受影响。

## 许可

本包 MIT。Mermaid 也是 MIT，构建时把它的许可放进 `dist`。
