# @yumg/yueditor-emoji

安卓的 emoji（Noto Color Emoji 2.034），做成 iOS、Safari 和 Chrome 都能显示的网页字体。给 [`@yumg/yueditor`](../folio/README.md) 用，也可以单独用在任何网页上。

```ts
import "@yumg/yueditor-emoji/style.css";

createEditor(el, { emojiFont: "Folio Emoji" });
```

编辑器的“显示设置”里会出现“表情样式：安卓 / 系统”，读者可以自己换。

不用编辑器时，把它放在字体列表的最前面：

```css
@font-face {
	font-family: "System";
	src: local("-apple-system");
	font-weight: 100 900;
}
body {
	font-family: "Folio Emoji", "System", BlinkMacSystemFont, "Segoe UI", sans-serif;
}
```

不要在列表里写 `-apple-system`、`system-ui` 或 `ui-monospace`：只要出现，iOS 就会把 ❤️、☀️ 这类带 U+FE0F 的 emoji 换回苹果的，放在后面也一样。上面的 `@font-face` 是同一个系统字体，换了名字就没有这个问题。

## 下载

共 18 份、约 9 MB，浏览器只下载页面上用到的。❤️、👍🏻、🇨🇳、🛒 这些常用的各下载一份；带性别的人物（🤷‍♂️）两三份，职业和家庭（👨‍🌾、👨‍👩‍👧）四五份，少见的人物动作（🚴‍♀️）最多，要十来份。原因是肤色、连接符这些字符出现在很多份里，浏览器从 `style.css` 的最后一条规则往前找，凡是含有其中一个字符的都会下载，直到有一份包含全部字符。所以**常用的放在最后，规则的顺序不能改**。改了分组以后，要重新数一遍各类 emoji 各下载几份。

应用里可以整包带上，离线也能用。

## 字体到之前不跳

一份字体有几百 KB，网慢时文字先出来，表情先用系统的，字体到了再换。苹果的表情在正文大小时和这份一样宽，在 20 像素以上只有 1 倍字号，这份是 1.245 倍，标题就会跳一下。

`style.css` 最后的 `Folio Emoji Large` 就是为这个准备的：它是苹果自带的表情，放大到一样宽，不用下载。编辑器的一到三级标题自动用它。自己的网页在大字上这样写：

```css
h1 {
	font-family: "Folio Emoji", "Folio Emoji Large", "System", sans-serif;
}
```

- 只有苹果设备上有效，别的系统上找不到这个字体，和没写一样。
- 不要在 iOS 上写，可能让 ❤️、☀️ 变回苹果的（见上面）：用 `@supports not (-webkit-touch-callout: none)` 包起来。
- Firefox 在等前面的字体时不会启动后面的，要先调用 `document.fonts.load('1em "Folio Emoji Large"', "😀")`。编辑器会自己调用。

## 不包含的

- 数字键帽（1️⃣）：字体里一旦有数字，正文的数字也会受影响。
- ©、®、™、✔、▶ 等更常当文字用的符号。
- 2021 年之后新增的 emoji，仍显示设备自带的。

## 重新生成

`scripts/build.py` 从安卓系统的两个字体文件生成 `files/` 和 `style.css`，用法见文件开头。原字体的图片格式（CBDT）Safari 不认；脚本把图片原样搬进苹果 emoji 所用的格式（sbix）。试过不行的：

- 矢量彩色字体（COLRv1）更小，但 iOS 不支持；SVG 字体在 iOS 上不可靠。
- 减少图片颜色：原图已经压缩过，再压反而更大。
- 不给字形加轮廓：Chrome 拒绝加载，或者显示成空白。现在每个字形有两个看不见的点，标出图片的大小。
- 把位置只写在图片的偏移里：旧安卓（WebView 95）不看轮廓，表情会偏高，这样写本想两边一致，但 Mac 上的 Chrome 按轮廓裁切，图片缺了下半截。安卓自带这套表情，那里不要加载这份字体。

更多细节见[设计记录](../../docs/design/2026-12-23-emoji-and-stickers.md)。

## 许可证

字体按 [SIL Open Font License 1.1](LICENSE) 授权，分发时要带上 `LICENSE`。
