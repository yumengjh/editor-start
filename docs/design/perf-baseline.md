# Folio 性能基线

- 日期：2026-12-08
- 依据：[设计文档](2026-12-08-large-doc-collab-design.md)的「设计指标」「测试策略」，[第一批任务](2026-12-08-wave1-plan.md)的 T1
- 被测代码：`wave1/t1-bench` 分支。编辑器代码（`packages/folio/src`）与 `baseline-2026-12-08` 标签完全相同，只在演示页加了基准测试入口
- 原始数据：[`bench/results/2026-12-08-baseline.json`](../../bench/results/2026-12-08-baseline.json)

## 测量环境

| 项目 | 值 |
| --- | --- |
| 机器 | Apple M5 MacBook Air（无风扇），10 核，16 GB 内存 |
| 系统 | macOS 26.5.1（arm64） |
| 浏览器 | Playwright 自带的 Chromium 151.0.7922.34，无头模式（Playwright 默认的 headless shell），桌面 Chrome 设备参数：视口 1280×720，deviceScaleFactor 1 |
| Playwright / Node | 1.62.1 / v24.18.0 |
| 构建 | 生产构建：`node scripts/generate-site-assets.mjs && vite build`（即 `pnpm build`），由 `node .output/server/index.mjs` 在本机 4273 端口提供 |
| 机器负载 | 同一台 Mac 上同时有其他 worker 在构建和测试，见下文「注意事项」 |

## 结果

种子 1、中英混合的文档，每种规模测一次（2026-12-08，提交 `b09418d`）。

| 指标 | 1k 块 | 10k 块 | 100k 块 | 设计目标 |
| --- | ---: | ---: | ---: | --- |
| 打开到可编辑 | 238 ms | 2.5 s | 206 s | < 1 s |
| 其中 `setBlocks` 到可编辑 | 191 ms | 2.4 s | 206 s | |
| 按键到下一帧，p50 | 25 ms | 514 ms | 未完成 | |
| 按键到下一帧，p95 | 31 ms | 761 ms | 未完成 | < 16 ms，与规模无关 |
| 按键到下一帧，p95，4× CPU 降速 | 77 ms | 3.6 s | 跳过 | < 16 ms |
| 滚动时的长任务 | 0 | 10 | 未完成 | 无 > 50 ms 的长任务 |
| 滚动时最长的任务 | — | 454 ms | 未完成 | < 50 ms |
| 滚动帧率 | 59 fps | 9 fps | 未完成 | 60 fps |
| 加载后的 JS 堆 | 15.1 MB | 113 MB | 1092 MB | P0 之后定 |
| 加载后的 Blink（DOM）堆 | 36 MB | 352 MB | 3502 MB | |
| DOM 节点 / 事件监听器 | 2.9 万 / 4 千 | 29 万 / 3.9 万 | 293 万 / 39 万 | |
| 文档：字符 / 字 / Markdown 字符 | 17 万 / 4.8 万 / 20 万 | 192 万 / 48.7 万 / 223 万 | 1979 万 / 485 万 / 2296 万 | 10 万块 / 500 万字 |
| 测量时的平均负载（1 分钟） | 6.3 | 13.9 | 6.2 | |

- 100k：打开用了 206 s（重新打开时 236 s）。之后第一个按键在 120 s 的时限内没有上屏，记为未完成，4× 降速的输入因此跳过；重新打开页面后，滚动也没有在 120 s 内完成。
- 10k 的 4× 降速输入：每个按键要 2–3.6 s，1 分钟的发送窗口里只完成了 22 个（计划 30 个）。
- 套件运行时会打印同样内容的英文表格；完整数据（每个按键的延迟、各阶段耗时、长任务、帧间隔）见原始 JSON。

和设计指标对照：

