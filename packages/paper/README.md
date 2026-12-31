# @yumg/yuepaper

[`@yumg/yueditor`](../folio/README.md) 的页面背景：**空白、点阵、方格、横线**，默认空白，就是页面原来的底色。

- **跟着文档走**：选了什么存在文档里，编辑器、预览、只读渲染器和 Rust 生成的公开网页画出来一样。
- **不碰文字**：换背景时，文字一个像素都不动。
- 样式约 2 KB，零依赖，没有图片文件。

> 还没有发布到 npm。目前可以在本仓库里从 `packages/paper/src` 引入，或先构建出 `dist`（`pnpm --dir packages/paper build`）。

## 使用

```ts
import { createEditor } from "@yumg/yueditor";
import { paperPlugin } from "@yumg/yuepaper";
import "@yumg/yuepaper/style.css";

const paper = paperPlugin(); // 只创建一次，几个编辑器可以共用

createEditor("#editor", { plugins: [paper] });
```

在“显示设置”最下面的“页面背景”里选，点了立刻换，面板不关，可以接着试别的。只读时没有这一行，背景照样显示。

有自己设置页的宿主，用这两个函数：

```ts
import { paperOf, setPaper } from "@yumg/yuepaper";

paperOf(editor.getBlocks()); // "none" | "dots" | "grid" | "lines"
setPaper(editor, "grid");    // "none" 是空白
```

## 只显示文档的页面

```ts
import { installPlugin } from "@yumg/yueditor/core";
import { paperReader } from "@yumg/yuepaper/reader"; // 不碰 DOM，服务端也能用
import "@yumg/yuepaper/style.css";

installPlugin(paperReader);
```

之后 `renderDocument`、`<FolioView>` 和 `renderToHtml(…, { shell: true })` 都会画出来。不带 `shell` 的 HTML 和 `getHTML()` 只有正文，没有可以画背景的外层：自己写外层时，把 `pageClassOf(blocks)`（从 `core` 或 `render-server` 导入）和 `folio-view` 一起写在它的 `class` 上。[Rust 渲染包](../render-rs/README.md)已经带上，不用设置。

## 规则

- **一步撤销**：每换一次是一步，撤销、同步、版本历史都管它。版本对比里写成“页面背景：横线 → 点阵”。
- **全选删除不会丢背景**：删的是文字，看不见的背景不该一起没了。要去掉就选“空白”，或在源码里删掉那几行。换成别的文档时，跟着新文档的。
- **复制粘贴不带背景**：粘贴到别的文档，用那一篇自己的；复制出去的文字里也没有它。
- **两台设备同时选了不同的**：以排在后面的为准，再选一次就只剩一个。
- 认不出的图案当作空白。
- 打印时浏览器默认不印背景，要在打印窗口里打开“背景图形”。

## 样子

| | 间距 | 画法 |
| --- | --- | --- |
| 点阵 | 24px | 半径约 1.1px 的点 |
| 方格 | 24px | 1px 的线 |
| 横线 | 28px | 1px 的线 |

颜色浅色下是 `rgb(60 60 67 / 0.17)`，深色下是 `rgb(235 235 245 / 0.15)`，点阵和方格的间距、颜色和[画板](../board/README.md)的背景相同。要改，设 CSS 变量 `--yp-mark`（颜色）和 `--yp-step`（间距）。底色仍是外观自己的：默认外观是白色，浮岛是接近白的 `#fbfbfd`。

背景跟着文字一起滚动，铺满整个编辑区；[在文字上画](../board/README.md#直接在文字上画)时放大页面，图案和文字一起变大、对着的字不变，退出后还原。代码块有自己的底色，盖住背景。

## 已知的不足

- 横线不和文字的行对齐，它只是背景。每段能单独设行高，标题、列表、表格、图片的高度也各不相同：横线均匀就对不齐，要对齐就会忽密忽疏。
- 旧的 Safari（15 以前）不认 `background-attachment: local`，背景停在原处不滚动。

## 存在哪里

文档最后的一个块，不占地方，正文里看不到：

````md
```block:paper
{
  "props": {
    "pattern": "dots"
  }
}
```
````

没装插件的编辑器里，那里是一行“未知块类型”，内容原样留着。为什么这样存，见[设计](../../docs/design/2027-01-01-paper.md)。
