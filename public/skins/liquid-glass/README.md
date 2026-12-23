# 液态玻璃工具栏

给编辑器的手机键盘工具栏换一套外观，不改编辑器源码，也不需要构建：

```html
<link rel="stylesheet" href="/skins/liquid-glass/liquid-glass.css">
<script type="module" src="/skins/liquid-glass/liquid-glass.js"></script>
```

去掉这两行就恢复原样。只引入 CSS 也能用，少了跟手的高光。

| 文件 | 负责 |
| --- | --- |
| `liquid-glass.css` | 玻璃材质、大圆角外框、边缘高光、按钮和面板的动画、深色 |
| `liquid-glass.js` | 光点跟随手指或鼠标、滑到按钮上的透镜 |

- 常用的尺寸和颜色是文件开头的 `--lg-*` 变量，例如 `--lg-radius`（圆角）、`--lg-gap`（到屏幕边缘的距离）、`--lg-tint`（玻璃颜色）。
- 工具栏显示时，正文会延伸到玻璃后面，底部状态栏暂时隐藏。
- 面板的高度和键盘相同；选中整块时没有键盘，“转换为”面板按内容定高（`.fo-dock-panel.fit`）。
- 进出场看 `.fo-dock` 上的 `data-open`：工具栏该消失之后，编辑器还会保留它约 0.3 秒。
- 系统开启“减弱动态效果”时没有动画。
- 依赖的编辑器类名：`.folio-layer`、`.fo-dock` 及 `.fo-dock-*`、`.fo-icon-btn`，还有 `.folio` 上的 `--fo-dock`。编辑器改了这些名字，这里要跟着改。
