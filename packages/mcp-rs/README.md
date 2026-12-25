# yueditor-mcp（Rust）

让 AI agent 通过 [MCP](https://modelcontextprotocol.io/specification/2026-07-28) 读 Yueditor 的文档。嵌进已经用 [`yueditor-server`](../server-rs/README.md) 存文档的 Rust 后端，每把密钥有自己的权限；文档端到端加密时也能用。

**现在只能读**：列出、搜索、读、大纲、导出、历史版本、文件。提出改动、直接改、OAuth 还没有，见[设计](../../docs/design/2026-12-25-mcp.md)。还没有发布到 crates.io。

它不是一个可以直接部署的服务。应用要自己存 agent 的密钥和权限，说明目录里的每一项是什么，决定挂在哪个路径。

## 接到 axum 上

需要 Rust 1.88 和 C 编译器（QuickJS 随包编译）。

```toml
[dependencies]
yueditor-mcp = { git = "https://github.com/yumengjh/editor-start" }
```

```rust
use std::sync::Arc;

use yueditor_mcp::host::{Agent, Host, Info, Kind};
use yueditor_mcp::http::Options;
use yueditor_mcp::library::Item;
use yueditor_mcp::policy::Grant;
use yueditor_mcp::script::Script;
use yueditor_mcp::tools::{reading, Names, INSTRUCTIONS};
use yueditor_mcp::view::Source;

impl Host for App {
    /// 每个请求都会重新问，所以改了权限、删了密钥，下一次调用就生效。
    fn agent(&self, key_hash: &[u8; 32]) -> yueditor_server::Result<Option<Agent>> {
        let Some(row) = self.agent_by_hash(key_hash)? else { return Ok(None) };
        Ok(Some(Agent {
            id: row.id,
            name: row.name,
            place: format!("{}/", row.user), // 这个用户的文档名字前面的那一段
            wrapped: row.wrapped,
            grant: Grant::parse(&row.grant).unwrap_or_default(), // 读不懂：什么也不能做
        }))
    }

    /// 目录里的一项是文档、文件夹，还是不给 agent 看的东西。
    fn kind(&self, item: &Item) -> Kind {
        match item.kind.as_str() {
            "note" => Kind::Document(Info { title: …, folder: …, ..Info::default() }),
            "notebook" => Kind::Folder(Info { title: …, ..Info::default() }),
            _ => Kind::Other,
        }
    }
}

let source = Source {
    store,                                       // 和同步用的是同一个 DocStore
    fetch: Arc::new(|place, name| core.read_blob(place.trim_end_matches('/'), name, 32 << 20)), // 封好的大文件
    script: Arc::new(Script::new(None)?),        // 或者传入应用自己的插件脚本
};
let names = Names { document: "note", documents: "notes", folder: "notebook", folders: "notebooks" };
let (endpoint, _) = reading(Arc::new(app), source, names)?;
let endpoint = endpoint.options(Options { instructions: Some(INSTRUCTIONS.into()), proxies: 1, ..Options::default() });
let router = router.nest("/mcp", endpoint.router());
// 要知道客户端的地址，就得这样启动：
axum::serve(listener, router.into_make_service_with_connect_info::<SocketAddr>()).await?;
```

- 从反向代理后面来的请求，`proxies` 写代理有几层，否则按地址限制的密钥会看到代理的地址。写 0 时不相信 `X-Forwarded-For`。
- 自己的工具用 `endpoint.tool(…)` 加。这时要换一个认识它们的 `gate`：把 `reading` 返回的列表加上自己的，交给 `Permissions::new`。不在列表里的工具，谁也看不到。
- 正式构建不要设 `panic = "abort"`：工具里出错崩溃时，这里只让那一次调用失败；设了它，整个后端都会停。
- 删掉一把密钥时想马上抹掉它打开的内容，用 `endpoint.build()`，它另外返回 `Sessions`，有 `forget`。不调用也会在 10 分钟没有请求后抹掉，而且密钥本身立刻就不能用了。

## 密钥从哪里来

由应用的客户端生成，服务端只存它的 SHA-256。内容的密钥用它包起来，用 `@yumg/yueditor/sync` 的 `wrapKeysForAgent(server, password, agentKey)`。服务端平时打不开内容，只有带着密钥的请求来了才能。

**能控制这台服务器的人，在 agent 使用时有办法拿到全部内容。** 让服务器替 agent 解密就绕不开这一点，要告诉使用的人。

## 工具

名字跟着 `Names` 变，下面是 `document` / `folder` 时的样子。

| 工具 | 给什么 | 权限 |
| --- | --- | --- |
| `get_status` | 名字、预设、到期时间、这一分钟还剩几次 | 不用 |
| `list_folders` | 文件夹，各有几篇（回收站里的不算） | `read` |
| `list_documents` | 标题、文件夹、时间。按文件夹、置顶、回收站、更新时间筛选，按时间或标题排序，每次 50，最多 200 | `read` |
| `search_documents` | 几个词都要出现，不分大小写；`exact` 是整句。标题里有的在前，其次按更新时间。给到块：编号、前后文字、旁边的块；每篇最多 3 处，指定一篇时最多 50 处。`has` 只看有某种块的 | `read` |
| `read_document` | 一块一块的 Markdown，带编号。`section` 只读一个标题下面的 | `read` |
| `get_outline` | 标题和它们的编号，块数、词数、字数 | `read` |
| `export_document` | 整篇的 Markdown、HTML 或纯文字，不带编号 | `read` |
| `list_versions`、`compare_versions` | 历史版本；两个版本之间，或者和现在比，哪些块加了、删了、改了、移动了 | `history.read` |
| `list_files`、`get_file` | 图片和附件。图片（PNG、JPEG、GIF、WebP，5 MB 以内）直接给模型看，文字文件给文字，别的只说是什么 | `files.read` |

读、大纲、导出、文件都可以带 `version`，看那个版本的，还要有 `history.read`。

- **长文分段**：一次最多 40,000 个字符，`next` 是下一段从哪里开始。单独一块就超过时会截断，并在 `cut` 里写明它一共多长，其余的用导出拿。
- **图片写成** `![…](yueditor:file/<块的编号>)`，不会把 base64 塞进正文。拿文件要给文档、块和第几个，不能给文件名：同一个用户的任何文件都能用同一把钥匙打开，所以只有在看得到的文档里出现过的才给。设备把 32 KB 以内的图片直接留在块里，更大的单独存成文件，两种拿法一样。
- **表格**写成 Markdown 的表格。没有写对齐方式（`align`）的也一样；内容实在认不出来的块才退成 JSON。
- **导出 HTML 会略过编辑器不认识的块**，例如应用自己的画板。略过了哪些写在 `omitted` 里。Markdown 里它们是一段 JSON，不会丢。
- **搜索只按字面**，没有索引：第一次把看得到的都打开，之后只重新打开变过的。记在内存里的文字每把密钥最多 32 MB，超出的下次再打开。有一篇损坏时跳过它，别的照样搜。

## 权限

每把密钥一份 JSON，格式和算法见[设计](../../docs/design/2026-12-25-mcp.md#权限)。工具里拿到的是 `View`，它只给这把密钥看得到的：

- 看不到的和不存在的，每个工具的回答都一字不差。
- 看不到的文件夹，名字和编号也不出现在它里面的文档上。
- 不在任何文件夹里的文档，按所有文件夹里最严的规则算。不想这样，就给那个地方一个固定的编号。
- 改了权限，已经打开过的内容也立刻看不到。

## 限制

| | 默认 | 在哪里改 |
| --- | --- | --- |
| 每分钟请求 | 60 | 权限里的 `limits.perMinute` |
| 一次请求 | 1 MB | `Options::max_body` |
| 一个工具最多跑 | 30 秒 | `Options::tool_time` |
| 同时跑的工具 | 16 | `Options::max_running` |
| 同时打开的密钥 | 64 | `Options::max_open` |
| 多久没用就抹掉 | 10 分钟 | `Options::idle` |
| 编辑器的核心每次运行 | 64 MB、2 秒 | 改不了 |

## 开发

```bash
cargo test                                  # 单元测试，以及真的 HTTP、真的 MCP 客户端
cargo clippy --all-targets -- -D warnings
cargo fmt
```

- `js/core.js` 是编辑器核心打成的一个文件，直接编进程序。编辑器改了 Markdown、对比或大纲的写法，要先构建编辑器，再运行 `node js/build.mjs` 和 `node js/fixture.mjs`，结果一起提交。
- `tests/fixtures/library.json` 是编辑器自己的同步在真的服务端上留下的，加密格式变了才要重做，见 `make.mjs`。
- `Cargo.toml` 里让依赖在测试时也优化：QuickJS 不优化要慢很多，长文的测试会碰到 2 秒的限制，时过时不过。
