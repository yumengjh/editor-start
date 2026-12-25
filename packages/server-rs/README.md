# yueditor-server（Rust）

Yueditor 文档服务核心的 Rust 实现，嵌进 Rust 后端里用。接口、规则和 [TypeScript 核心](../server/README.md)相同：`blocks/v1` 协议、增量拉取、推送去重、块级冲突，客户端仍是 `@yumg/yueditor/sync` 的 `createHttpSync` 和 `createLibrarySync`，不用改。两边用同一批随机请求对照测试。

它不是一个可以直接部署的服务：路由挂在哪里、谁能读写、什么时候清理，都由宿主决定。还没有发布到 crates.io。

## 选哪一个

| 需要 | 用 |
| --- | --- |
| 后端是 Rust，或者服务器内存小、不想为同步装 Node | 这个 |
| 服务端版本历史与恢复 | TypeScript 核心。这里还没有，版本接口返回 `unsupported` |
| PostgreSQL | TypeScript 核心，或者自己实现下面的 `DocStore` |
| 在后端直接导入、读出整篇文档（`importDocument`、`getDocument`） | TypeScript 核心 |

SQLite 的表和 TypeScript 核心的默认表（前缀 `yueditor_`）相同，同一个数据库文件可以换着用。

### 内存

下面是一次对比：同一台 Mac（arm64）、同样的负载：把 200 篇各 200 块的笔记推送进 SQLite，再拉取 2000 次。数字是进程占用的物理内存（RSS），单位 MB。

| | 空闲 | 最高 | 结束 8 秒后 |
| --- | ---: | ---: | ---: |
| Rust | 3.6 | 11.8 | 11.1 |
| Go | 18.1 | 38.4 | 28.3 |
| Vert.x，GraalVM 原生镜像 | 47.9 | 109 | 83 |
| 同上，`-Xmx32m` | 47.3 | 62.5 | 55.0 |
| Node，完整的 TypeScript 核心 | 59.8 | 357 | 355 |

**这不是对等的比较**：Rust、Go 和 Vert.x 测的是简化的替身，只做同样的读写，没有冲突检查、排序键和推送去重，做的事比完整协议少；只有 Node 一行是完整的核心。Rust 一行也不是这个包的实测值。数字用来看量级，不能当作承诺。

## 接到 axum 上

需要 Rust 1.82 以上，以及 C 编译器（SQLite 随包编译）。

```toml
[dependencies]
yueditor-server = { git = "https://github.com/yumengjh/editor-start" }
axum = "0.8"
tokio = { version = "1", features = ["rt-multi-thread", "macros", "net", "time"] }
```

宿主实现两个 trait：`Host` 决定谁能做什么，`HttpHost` 从请求头里认出是谁。

```rust
use std::sync::Arc;

use axum::http::{header, HeaderMap};
use axum::Router;
use yueditor_server::http::{router, HttpHost};
use yueditor_server::storage::SqliteStore;
use yueditor_server::{Action, Error, ErrorCode, Host, Result, ServerCore};

struct User {
    id: String,
}

struct App;

impl App {
    /// 换成自己的登录检查。
    fn user_of(&self, token: &str) -> Option<User> {
        (token == "secret").then(|| User { id: "u1".into() })
    }
}

impl Host for App {
    type Ctx = User;

    /// 文档已经按用户分开（见 `document`），所以自己的都能读写。
    fn authorize(&self, _user: &User, _doc_id: &str, action: Action) -> bool {
        matches!(action, Action::Read | Action::Write | Action::Create)
    }
}

impl HttpHost for App {
    fn context(&self, headers: &HeaderMap) -> Result<User> {
        headers
            .get(header::AUTHORIZATION)
            .and_then(|value| value.to_str().ok()?.strip_prefix("Bearer "))
            .and_then(|token| self.user_of(token))
            .ok_or_else(|| Error::new(ErrorCode::Unauthenticated, "Sign in first"))
    }

    /// 存进数据库的文档 id。每个用户各有各的，互相看不到。
    fn document(&self, user: &User, doc_id: String) -> String {
        format!("{}/{doc_id}", user.id)
    }
}

#[tokio::main]
async fn main() -> std::result::Result<(), Box<dyn std::error::Error>> {
    let core = Arc::new(ServerCore::new(SqliteStore::open("yueditor.db")?, App));
    let app = Router::new().nest("/api/yueditor", router(core));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:8787").await?;
    axum::serve(listener, app).await?;
    Ok(())
}
```

