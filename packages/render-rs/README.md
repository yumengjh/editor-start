# yueditor-render

在 Rust 程序里把 Yueditor 的文档变成一整页 HTML。用来做公开的页面、分享的链接、邮件里的存档。不需要 Node、Bun 或浏览器。尚未发布到 crates.io。

渲染的不是另写的一套，而是**编辑器自己的渲染代码和样式**，打成一个文件，由 QuickJS 运行（[`yueditor-script`](../script-rs/README.md)）。编辑器里是什么样，页面就是什么样，深色也有。

```rust
use yueditor_render::{Document, Look, Renderer};

let renderer = Renderer::new(&[])?;          // 整个程序一个就够
let html = renderer.page(&Document {
    blocks: &blocks_json,                    // editor.getBlocks() 的 JSON
    title: "周末去山里",                      // 浏览器标签上的，正文有自己的标题
    language: "zh",
    look: Look { text_size: 17.0, ..Look::default() },
})?;
```

`page` 会等到做完，在异步的后端里放进 `spawn_blocking`。需要 Rust 1.88 和 C 编译器（QuickJS 随包编译）。

不写代码也能试：

```sh
cargo run --release --example page -- "标题" '{"font":"kai"}' < blocks.json > page.html
```

## 页面里有什么

- 样式写在页面里，约 50 KB，压缩后 11 KB。**没有脚本**，也不从别处取任何东西，除了文档里写着的图片。所以可以给它最严的 `Content-Security-Policy`：`default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src …`。`font-src data:` 是给公式的，没有它公式会用错字体。
- 编辑器的全部内置块；代码有高亮。
- 七种插件的块，照编辑器里的样子：
  - **课程表**：整学期的课，每节写着哪几周。页面不知道今天是几号，所以没有“第几周”和现在的时间线。
  - **待办的日期和星标**：日期写全（“2027年3月6日”），不写“今天”“逾期”。步骤的进度、收起已完成的都没有，全部列出来。
  - **画板**：画好的图。
  - **公式**：单独一行的和文字里的。字体写在页面里，只带这一页用到的，一个简单的公式约多 75 KB；没有公式的页面一个字节不多。
  - **图表**：Mermaid 画成的 SVG，跟着深色、浅色变。画不出来的显示源码。
  - **画在文字上的笔迹**：盖在原来的位置，荧光笔下面的字看得清，深色里“自动”颜色变白。
  - **页面背景**：点阵、方格、横线，铺满整个窗口，文字不到一屏也一样；没选就是空白。
- 图片和附件用文档里的地址。可以是页面旁边的相对地址（`src: "1"`），由你的后端另外发。
- 打印时去掉页边，用纸的。

因为没有脚本，编辑器里要动的都不动：代码块没有复制和换行的按钮，折起来的代码是展开的，点图片不会放大。

## `Look`

都可以不写。也能从 JSON 读（驼峰的名字，例如 `textSize`），认不出的值会报错。

| 字段 | 说明 | 默认 |
| --- | --- | --- |
| `theme` | `Auto` 跟随读的人的系统，或 `Light`、`Dark` | `Auto` |
| `skin` | `FloatGlass` 浮岛，或 `Plain` 编辑器自己的样子 | `FloatGlass` |
| `font` | `Sans`、`Pingfang`（中文、英文和数字都用苹方，和语雀一样）、`Serif`、`Fangsong`、`Kai`、`Mono` | `Sans` |
| `heading_weight` | 标题多粗，100–900，编辑器给出的是 300、400、500、700 | `700` |
| `paragraph_indent` | 缩进只管首行（`First`）还是整段（`All`） | `First` |
| `spacing` | 中文和英文、数字之间留一点空 | `true` |
| `text_size` | 正文，12–32 px | `17` |
| `code_size` | 代码，9–24 px | `13.5` |
| `code_wrap`、`code_line_numbers` | 代码块自己没写时，要不要换行、写行号 | `false` |

字体用读的人电脑上有的：仿宋、楷体在没有这种字体的设备上会换成别的。字体文件每个几 MB，没有随页面发。

## 自己的块

给 `Renderer::new` 传一段脚本，和在编辑器里装插件是同一个形状，只要 `toHtml`；想在页面上和导出时不同，另写 [`toView`](../folio/README.md#自定义块)：

```rust
let renderer = Renderer::new(&["yueditorPage.installPlugin({ name: 'poll', blocks: [{ type: 'poll', schema: {
    type: 'poll', content: false, defaults: () => ({}), toMarkdown: () => '',
    toHtml: ({ props }) => `<p>${Number(props.votes)} 票</p>`,
} }] });"])?;
```

不认识的块跳过。**`toHtml` 里的文字要自己转义**，内置的都已经做了。

## 存下来的页面

渲染一次、存起来、访问时直接发，比每次渲染省。`version()` 在渲染代码、样式或外层变了以后会不同：把它和页面一起存，对不上就用原来的块重新做一份。

## 上限和快慢

- 内存 192 MB，一篇 10 秒，超过返回 `Failure::TooLarge`；JSON 坏了是 `Failure::Failed`。单独坏掉的一块只空出它自己的位置。
- 一次做一篇，后面的排队。30 秒没有活，内存还给系统。
- Apple M5 上，一篇有表格、代码、课程表的普通笔记 10–20 毫秒，包括启动引擎；一万块、4 MB 的文档 0.23 秒，整个进程的内存最高 60 MB。有图表的一篇约 170 毫秒，内存最高约 61 MB，因为要先装上 Mermaid；没有图的不受影响。
- 内存上限遇到图表时才多给 96 MB。

## 开发

- `js/page.js` 和 `js/page.css` 是打包出来的，编进程序，不手改。改了编辑器的渲染、浮岛的 `tokens.css` 或 `reader.css`、那几个插件的样子以后，先构建编辑器，再运行 `node js/build.mjs`，结果一起提交。公式和图表另外运行 `node js/fixture.mjs`：它让 Node 画出 16 份样本，`cargo test` 拿来逐字比较。
- `build.mjs` 会去掉只有编辑器用的样式和要脚本才有的 `[data-dark]`。
- 选 QuickJS 而不是用 Rust 重写：每一种块都写两遍，以后每次改都要改两处，迟早不一致。
- **样子先改渲染包**（`packages/folio` 的 `renderToHtml` 和 `render.css`）、浮岛的 `reader.css` 或那个插件自己的包，这样预览、导出、`<FolioView>` 和这里一起变。这里只放引擎、上限和外层的网页。插件的块由它们自己的 `/reader` 入口提供。

### 和 Node 比

QuickJS 是一个很小的 JS 引擎，编进 Rust 程序里，不是另外的进程；没有文件、网络和 npm，只跑这一个文件。2026-12-30 在 Apple M5、macOS 上用同一个 `page.js` 量的，都包括启动：

| | QuickJS 在 Rust 里 | Node 24 |
| --- | --- | --- |
| 程序大小 | 5.4 MB，连渲染代码，其中一半是 Mermaid | 115 MB，不连代码 |
| 两块的小文档，整个进程的内存 | 6 MB（加上公式以后 17 MB） | 54 MB |
| 一万块，整个进程的内存 | 55–60 MB | 127 MB |
| 一万块，渲染 | 0.23 秒 | 0.03 秒 |

省的是内存和部署，不是时间：它没有 JIT，长文慢好几倍。公开时只渲染一次，所以划算；每次访问都要渲染的话，应该重新比。Bun 没有量。
- 测试：`cargo test`，包括文档里夹带的脚本和危险的链接、坏掉的块、一万块的长文。
