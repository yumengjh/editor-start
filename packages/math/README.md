# @yumg/yuemath

[`@yumg/yueditor`](../folio/README.md) 的数学公式：单独一行的，和夹在文字里的。源码是 LaTeX，用 KaTeX 画。

- **打出来就是**：`$x^2$` 打完最后一个 `$` 变成行内公式，空行打 `$$` 变成单独一行的并直接开始写。撤销一次变回打的字。
- **边写边看**：点公式，旁边打开小面板，文档里那个公式跟着变。手机上有一排常用符号，不用翻系统键盘。
- **处处一样**：编辑器、预览、只读渲染、公开网页（Rust）由同一个函数画，HTML 逐字相同。
- **写错不丢**：显示红色的源码，说错在哪里，一点就到那个字。
- **带得走**：Markdown 里是 `$…$` 和 `$$…$$`；复制到别处是 MathML，带着源码。
- **AI 会写**：助手和 MCP 能读、写、改，画不出来的会被退回去。

为什么这样做见[设计](../../docs/design/2026-12-30-math.md)。

> 还没有发布到 npm。目前可以在本仓库里从 `packages/math/src` 引入，或先构建出 `dist`（`pnpm --dir packages/math build`）。

## 使用

```ts
import { createEditor } from "@yumg/yueditor";
import { mathPlugin } from "@yumg/yuemath";
import "@yumg/yueditor/style.css";
import "@yumg/yuemath/style.css"; // 里面有字体的地址，字体在 dist/fonts

const math = mathPlugin(); // 只创建一次，几个编辑器可以共用
createEditor("#editor", { plugins: [math] });
```

没有选项。脚本压缩后约 98 KB，几乎都是 KaTeX；只有要写公式的页面才引入它。字体共 20 个文件、254 KB，浏览器用到哪个下哪个。

### 怎么插入

| | 行内 | 单独一行 |
| --- | --- | --- |
| 打字 | `$x^2$`、`\(x^2\)` | 空行打 `$$` |
| `/` 和“＋” | 行内公式 | 公式 |
| `⌘/Ctrl + Shift + E` | 光标旁有公式就打开它；选中了文字就变成公式；都没有就新建 | 选中公式时打开 |
| 粘贴 | `$…$`、`\(…\)`，网页上的 KaTeX、MathJax、维基百科、思源 | `$$…$$`、`\[…\]`、` ```math ` |

“$5 到 $10”是钱，不会变：开头的 `$` 后面、结尾的 `$` 前面不能是空格，两边不能紧挨字母和数字（`$n$th` 除外），里面只有中文的也不算。已经写好的笔记不会自己变。粘贴的纯文字里有公式，整段按 Markdown 读；装不装剪贴板插件、谁先谁后都一样。

### 面板

| 按键 | |
| --- | --- |
| `Enter`、`Esc`、点别处 | 完成，写进文档，是一步撤销 |
| `Shift + Enter` | 换行（只有单独一行的） |
| `Tab` / `Shift + Tab` | 下一个、上一个空着的 `{ }` |

- 行内的，光标用方向键走过去算一个字，退格一次删掉。清空源码再完成，公式就没了。
- 单独一行的，第一下选中，再点一下打开。选中时上面有工具条：编辑、复制 LaTeX、放进文字里。写错时“编辑”的图标变成提醒，提示就是错在哪里。
- 段落里只有一个行内公式时，面板里能把它变成单独一行。
- 太宽的公式自己左右滑，不撑宽页面。
- 编辑、预览、公开网页画得一样，包括根号、长箭头、大括号这些用 SVG 画的。

### 只显示，不编辑

```ts
import { installPlugin } from "@yumg/yueditor/core";
import { mathReader } from "@yumg/yuemath/reader"; // 不碰 DOM，服务端也能用
import "@yumg/yuemath/style.css";

installPlugin(mathReader); // 之后 renderDocument、<FolioView>、renderToHtml 都会画
```

只转换文档、不画的地方（索引、给 AI 的服务），从同一个入口用 `mathFormats`，公式不会被当成普通文字。它不带说明错误的能力。

| 函数 | |
| --- | --- |
| `mathHtml(tex, { display? })` | 画成 HTML，要配 `style.css`。画不出来时是转义过的源码，类名 `fo-math-wrong` |
| `mathError(tex, display?)` | 错在哪里：`{ kind, name, at }`，没有错是 `null` |

后端是 Rust 的，[`yueditor-render`](../render-rs/README.md) 已经带着它，字体按需写进页面。

### 给 AI

读到的、写进去的都是 `$…$` 和 `$$…$$`，普通的编辑工具就够用。另有 `set_formula`：换掉一条单独一行的，或者新建。画不出来的不会写进文档，AI 会收到错在第几个字、该怎么改，包括“如果是钱，写成 `\$`”。原来就错着的不拦，用户自己写的也不拦。

## 存了什么

- 单独一行：块 `math`，`props: { tex }`。
- 行内：一段文字，内容就是源码，标记 `x-math`。没装插件的编辑器显示源码，不会丢。

## 样式

颜色跟随正文。可以改的：`.fo-math-block`（单独一行的）、`.fo-math`（行内的）、`.fo-math-wrong`（写错的）。行内的在编辑器里画在 shadow root 中，页面的样式碰不到它。

## 限制

- `\href`、`\includegraphics`、`\html…` 不能用：公开的网页上可能是别人写的。单个尺寸最大 20 em，宏最多展开 500 次。
- 没有公式编号和引用，没有 `\label`、`\ref`。
- 导出 Word 时是源码的文字。助手对话里的公式显示源码。
- 只支持 KaTeX 认识的命令，[列表在这里](https://katex.org/docs/supported.html)。

## 许可

本包 MIT。KaTeX 和它的字体也是 MIT，构建时把它的许可放进 `dist`。
