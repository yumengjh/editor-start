# yueditor-script

在 Rust 程序里运行编辑器的脚本。用的是 QuickJS（[rquickjs](https://crates.io/crates/rquickjs)），不需要 Node，也不需要浏览器。尚未发布到 crates.io。

它是给别的 crate 用的底层，一般不直接引用。现在有两个在用：[`yueditor-mcp`](../mcp-rs/README.md) 用它读写文档，[`yueditor-render`](../render-rs/README.md) 用它把文档变成网页。两边原来会各写一份线程、内存上限和出错的处理，所以抽出来。

```rust
use std::time::Duration;
use yueditor_script::{Scripts, Setup};

let scripts = Scripts::new(Setup {
    name: "poll",                                         // 线程叫什么
    scripts: vec!["var poll = { count: (all) => all.length };".into()],
    global: "poll",                                       // 调用哪个对象上的函数
    threads: 1,                                           // 同时跑几个，多的排队
    memory: 64 << 20,
    time: Duration::from_secs(2),                         // 每次调用
    rest: Some(Duration::from_secs(30)),                  // 闲这么久就把内存还回去
    libraries: vec![],                                    // 很大、偶尔才用的，见下
})?;
assert_eq!(scripts.call("count", "[1,2]".into())?, "2");  // 进出都是 JSON
```

- **脚本碰不到外面**：没有网络、文件和定时器，文档的内容对它只是数据。
- **有上限**：内存、栈和时间到了就停，返回 `Failure::TooLarge`。出过错的那个引擎扔掉，下一次用新的。
- **错误里没有文档的内容**：脚本抛出的话可能引用原文，所以只说是哪一类错。
- 引擎不能在线程之间传，所以它住在自己的线程里（栈 4 MB，和调用者的大小无关）。`call` 会等到有结果，不要在异步运行时的线程上直接调用，用 `spawn_blocking`。
- 第一次调用时才加载脚本。`rest` 到时间后内存还给系统，下一次重新加载。
- QuickJS 没有的几样（`crypto.getRandomValues`、`TextEncoder`，还有安全的 `Math.random`）在 `js/globals.js`，打包脚本时在最前面引入它。**也没有 `Intl`**：要写日期的代码得自己有退路。

## 很大、偶尔才用的脚本

`libraries` 里的脚本平时不装。别的脚本要用时喊它的名字，`loadLibrary("mermaid")`，当场装上再往下走，是同步的；每个引擎只装一次。

```rust
use yueditor_script::{mermaid, Library};

libraries: vec![
    mermaid(),                                            // 随这个包来：Mermaid，画图表
    Library { name: "big", script: BIG.into(), memory: 16 << 20 },
],
```

- `memory` 是它另外需要的内存，**装上的那一刻才加到上限里**。一开始就加的话，用不到它的文档也能多占这么多。
- 脚本最后一句的值如果是 Promise，会等它完成。
- **装它的时间不算在 `time` 里**，另外最多 20 秒：不然慢的机器上，第一篇有图的文档会把时间全花在装引擎上，被当成“太大”。
- 装过以后，没写 `rest` 的也会在闲一分钟后收掉，不让它一直占着内存。
- Mermaid 装上约 145 毫秒，内存最高约 49 MB（Apple M5）。放在这里，是因为 `yueditor-mcp` 和 `yueditor-render` 都要，各带一份就是 2.6 MB 乘二。
- `js/mermaid.js` 是 `node js/build.mjs` 打包出来的，不手改。

测试：`cargo test`。