- **按键延迟**：三种规模都不达标。1k 的 p95 已经是目标的两倍（31 ms，4× 降速时 77 ms），10k 是 761 ms，100k 两分钟内一个按键也没完成。延迟随文档变大而增长，说明每次按键都在做与全文大小相关的工作（见下一节）。作为对照，只有 10 个块的文档 p50 是 6 ms。
- **打开到可编辑**：只有 1k 达标；10k 要 2.5 s，100k 要 206 s。
- **滚动**：1k 达标；10k 只有 9 fps，长任务最长 454 ms；100k 未完成。
- **内存**：100k 块时 JS 堆 1.1 GB，DOM 堆另有 3.5 GB。所有块都渲染成 DOM（每块约 29 个节点、4 个事件监听器），JS 堆约每块 11 KB，DOM 堆约每块 35 KB。内存目标按设计文档在 P0 之后定。

## 时间花在哪里

用一次性脚本在 10k 文档上依次关掉大纲和工具栏后重测（脚本没有提交，测法与套件相同，结果是中位数）：

| 10k 块 | 按键到下一帧 | `store.updateProps` 到下一帧 | 滚动 |
| --- | ---: | ---: | --- |
| 完整界面 | 494 ms | 503 ms | 11 个长任务，最长 416 ms，8.9 fps |
| 关掉大纲 | 112 ms | 113 ms | 没有长任务，51.7 fps |
| 再关掉工具栏 | 100 ms | 110 ms | 4 个长任务，最长 65 ms，51.0 fps |

关掉工具栏本身不应带来长任务，最后一行的 4 个长任务（最长 65 ms）更可能是机器负载造成的波动。

不经过键盘、直接调用 `store.updateProps` 修改同一个块时，同步部分（提交和通知订阅者）三种情况都是约 60 ms。由此：

1. **大纲占了 10k 时按键延迟的约八成，以及滚动时全部的长任务。** `Outline`（`packages/folio/src/ui/Chrome.tsx`）的 `headings` 在每次修改后都重新生成（第 231 行），所以第 245–262 行的 effect 每次按键都会重新运行：重新注册滚动监听，并立即调用一次 `onScroll()`。`onScroll` 对每个标题执行一次 `querySelector('[data-block-id="…"]')`（属性选择器，从头遍历 DOM），再读 `getBoundingClientRect()`。代价与标题数乘以 DOM 节点数成正比，随文档大小平方增长：10k 时约 800 个标题、29 万个节点，100k 时两者都再大 10 倍。滚动时每个 scroll 事件也运行同样的循环。
2. **每次提交都把整篇文档重新序列化成 Markdown**（`packages/folio/src/store/store.ts` 第 153 行的 `serializeWithMap(blocks)`）。`setBlocks` 的同步提交时间基本就是这一步：1k 7 ms、10k 61 ms、100k 368 ms，与文档大小成正比；10k 时每次按键的约 60 ms 同步时间也是它。每个 `BlockView` 的两个 `useEditor` 选择器（`BlockView.tsx` 第 25–26 行）也在这段时间里全部执行一遍，但同步时间和几乎没有订阅者的 `setBlocks` 一样，说明这部分影响很小。
3. **其余约 50 ms 是 React 重新渲染和浏览器的布局、绘制**：`BlockList` 每次都重新计算全部列表序号（`BlockList.tsx` 第 37 行），并逐个比较全部 1 万个 `BlockView` 的 props（`BlockView` 用了 `memo`）；状态栏每次都重新统计全文字数（`Chrome.tsx` 第 332–334 行）；工具栏也会重新渲染（关掉后少约 10 ms）。
4. **打开慢、内存大**，是因为每个块都渲染成 DOM，没有虚拟化。

要做到「按键 p95 < 16 ms，与规模无关」，每次按键都不能再做与全文大小相关的工作：不能整篇重新序列化，只重新渲染改动的块，大纲、字数和列表序号要增量更新；要让打开和滚动不随文档变慢，只能渲染视口附近的块。

## 注意事项