客户端的 `url` 写 `/api/yueditor`。只想先试一下，运行仓库里的例子（谁都能读写，不要对外开放）：

```bash
cargo run --example serve -- 127.0.0.1:8787 test.db   # 不给文件名时只存在内存里
FILES=test.files cargo run --example serve -- 127.0.0.1:8787 test.db   # 也存大文件
```

- `document` 默认原样返回地址里的 id。**有多个用户时一定要改**：`createLibrarySync` 的索引在每个用户那里都叫 `index`，不分开就会混在一起。改过的 id 仍不能超过 256 个字符。
- 这两个 trait 的方法都不是异步的。`context`、`document` 和推送前的 `policy` 在处理请求的线程上调用，不要在里面等数据库或网络；读写存储，连同其中的 `authorize`，在 tokio 的阻塞线程里做。
- 限流、跨域、压缩由宿主加在路由外面。
- 错误是 `{ "error": { "code", "message" } }`，状态码和 TypeScript 核心相同。内部错误的原因只写到标准错误输出，不发给客户端。

提供的路由：`GET /docs/{docId}/info`、`GET /docs/{docId}/changes`、`POST /docs/{docId}/push`。请求和响应的格式、冲突规则见 [TypeScript 核心的说明](../server/README.md#http-接口)。打开了大文件时，还有下一节的五个。

## 大文件

图片、附件这样的大文件可以不放在块里，单独存在服务器的目录或者 S3 兼容的存储里（`blobs/v1`）。端到端加密的同步要用它，见[设计文档](../../docs/design/2026-12-24-encrypted-sync.md)。TypeScript 核心还没有。

不打开时，`info` 和以前一样，这些路由回答 404。打开要做两件事：给核心一个存放的地方，再在 `Host` 里说清文件归谁。

```rust
use yueditor_server::blobs::{Blobs, DiskStore};

let blobs = Blobs::new(DiskStore::open("yueditor.files")?);
let core = ServerCore::new(SqliteStore::open("yueditor.db")?, App).with_blobs(blobs)?;
```

```rust
impl Host for App {
    // …上面的方法

    /// 这个人能读写谁的文件。
    fn blob_owner(&self, user: &User, _action: Action) -> Option<String> {
        Some(user.id.clone())
    }

    /// 这篇文档里提到的文件是谁的。
    fn document_owner(&self, doc_id: &str) -> Option<String> {
        doc_id.split_once('/').map(|(user, _)| user.into())
    }
}
```

两个方法说的必须是同一回事，否则还在用的文件会被当成没人用的清掉。只要有一篇文档的 `document_owner` 是 `None`，清理就整个停下并报错，不去猜。

| 请求 | 回答 |
| --- | --- |
| `POST /blobs/check` `{names}` | `{missing: [{name, url}]}`：要上传哪些，传到哪里。已经有的算作刚用过 |
| `PUT /blobs/{name}` | 204。内容是文件的字节 |
| `POST /blobs/stored` `{names}` | `{missing: [name]}`：直接传到 S3 之后问一次，服务器去确认。没有确认过的不算存好 |
| `POST /blobs/links` `{names}` | `{links: [{name, url}], missing: [name]}`：到哪里下载 |
| `GET /blobs/{name}` | 文件的字节 |

- 名字必须是 64 个小写十六进制字符，一次最多 1000 个。内容和名字是否对得上由客户端负责，服务器不检查。
- `url` 是 `blobs/<名字>` 时，接在挂载点后面，要带请求头；是完整的地址时，直接用，不要带请求头。
- 推送提到文件的块之前，**每次都要先 `check`**，很久以前传过的也要：没有块提到的文件会被清掉。
- 同一个文件正在存或正在清理时，`PUT` 和 `stored` 回答 409，过一会儿从 `check` 重新开始。
- 有哪些文件、多大、在哪里，记在存储的一张表里（`BlobTable`），不去列目录。`SqliteStore` 有，表名是 `yueditor_blobs`；`MemoryStore` 没有。

### 放在哪里

| 类型 | 说明 |
| --- | --- |
| `DiskStore` | 一个目录，里面按归属分文件夹。边收边写，60 MB 的文件上传或下载时，每个请求多占 1–4 MB 内存；先写临时文件，写完再改名，断开的上传不留东西。同一个目录只能给一个进程用 |
| `S3Store` | S3 兼容的存储，要打开 feature `s3`。设备拿着签名的地址直接上传和下载，地址一小时内有效；服务器自己只问文件在不在（HEAD）和删除（DELETE）；宿主要在服务器上打开文件时（例如给 agent 看图片），`ServerCore::read_blob(owner, name, max)` 由服务器去取，目录和 S3 都能用；反过来 `ServerCore::write_blob(owner, name, bytes)` 把服务器自己做出来的文件存进去（agent 加的图片），已经有的不再存。支持 `bucket.endpoint` 和 `endpoint/bucket` 两种写法 |

中途可以换。每个文件记着自己在哪里，新文件放第一个，后面的只用来找旧文件：

```rust
let blobs = Blobs::new(S3Store::new(options)?).and_from(DiskStore::open("yueditor.files")?);
```

- 记住的是 `BlobStore::id`：目录是 `disk`，S3 是 `s3:<桶>/<前缀>`，不含服务商的地址。换服务商时把文件搬到同名的桶，就能接着用；没有搬就不要用同样的桶名和前缀。
- 漏掉的地方用 `core.unknown_stores()` 查，里面的文件当作没有，也不会清理。
- `S3Store::probe()` 真的去问一次，用来在启动时发现密钥或桶不对。密钥要有读、写、删除和列出（`ListBucket`）的权限：没有最后一个，S3 对不存在的文件回答 403，分不清是没有还是不让看。
- 桶要允许网页跨域 `GET` 和 `PUT`。
- 直接传到 S3 的文件，服务器事先拦不住过大的，`stored` 时才发现并删掉。
- 别的存储实现 `BlobStore`。经过服务器的写 `create` 和 `open`；设备直接访问的让 `remote` 返回 `true`，并写 `url`。

## 策略与提交通知

`Host` 还有几个可以改的方法，不写就用默认值：

| 方法 | 用途 | 默认 |
| --- | --- | --- |
| `policy(doc_id)` | 这篇文档的上限和保留时间 | 见下表 |
| `on_commit(event)` | 每次写入之后调用，带文档 id、新游标、改动的块 id 和 `Ctx`。可以用来通知其他设备来拉取 | 什么都不做 |
| `blob_policy(owner)` | 大文件的上限和保留时间：`max_blob_bytes` 默认 64 MiB，也在 `info` 的 `limits.maxBlobBytes` 里；`unused_ms` 默认 7 天 | 左边的默认值 |
| `now()` | 当前时间，测试时可以换掉 | 系统时间 |

| `Policy` 的字段 | 默认 | 含义 |
| --- | ---: | --- |
| `limits.max_push_bytes` | 4 MiB | 一次推送的请求体。由 `http` 检查，自己调用 `push` 时要自己限制 |
| `limits.max_changes_per_push` | 5,000 | 一次推送的操作数 |
| `limits.max_block_bytes` | 512 KiB | 一个块 |
| `limits.max_pull_limit` | 2,000 | 拉取一页的块数 |
| `max_pull_bytes` | 4 MiB | 一次回答里所有块的 JSON 加起来多大，超过就分页；一个块自己就更大时除外。回答发完之前都占着内存，内存很小时可以调低 |
| `tombstone_ms` | 30 天 | 删掉的块记多久。离开更久的客户端会重新拉取整篇 |
| `push_record_ms` | 7 天 | 推送在多久之内可以安全重试 |

`limits` 会通过 `info` 告诉客户端，客户端按它分批推送。`max_pull_bytes` 不在里面，客户端也不用知道，有下一页就接着取。TypeScript 核心没有这一项，一页只按块数分。

## 定时清理

删掉的块和推送记录不会自己消失。每天调用一次 `maintenance`：

```rust
let cleaner = core.clone();
tokio::spawn(async move {
    let mut day = tokio::time::interval(std::time::Duration::from_secs(24 * 60 * 60));
    loop {
        day.tick().await;
        let core = cleaner.clone();
        let work = move || -> yueditor_server::Result<()> {
            for doc_id in core.storage().documents()? {
                core.maintenance(&doc_id)?;
            }
            core.clean_blobs()?; // 打开了大文件时
            Ok(())
        };
        if let Ok(Err(error)) = tokio::task::spawn_blocking(work).await {
            eprintln!("{error}");
        }
    }
});
```

`documents()` 是 `SqliteStore` 自己的方法，别的存储由宿主列出文档。删除整篇文档用 `core.delete_document(doc_id)`，它不检查权限。这里的 id 都是 `document` 改过之后的。

`clean_blobs` 删掉没有块提到、而且 7 天没有上传或 `check` 过的文件：

- 要读一遍这个归属下的全部块，但只在有这么旧的文件时才读。
- 清理和推送可以同时进行。推送先把提到的文件记为刚用过，清理删之前再看一次这个时间。
- S3 删除失败时，返回错误，下次再试。这期间文件已经算不存在，有设备要用会重新上传。
- 数据库恢复成旧备份后，后来删掉的文件在里面还有记录。`DiskStore` 每次都看文件在不在；S3 的文件，`check` 遇到 7 天没有用过的会去问一次，只有这些才可能被删过。

## 存储

| 类型 | 说明 |
| --- | --- |
| `SqliteStore` | 一个 SQLite 文件、一个连接，读写排队进行。`open(path)` 打开文件，没有就新建；`new(connection)` 用宿主自己打开的 `rusqlite` 连接。两者都会建好表，并打开 WAL。宿主自己的表可以放在同一个库里，用 `connection()` 取得连接，拿着它的时候别的请求都在等 |
| `MemoryStore` | 只在内存里，测试用 |

别的数据库实现 `storage::DocStore`，一共九个方法。最要紧的是三条：

- `commit` 要么全部写入，要么什么都不写；文档当前的 `rev` 和 `expect_rev` 不同时返回 `false`。并发的推送靠它分出先后，输的一方由核心重算，最多 8 次。
- `scan` 按 `(key, id)` **逐字节**排序。数据库默认按语言排序时，要给 `key` 指定二进制排序。`places` 的顺序相同。
- `scan` 把块一个个交给回调，到了 `max_bytes` 就停下并返回 `true`。放不下的块不要先读进内存，占多少内存就看这里。

## 不用 axum

| feature | 内容 | 默认 |
| --- | --- | --- |
| `sqlite` | `SqliteStore`，依赖 `rusqlite` | 开 |
| `axum` | `http` 模块，依赖 `axum` 和 `tokio` | 开 |
| `s3` | `S3Store`，依赖 `ureq`（`rustls` 加密，自带根证书） | 关 |

都关掉就是普通的 Rust 代码，不带异步运行时，也不带数据库：

```toml
yueditor-server = { git = "https://github.com/yumengjh/editor-start", default-features = false }
```

```rust
use yueditor_server::{storage::MemoryStore, PullOptions, ServerCore};

let core = ServerCore::new(MemoryStore::default(), App);
let answer: String = core.push(&user, "note-1", body)?; // 请求和响应都是 JSON 文本
let page: String = core.pull(&user, "note-1", &PullOptions::default())?;
let info = core.info(&user, "note-1")?; // 一个可以用 serde 序列化的结构
```

每次调用都会等存储完成，在异步程序里放进阻塞线程。

## 还没有的

- 服务端版本与恢复。`info.features.versions` 是 `false`，客户端没有传 `versions: true` 就不受影响，版本历史留在各自的设备上。
- 实时通知。客户端靠拉取看到别人的改动，宿主可以在 `on_commit` 里接自己的推送通道。
- 和 TypeScript 核心共用数据库时，这里的 `delete_document` 不会删掉那边存的版本（`yueditor_kv` 表）。
- 不清洗块里的内容。要把文档渲染给别人看时，由宿主过滤，和 TypeScript 核心一样。

## 测试

```bash
cargo test --features s3                    # 排序键、游标、块哈希、分页，大文件的路由和清理
cargo build --release --example serve       # 对照测试要用这个程序
```

S3 的签名对照了 AWS 文档里的例子，其余用测试里的一个假 S3，它自己再验一遍签名。**还没有连过真的 S3。**

对照测试在仓库根目录运行，它把同样的请求同时发给两个核心，比较回答：带各种难写内容的块的哈希、落后的客户端发来的随机推送、应当拒绝的请求，两个真的编辑器之间的同步，以及用 `createLibrarySync` 的两台设备。没有先构建 `serve` 时会跳过，不会报错。

```bash
pnpm vitest run packages/server-rs
```

构建目录不在 `packages/server-rs/target` 时，运行测试前设好同样的 `CARGO_TARGET_DIR`。
