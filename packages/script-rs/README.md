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
})?;
assert_eq!(scripts.call("count", "[1,2]".into())?, "2");  // 进出都是 JSON
```

- **脚本碰不到外面**：没有网络、文件和定时器，文档的内容对它只是数据。
- **有上限**：内存、栈和时间到了就停，返回 `Failure::TooLarge`。出过错的那个引擎扔掉，下一次用新的。
- **错误里没有文档的内容**：脚本抛出的话可能引用原文，所以只说是哪一类错。
- 引擎不能在线程之间传，所以它住在自己的线程里（栈 4 MB，和调用者的大小无关）。`call` 会等到有结果，不要在异步运行时的线程上直接调用，用 `spawn_blocking`。
- 第一次调用时才加载脚本。`rest` 到时间后内存还给系统，下一次重新加载。
- QuickJS 没有的几样（`crypto.getRandomValues`、`TextEncoder`，还有安全的 `Math.random`）在 `js/globals.js`，打包脚本时在最前面引入它。**也没有 `Intl`**：要写日期的代码得自己有退路。

测试：`cargo test`。