- **噪声**：同一台 Mac 上同时有其他 worker 在构建和测试，测量时 10 核机器的平均负载在 6–14 之间。同样的代码在负载约 2.5 时测过一次 10k：打开 1.8 s、按键 p50 461 ms / p95 505 ms、4× 降速 p95 2.8 s、滚动 11 个长任务（最长 419 ms）。所以基线里 10k 的数字可能偏高 10–50%。比较时看数量级和趋势；回归检查默认容差 25%。
- **温度**：无风扇的 MacBook Air 长时间满载会降频；100k 一个规模就跑了 12 分钟（全部约 14 分钟）。
- **无头模式**：headless shell 的渲染管线和有界面的 Chrome 不同，帧率和绘制时间只适合在相同条件下对比。
- **打开时间的范围**：只包括挂载空编辑器和 `setBlocks` 到可编辑，不包括读取、解析本地缓存（现在是 localStorage 里的 JSON）。等本地缓存方案定下来，再把这一步加进测量。生成文档的时间（浏览器里 1k 15 ms、10k 106 ms、100k 671 ms）也不计入。
- **自动保存没有计入**：基准模式不读写 localStorage。现有的自动保存会在停止输入 500 ms 后把整篇文档 `JSON.stringify` 写进 localStorage（`packages/folio/src/FolioEditor.tsx` 第 366–368 行）。10 万块的文档正文约 2000 万字符，存成 JSON 还要更大，远超浏览器给 localStorage 的几 MB 配额，现有的自动保存存不下这么大的文档（`saveDoc` 会返回失败）。
- **图片**：只用了三张同源的小图，浏览器缓存后几乎不占时间；真实文档的图片会让打开更慢。

## 复现

在仓库根目录用一条命令完成构建和测量（结果写到 `bench/results/<日期>-<标签>.json`，三种规模共约 15 分钟；只测小规模可以加 `BENCH_SIZES=1000,10000`，约 2 分钟）：

```bash
BENCH_LABEL=baseline pnpm bench
```

pnpm 11 在 worktree 里运行脚本会失败，这时直接调用：

```bash
node scripts/generate-site-assets.mjs && node_modules/.bin/vite build
BENCH_LABEL=baseline node_modules/.bin/playwright test -c playwright.perf.config.ts
```

在没有 `.env` 的 worktree 里，构建会用模板的默认站点名重新生成 `public/og-default.png` 和 `public/site.webmanifest`，构建后用 `git checkout -- public` 还原即可（不影响测量）。

可以用环境变量调整：

| 变量 | 默认值 | 作用 |
| --- | --- | --- |
| `BENCH_SIZES` | `1000,10000,100000` | 测哪些规模（块数） |
| `BENCH_LABEL` | `local` | 结果文件名里的标签 |
| `BENCH_SEED` | `1` | 文档生成器的种子 |
| `BENCH_LOCALE` | `mixed` | `zh`、`en` 或 `mixed` |
| `BENCH_KEYS` / `BENCH_THROTTLED_KEYS` | `60` / `30` | 正常速度和 4× 降速下各输入多少个字符 |
| `BENCH_LIMIT_SCALE` | `1` | 所有时限乘以这个系数 |
| `BENCH_BASELINE` | 最新的 `*-baseline.json` | 对比用的基线文件 |

每次运行结束时，套件会和 `bench/results/` 里最新的基线对比：某项指标比基线差 25% 以上、并且超过该指标的绝对容差（按键 4 ms、打开 50 ms、内存 2 MB 等），或者原来能完成、现在超时，就打印警告。性能数据噪声大，警告不会让测试失败。

演示页也可以手工打开：`/?bench=10000&seed=1` 载入 1 万块的生成文档（`&locale=zh|en|mixed`）。基准模式从空文档开始，不读也不写 localStorage，不会覆盖已保存的文档；不带 `bench` 参数时页面行为不变；生成器和测量代码在单独的分块（约 13 KB）里，只在基准模式下加载。

## 测试文档

`packages/folio/bench/genDoc.ts` 的 `generateBlocks({ blocks, seed, locale })` 用固定种子生成文档，`generateMarkdown()` 给出同一文档的 Markdown：

- 块的比例：正文 60%，列表 20%（无序 9%、有序 7%、待办 4%，成串出现，部分缩进），标题 8%，代码 3%，引用 3%，提示框 2%，表格 2%，图片 1%，分割线 1%。按 100 块一袋洗牌发放，任何一段的比例都稳定。
- 文字：中文、英文，或按章节混合（默认），带粗体、斜体、行内代码、链接、颜色。文本块平均约 50 字（中文按字、英文按词计），10 万块约 485 万字，和设计文档「10 万块 / 500 万字」一致。
- 同一种子在任何机器、任何运行环境里结果完全相同；较短的文档是较长文档的前缀；结构和 id 与语言无关。
- 图片引用站内的三张图（`/og-default.png` 等），只测编辑器，不测网络。

## 测量方法

每种规模用一个新的浏览器上下文打开 `/?bench=<块数>&seed=1&load=manual`，依次测量：

| 指标 | 方法 |
| --- | --- |
| 打开到可编辑 | 页面先挂载空文档（`bootMs`：导航开始到 `onReady`），再调用 `setBlocks(blocks, { history: false })` 载入生成的文档。从调用开始，到文档渲染出来之后第一个小于 50 ms 的帧间隔的起点（从这一刻起主线程空闲、可以响应输入），记为 `loadMs`。「打开到可编辑」= `bootMs + loadMs`，相当于打开一篇已保存的同样大小的文档。生成文档的时间单独记录，不计入 |
| 加载后的 JS 堆 | 载入后通过 CDP 强制 GC（`HeapProfiler.collectGarbage`），读 `Runtime.getHeapUsage` 的 `usedSize`；同时记下载入前的堆、Blink（DOM）堆和 DOM 节点数 |
| 按键到下一帧 | 光标放在文档中部一个段落的末尾（该段末尾没有格式，可以走原生输入的快速路径），每 100 ms 输入一个小写字母或空格（上一个按键还没上屏时，等它上屏后立即输入下一个）。在 `window` 的捕获阶段监听 `keydown`，从事件的 `timeStamp` 起算，到下一个 `requestAnimationFrame` 之后的第一个任务为止（即这一帧渲染完成）。正常速度输入 60 个，再在 CDP `Emulation.setCPUThrottlingRate` 4× 降速下输入 30 个 |
| 滚动时的长任务 | 光标所在段落滚到视口顶部，用 CDP `Input.synthesizeScrollGesture`（Chrome 自己的滚动基准用的输入）以 2500 px/s 向下滚动 10000 px。期间用 `PerformanceObserver` 记录长任务（> 50 ms）和长动画帧，用 `requestAnimationFrame` 记录帧间隔 |

只有 10 个块的文档上，按键到下一帧的 p50 是 6 ms，这是测量方法本身的下限，远低于 16 ms 的目标，足以分辨。

时限：打开页面并生成文档 2 万块以内 1 分钟、更大的 2 分钟；载入文档 2 万块以内 2 分钟、更大的 5 分钟；内存、滚动各 2 分钟；输入 2 分钟（只在前 1 分钟内发送按键，之后等最后一个按键完成）。超过时限的阶段记为「未完成」（DNF），关闭页面，必要时重新打开一次继续测后面的阶段。如果正常速度下单个按键已经慢到 4× 降速会超时，就跳过 4× 降速的输入测试。

文档载入后，基准页在 `window.__folioBench` 上提供编辑器 API、各阶段耗时、`folio-bench:*` 性能标记（`ready`、`gen-start`、`gen-end`、`load-start`、`load-commit`、`paint`、`editable`）和测量用的探针。
