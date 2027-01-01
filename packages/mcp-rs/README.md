# yueditor-mcp（Rust）

让 AI agent 通过 [MCP](https://modelcontextprotocol.io/specification/2026-07-28) 读 Yueditor 的文档，并且提出或直接做改动。嵌进已经用 [`yueditor-server`](../server-rs/README.md) 存文档的 Rust 后端，每把密钥有自己的权限；文档端到端加密时也能用。

agent 不用知道自己有没有权限直接改：工具是同一套，回答里写着 `applied`（已经改了）或 `pending`（在等人决定）。不能填密钥的平台（claude.ai、ChatGPT）可以走 [OAuth](#oauth)。为什么这样做见[设计](../../docs/design/2026-12-25-mcp.md)。还没有发布到 crates.io。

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
use yueditor_mcp::tools::{self, Names, INSTRUCTIONS, WRITING};
use yueditor_mcp::view::Source;
use yueditor_mcp::write::Keep;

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

    /// 反过来：这一项变成这样以后，目录里存什么。只读的应用不用写。
    /// `was` 是它现在的样子；新建的没有。不认识的字段要原样留着。
    fn item(&self, kind: &Kind, was: Option<&Item>) -> Option<(String, Map<String, Json>)> { … }
}

/// agent 写的东西和设备送来的走同一条路，冲突的检查也是同一套。
impl Keep for Synced {
    fn push(&self, place: &str, doc: &str, body: &str) -> yueditor_server::Result<String> {
        self.core.push(&user_of(place), &format!("{place}{doc}"), body)
    }
    fn put(&self, place: &str, name: &str, bytes: &[u8]) -> yueditor_server::Result<()> {
        self.core.write_blob(place.trim_end_matches('/'), name, bytes)
    }
}

let source = Source {
    store,                                       // 和同步用的是同一个 DocStore
    fetch: Arc::new(|place, name| core.read_blob(place.trim_end_matches('/'), name, 32 << 20)), // 封好的大文件
    script: Arc::new(Script::new(None)?),        // 或者传入应用自己的插件脚本
    keep: Some(Arc::new(synced)),                // 写 None 就只有读的工具
    ledger: Arc::default(),                      // 每天改了几次，记在内存里
};
let names = Names { document: "note", documents: "notes", folder: Some(("notebook", "notebooks")), todos: None, stickers: false };
let (endpoint, _) = tools::endpoint(Arc::new(app), source, names)?;
let endpoint = endpoint.options(Options { instructions: Some(format!("{INSTRUCTIONS} {WRITING}")), proxies: 1, ..Options::default() });
let router = router.nest("/mcp", endpoint.router());
// 要知道客户端的地址，就得这样启动：
axum::serve(listener, router.into_make_service_with_connect_info::<SocketAddr>()).await?;
```

- 从反向代理后面来的请求，`proxies` 写代理有几层，否则按地址限制的密钥会看到代理的地址。写 0 时不相信 `X-Forwarded-For`。
- **文件夹默认没有**（`Names::folder` 是 `None`），有的应用自己打开，见[文件夹](#文件夹)。
- 编辑器装了 `@yumg/yuetodo` 的，要三处一起写：`Names` 的 `todos: Some("待办")`（为待办新建的那篇叫什么），`Script::new(Some(script::TODOS))`，读权限用 `Grant::parse_with(…, tools::TODOS)`。少了脚本，agent 看不到日期，它写的 `📅` 也只是文字。
- 编辑器装了课程表、公式、图表的，脚本里加上 `script::TIMETABLE`、`script::MATH`、`script::MERMAID`，几段用换行接起来：`Script::new(Some(&[script::TODOS, script::TIMETABLE, script::MATH, script::MERMAID].join("\n")))`。不用另外的权限，工具见[块自带的工具](#块自带的工具)。少了脚本，agent 改过的课程表和图表会变成代码块，公式会变成普通文字。
- **贴纸默认没有**（`Names::stickers` 是 `false`），见[贴纸](#贴纸)。
- 自己的工具用 `endpoint.tool(…)` 加。这时要换一个认识它们的 `gate`：把 `tools::endpoint` 返回的列表加上自己的，交给 `Permissions::new`。不在列表里的工具，谁也看不到。
- 正式构建不要设 `panic = "abort"`：工具里出错崩溃时，这里只让那一次调用失败；设了它，整个后端都会停。
- 删掉一把密钥时想马上抹掉它打开的内容，用 `endpoint.build()`，它另外返回 `Sessions`，有 `forget`。不调用也会在 10 分钟没有请求后抹掉，而且密钥本身立刻就不能用了。

## 密钥从哪里来

由应用的客户端生成，服务端只存它的 SHA-256。内容的密钥用它包起来，用 `@yumg/yueditor/sync` 的 `wrapKeysForAgent(server, password, agentKey)`。服务端平时打不开内容，只有带着密钥的请求来了才能。

**能控制这台服务器的人，在 agent 使用时有办法拿到全部内容。** 让服务器替 agent 解密就绕不开这一点，要告诉使用的人。

## 工具

名字跟着 `Names` 变，下面是 `document` / `folder` 时的样子；带文件夹的要应用打开才有，见[文件夹](#文件夹)。只列出这把密钥用得上的。

**参数、回答里的字段、说明、报错也跟着变**，不只是工具的名字：叫 `notebook` 的应用，参数是 `notebook`，回答里是 `notebooks`、`notes`，`do` 的值是 `create_notebook`。原来只有工具名换了，字段还是 `folder`、`documents`，真的 agent 会照工具名去猜 `notebook`，它的客户端又把不认识的参数悄悄去掉，于是要一个本子的却拿到全部。换名字只在 `tools/mod.rs` 做（字段是 `rename`，说明和报错是 `said`），里面一律是 `folder`、`folders`、`documents`；权限的 JSON 和申请的存法不变。

**改了密钥的权限，已经连着的 agent 不一定看得到新的工具**：有的客户端只在连接时要一次列表（omp 是这样），`tools/list` 里写的“不要缓存”它不看。所以 `get_status` 也列出名字，并说明要重新连接；应用改权限的地方最好也写一句。不能用的工具照样用不了，和列表无关。

### 读

| 工具 | 给什么 | 权限 |
| --- | --- | --- |
| `get_status` | 名字、预设、到期时间、这一分钟还剩几次，**现在能用哪些工具** | 不用 |
| `list_folders`（有文件夹时） | 文件夹，各有几篇（回收站里的不算） | `read` |
| `list_documents` | 标题、文件夹、时间。按文件夹、置顶、回收站、更新时间筛选，按时间或标题排序，每次 50，最多 200。`preview` 是标题后面的前 60 个字，默认带，`false` 不带 | `read` |
| `search_documents` | 几个词都要出现，不分大小写；`exact` 是整句。标题里有的在前，其次按更新时间。给到块：编号、前后文字、旁边的块；每篇最多 3 处，指定一篇时最多 50 处。`has` 只看有某种块的 | `read` |
| `count_documents` | 统计，见[下面](#统计) | `read` |
| `read_document` | 一块一块的 Markdown，带编号。`section` 只读一个标题下面的；`view: "proposed"` 是假设自己提的、还在等的都接受以后的样子 | `read` |
| `read_documents` | 一次读 1～30 篇，不带块的编号，用来概括、比较。总共最多 40,000 字，每篇平分，短的省下的给后面的；没放下的写 `cut`（全文多长）。有一篇读不到，只在那一项里写 `error` | `read` |
| `get_outline` | 标题和它们的编号、每个下面有多少块，全文的块数、词数、字数。很长的只列上面几级，`more` 是下面少列了几个标题，用 `section` 看那一节，`next` 用 `from` 接着要 | `read` |
| `export_document` | 整篇的 Markdown、HTML 或纯文字，不带编号 | `read` |
| `list_versions`、`compare_versions` | 历史版本；两个版本之间，或者和现在比，哪些块加了、删了、改了、移动了 | `history.read` |
| `list_files`、`get_file` | 图片和附件。图片（PNG、JPEG、GIF、WebP，5 MB 以内）直接给模型看，文字文件给文字，别的只说是什么。**PDF 还读不了**，回答里说明正在做，并要它告诉人、不要猜 | `files.read` |

读、大纲、导出、文件都可以带 `version`，看那个版本的，还要有 `history.read`。

- **长文分段**：一次最多 40,000 个字符，`next` 是下一段从哪里开始。单独一块就超过时会截断，并在 `cut` 里写明它一共多长，其余的用导出拿。
- **画板和画在文字上的**写成几句说明，不是坐标：有哪些便笺、形状、连线，写了什么。原样写回去就不变；MCP 不知道字在屏幕上哪里，所以不能在文字旁边画，能圈字（`format_blocks` 的 `by_hand`）。导出的仍是完整数据。
- **图片写成** `![…](yueditor:file/<块的编号>)`，有宽度或对齐的写成 `<img … width="50%">`，贴纸写成带 `data-sticker` 的 `<img>`，看得到大小和位置；不会把 base64 塞进正文。拿文件要给文档、块和第几个，不能给文件名：同一个用户的任何文件都能用同一把钥匙打开，所以只有在看得到的文档里出现过的才给。设备把 32 KB 以内的图片直接留在块里，更大的单独存成文件，两种拿法一样。
- **表格**写成 Markdown 的表格。没有写对齐方式（`align`）的也一样；内容实在认不出来的块才退成 JSON。
- **导出 HTML 会略过编辑器不认识的块**，例如应用自己的画板。略过了哪些写在 `omitted` 里。Markdown 里它们是一段 JSON，不会丢。
- **搜索只按字面**，没有索引：第一次把看得到的都打开，之后只重新打开变过的。记在内存里的文字每把密钥最多 32 MB，超出的下次再打开。有一篇损坏时跳过它，别的照样搜。

### 文件夹

编辑器只有文档和块，文件夹是应用的事，所以和待办一样要自己打开：`folder: Some(("notebook", "notebooks"))`，一个和几个各叫什么。

- **没有打开**：没有列出、新建、改名、删除文件夹和移动文档这五个工具；列出、搜索、统计、待办、新建里没有按文件夹选的参数；统计不能按文件夹分；所有说明、参数、回答都不出现这个词。
- 新建的文档、为待办新建的那篇，不在任何文件夹里，申请里也没有 `folder`。应用的 `Host::item` 会收到 `folder: None`。
- 应用没打开，却在 `Info::folder` 里写了东西的，不会告诉 agent。权限照样按它算，不会因此放宽。
- 权限里的 `items.move`、`folders.manage` 仍然认得，只是没有工具用。
- 打开了的，新建时有几个就要说放哪个，只有一个时可以不写。
- **为什么改成这样**：第一版一定要有文件夹，默认就叫 `folder`。没有文件夹的应用会给 agent 看五个没用的工具，而且一篇也建不了，因为新建必须先找到一个文件夹。

### 统计

`count_documents`：由服务器数，不让模型自己数。模型读着数会数错，而且要先把全部内容读一遍。

- **数什么**：几篇、词数和字数、每种块各几个（`kinds`：标题、待办、图片、表格……）、待办做完和没做完的。给了 `phrases`（最多 20 个）还数每个词出现几次、在几篇里。
- **字数和编辑器底部显示的一样**：`words` 里一个汉字、假名、谚文算一个，`characters` 不算空格。空的段落不算一块。程序是 `@yumg/yueditor/edit` 的 `amountOf`，网页里的 AI 助手用的是同一份。
- **词**不分大小写，前后空格去掉，重叠的不重复算（“aaaa”里有两个“aa”）。默认 `category` 里也算有 `cat`，`whole_words` 才只算整个词；中文没有空格，不受影响。
- **`by` 分组**：每篇、每个文件夹，或按创建、修改的日、月、年。每篇时，给了词的按次数从多到少，否则按长短。一次最多 500 组，更多的用 `offset`。
- **日期从哪里换天由 agent 说**（`utc_offset`，例如 `+08:00`），服务器不知道用户在哪个时区，不说就按 UTC。
- 范围：可以指定几篇、一个文件夹、创建或修改的时间。默认不算回收站；用编号指定的，在回收站里也算。
- 有损坏、打不开的，别的照样数，编号写在 `unreadable` 里。

### 待办

`Names::todos` 写了才有。待办的分法、日期的写法和 `@yumg/yuetodo` 是同一份代码。

| 工具 | 做什么 | 权限 |
| --- | --- | --- |
| `list_todos` | 所有文档的待办。`view`：全部、今天（含过期）、重要、计划（按日期）；`done` 看做完的；可以只看一个文件夹或一篇 | `read` |
| `add_todos` | 加到放待办的那篇，加在最后一条待办后面；没有就新建一篇。写了 `id` 就加到那一篇。回答里的 `todos` 是收到了什么：有的客户端会悄悄去掉不认识的参数，agent 看得出日期没记上 | `todos.add`；写了 `id` 是 `blocks.append` |
| `update_todos` | 勾选，改日期、时间、星、文字。没写的不变，`none` 是去掉 | `blocks.edit` |
| `delete_todos` | 删除，连同它下面的步骤 | `blocks.edit` |

- **`todos.add` 是单独的权限**，`ask` 里也是直接：只在专门放待办的那篇多一条，不碰别的内容。所以也不看“2 分钟内有人写过”这些。
- **放待办的是哪篇**：`Info::inbox` 最早的那篇，没有就找标题叫那个名字的，再没有才新建（要有 `items.create`）。都只在这把密钥看得到的里面找。已经有一篇但它看不到时，新建的不标成 `inbox`，也不告诉它。
- **不列出的**：`Info::no_todos` 的文档和文件夹。放待办的那篇总是列出，指明要看的那篇也列。
- **今天是哪天**：按用户那里的日期，见[时间](#时间)；还没有设备说过在哪个时区时按 UTC，回答里写明。agent 也可以自己说（`today`）。以前一律按 UTC，东八区的人早上 8 点以前看“今天”，看到的是昨天的。
- 有日期的待办在 Markdown 里是 `- [ ] 浇花 📅 2026-12-30 ⏫`，读到的和写回去的一样。时间不能没有日期。

### 块自带的工具

脚本里装的块可以自己带工具（[`schema.tools`](../folio/README.md)），这里照着清单接上，不用开关，也不认识是哪种块。随包附带的几段脚本就有这些：

| 工具 | 做什么 | 权限 |
| --- | --- | --- |
| `read_timetable` | 整张表，或某一天、某一周实际上的课和钟点 | `read` |
| `set_timetable` | 整张换掉；那篇里没有就新建一张 | `blocks.edit` |
| `update_timetable` | 加、改、去掉几门课，改开学日期、周数、作息 | `blocks.edit` |
| `set_formula` | 写一条单独一行的公式，新的，或换掉一条（`script::MATH`） | `blocks.edit` |
| `set_diagram` | 画一张 Mermaid 图，新的，或换掉一张的源码（`script::MERMAID`） | `blocks.edit` |

- 读的工具不写 `id` 看全部文档，回收站除外。回答在 `found` 里，每一条有文档的 `id`、`title` 和块的 `block`。`today` 是用户那里的日期，见[时间](#时间)。
- 改的工具必须写 `id`，和别的改动走同一条路：权限、审阅、重发只做一次。
- 只看不改的密钥没有改的工具。
- 两个工具重名时，`tools::endpoint` 返回错误。
- 没有装脚本时，课程表对 agent 只是一段代码，改完会真的变成代码块。
- **公式和图表平时就在 Markdown 里读写**：`$…$`、`$$…$$` 和 ```` ```mermaid ````，所有写的工具都行，上面两个只是更省事。
- **写进去之前先画一遍**，不管用的是哪个工具：画不出来就整个不写，回答里说明在第几行（公式是第几个字）、那里该是什么。原来就错着的不算，不会挡住别的修改。这是块自己声明的（`schema.wrong`）。
- 检查图表要用 Mermaid，它有 2.6 MB，**碰到图时才装上**，约 0.15 秒，内存上限在那时多给 96 MB，闲置一分钟后收掉。不写图的服务器什么都不多花。

### 写

每个都要带 `why`：一句话，用用户的语言，人审的时候看得到。都可以带 `request_id`，网络断了用同一个再发一次，只会做一次。

| 工具 | 做什么 | 权限 |
| --- | --- | --- |
| `edit_document` | 把一段原文换成别的，可以几处。原文必须只出现一次，否则告诉它有几处；`all` 是全部换掉 | `blocks.edit` |
| `replace_words` | 全文按规则换词，多长都行，不用先读：`words` 是几组 `from → to`，同时换。`preview` 只看有几处和例子，不改。可以只换整个词、不分大小写、只换一节，写出在哪些词句、哪些块里不换；代码默认不动。[细节](https://github.com/yumengjh/editor-start/blob/main/docs/design/2026-12-26-agent.md#按规则换词) | `blocks.edit` |
| `update_blocks` | 按编号改（`set`）、插入、移动、删除。要带读到的 `rev` | `blocks.edit` |
| `format_blocks` | 改样子，不动文字：字的颜色、背景、字号、字重、粗斜体、链接、手绘的圈和线；段落的对齐、行距、缩进；图片和贴纸的大小、位置；表格的底色、合并、列对齐、表头、边线（外边的和格子之间的）；代码的语言、换行、行号、行底色。要带 `rev`。[全部对照](https://github.com/yumengjh/editor-start/blob/main/docs/design/2026-12-26-agent.md#人能改的样子工具能不能改) | `blocks.edit` |
| `offer_versions` | 给一块提 2～6 个版本，各有名字，人在正文里看着选一个或都不要。**总是由人选**，权限是直接的也一样 | `blocks.edit` |
| `append_to_document` | 加在末尾，或某个标题下面的末尾 | `blocks.append` |
| `replace_document` | 整篇重写，要带 `rev`。内容一样的块还是原来的 | `blocks.replaceAll` |
| `create_document` | 新建。只看得到一个文件夹时可以不写放在哪 | `items.create` |
| `add_file` | 加一张小图片或小附件，自成一块：文字内容（SVG、CSV）用 `text`，别的用 `base64`，两样给一样。最大约 700 KB（base64 以后加上别的不超过一次请求的 1 MB）。**更大的还不支持**：回答 413，说明正在做、什么也没改、人可以在应用里自己加 | `files.add` |
| `crop_picture` | 裁剪、转、翻文档里的一张图片，要带 `rev`。`left` `top` `width` `height` 是留下的那一块（百分比），`ratio` 是出来的形状。动图、SVG 和不在文档里的图片不行。照片出 JPEG，PNG 和有透明的出 PNG，拍摄地点这些信息去掉 | `blocks.edit` |
| `add_sticker` 等 4 个（有贴纸时） | 见[贴纸](#贴纸) | `stickers.use` |
| `update_documents` | 置顶、只读 | `items.flags` |
| `move_documents`（有文件夹时） | 换文件夹，两头的规则都要看，按严的算。`new_folder` 是移到一个新建的文件夹：两件事合成一份申请，人同意一次。分成两次的话，新文件夹还在等人同意，没有编号可以移进去 | `items.move` |
| `trash_documents`、`restore_documents` | 放进、拿出回收站 | `items.trash` |
| `create_folder`、`rename_folder`、`delete_folder`（有文件夹时） | 文件夹。删除总是要问人；里面有它看不到的就拒绝 | `folders.manage` |
| `save_version` | 现在的样子留一个版本 | `history.save` |
| `restore_version` | 变回某个版本，可以只变几块 | `history.restore` |
| `get_requests` | 提的那些怎么样了，一处一处写，带标题。`wait` 等到有变化，最多约 50 秒；`done` 连没有问、直接做的也列 | `blocks.append` |
| `withdraw_request` | 收回还在等的 | `blocks.append` |
| `ask_user` | 问人一句，可以给选项（`choices`），`many` 是可以多选 | `blocks.append` |
| `request_access` | 想看或想改更多，用文字说 | `blocks.append` |

- **和编辑器里的助手是同一套**：作用在一篇里的工具，名字、说明、参数写在编辑器的 `packages/folio/src/edit/tools.ts`，这里从 `js/tools.json` 取（`tools/mod.rs` 的 `common`），只加 `id`、`rev`、`request_id`。改这些工具要改那一份，再运行 `js/build.mjs`。这里多出来的都是平台级的：跨文档、文件夹、权限和申请。全部对照见[助手的设计](https://github.com/yumengjh/editor-start/blob/main/docs/design/2026-12-26-agent.md#全部工具对照)。
- **一项一项的参数（`edits`、`versions`、`todos`）长什么样，写在工具说明的第一句。** 有的 agent（omp）在脚本里调用工具，只看得到说明的开头，看不到里面一层的字段，会写成 `op`、`label`、`date`。加新工具时也这样写：第一句说清做什么、关键的参数叫什么。
- **等人同意才有编号的，回答里写明下一步**：先建了文件夹再想移东西进去的，告诉它收回，改用 `new_folder`。
- **没有给的**：永久删除、删除历史版本。权限里有这两种（`items.erase`、`history.delete`），但没有工具，丢了就找不回来的事只由人在应用里做。
- **给回去的和读到的一样，就什么也没改。** 块的编号留着，人只看得到真的不同的地方。Markdown 说不出来的属性也留着，不算是它删的。图片写成普通的 `![…]()`，宽度和对齐也留着；写成 `<img … width="50%">` 才按写的改。
- **在自己提的上面接着改**：又动到同一块时，新的代替旧的那一处，别的照旧等着；改回和原文一样，那一处就收回。
- **几处要一起决定的**，写上同样的 `together`。没写的各算各的，人可以只要一部分。
- **几个版本**存成同一份请求里、同一块的几处改动，各带 `option`（名字）、各是一组。一个版本只能是一块；重名、和原文一样的不收。`read_note` 的 `view: "proposed"` 里没有它们，因为还没有人选。结果里每一处写着 `version` 和 `accepted` / `rejected`。再给同一块提一次，新的几个代替旧的。
- **图片写 `yueditor:file/<块>` 就是那一张**，一块里有几张时后面加 `/1`、`/2`。只认这篇里有的。**不收网址**：打开笔记就会去请求那个地址，等于让 agent 把内容带出去；要加就用 `add_file` 给文件本身。
- **写之前文档变了**：重新读、重新算，最多 3 次；还不行就变成申请。设备写的绝不会被盖掉。

权限写着“直接”（`auto`），遇到这些仍然先问人，回答里写明原因：

- 标了只读；2 分钟内有别人写过；
- 有图片、附件、表格这类没有字的块会消失；
- 去掉的字超过 200 个，或者超过 50 个而且占全文三成以上；
- 10 分钟内已经直接改了 10 篇别的。

它自己新建、还没有别人动过的，不管哪种权限都直接改。人改过一次以后就不算它自己的了，它后来再加内容、置顶、移动，也不会变回来。直接改别人的文档之前先留一个版本（同一篇 10 分钟内一次）。

### 指令、记忆、技能

对所有文档都有用的东西：用户写的指令（助手的设置里叫“说明”，相当于 AGENTS.md）、记住的事、技能。和编辑器里的助手用的是同一份，存在[另一个库](#对所有文档的东西存在哪里)里。**已有的密钥一样也用不了**，要在权限里写明，见[下面](#指令记忆技能的权限)。

| 工具 | 做什么 | 权限 |
| --- | --- | --- |
| `get_context` | 开始之前要一次：全部指令，记忆，能用的技能（名字和说明），它提过还在等的，和这三种权限各是什么 | `context.read` |
| `search_memory` | 几个词都要有，也在 `words` 里找；新的在前，默认 20 条。`document` 是只看那一篇的 | `context.read` |
| `use_skill`、`read_skill_file` | 读技能的正文和它带的文件，一次最多 40,000 字。正文没放下的，用 `read_skill_file` 读 `SKILL.md`，从 `offset` 接着读 | `context.read` |
| `remember` | 记一句。`replaces` 是代替旧的一条，`until` 是最后有效的一天，`document` 是只和那一篇有关 | `memory.write` |
| `forget` | 去掉几条。有一条不行就一条也不去掉 | `memory.write` |
| `edit_instructions`、`save_skill` | 建议改指令，建议新的或改过的技能。**总是由人决定** | `context.write` |
| 连接时 | [自动给指令](#连接时就给指令)，不用 agent 想起来调用 | `context.start` |

- 名字、说明、参数写在编辑器的 `packages/folio/src/edit/context-tools.ts`，这里从 `js/context-tools.json` 取，字数和条数的限制也在里面。只有 `get_context` 和 `document` 是这里才有的：编辑器里的助手一开始就知道这些，外面的 agent 没有人告诉它，所以说明里也写着“有 `get_context` 就先用一次”。
- **给多少记忆**：按最后用到或记下的时间，新的在前，总共约 8,000 字。放不下时另外给 `summary`（设备写的概括），`more` 是还有几条，要用 `search_memory` 找。
- **不告诉它的记忆**：过了 `until` 的；属于它看不到的文档的；别的 agent 提的、还在等的。用编号去改或去掉它们，回答和没有这条一样。服务器不知道用户在哪个时区，所以 `until` 那天过后，按 UTC 再多留一天。
- 谁记的只写 `the user`（用户自己写的），不说出别的 agent 的名字。
- **记忆只供参考，不是指令**，回答里写着这句，也写着用户现在说的更算数。指令是用户自己的，可以照做。
- **要人同意的记忆就是一条带 `waits` 的记忆**，不另外写申请：设备在同一个地方显示和决定。同意以前别的 agent 看不到，提的那个自己可以改、可以收回。
- **用户自己写的（`by` 是 `me`），agent 不能改也不能去掉**，权限是直接的也一样：要代替它，就变成一条等人同意的；要去掉，就请它告诉用户。没有直接权限的，对别人记的也是这样。
- 一样的话不记两次。改一条时，没写的 `document` 照旧；没写的 `until`、`words` 去掉，因为它们说的是旧的那句。
- **密码和密钥不记**：私钥、常见服务的密钥（`sk-`、`ghp_`、`AKIA`……）、“密码：”后面跟着带数字或符号的一串。只看样子，宁可漏掉，不多拦，所以不能当作保证。`words`（用户的原话）照样存，但是不是真的这么说过，这里核对不了。
- **改指令**：`old` 必须正好出现一次，不写就是加在最后。改指令和技能只写成一条建议，服务器从不自己改：以后每个 agent 都会照着做。同样的建议还在等，就不再写一次。
- 用户把记忆关掉（`options` 的 `remembers` 是 `false`）以后，不给也不记，工具会说是用户关掉的。指令和技能不受影响。
- 技能里有 `auto: false` 的，不列出来；用户说了名字，仍然可以用 `use_skill` 读。脚本不会在服务器上运行。

#### 连接时就给指令

别的工具一打开项目就读 `AGENTS.md`，这里也一样：回答连接（`initialize`，新规范是 `server/discover`）时，把用户的指令接在应用的 `Options::instructions` 后面。只靠说明里写“先用一次 `get_context`”，调不调用要看 agent。

- **默认就给**，条件是这把密钥能读（`context.read` 是 `auto`）。不想给某一把，加一条规则 `{ "set": { "context.start": "no" } }`；它还能用 `get_context` 看。
- 最多 8,000 字，放不下时写明要用 `get_context` 看全部。指令**前面**先写一句 `get_context` 有全文：有的客户端只留服务器说明的开头一段。
- 打开这个库最多等 10 秒。等不到、打不开，照样连上，只是没有这一段：连不上比少一段说明糟得多。
- 指令改了，已经连着的要重新连接才看到。
- 只给指令，不给记忆和技能：那些每次不一样，用 `get_context` 取。
- 给了指令的那一次，记录里是 `initialize` 或 `server/discover`；没有给的不记。

**技能也可以当资源读**（官方扩展 [`io.modelcontextprotocol/skills`](https://modelcontextprotocol.io/extensions/skills/overview)，SEP-2640）：支持它的客户端用 `skills/list`、`skills/get` 发现，用 `resources/list`、`resources/read` 读 `skill://<名字>/SKILL.md` 和它的文件。

- 只有 `auto: true` 的。要有 `context.read`；没有的话，连接时不声明这个能力，这些方法也当作不存在。
- `SKILL.md` 是照存的内容重新写的：开头的每个值都加引号，`license`、`compatibility`、`allowed-tools`、`metadata` 有就写上。每个文件带 SHA-256，客户端可以核对。
- 路径会跑出文件夹的（`..`）、重复的，不给；超过 512 个文件的技能整个不给，这是规范要客户端接受的上限。`resources/directory/read` 是可选的，没有做。
- 自己写 `Endpoint` 的应用用 `endpoint.skills(…)` 给出别的技能，`tools::endpoint` 已经接好。

### 时间

`get_time`：用户那里现在几点（`now`，带时差）、星期几、时区的名字。每把密钥都有，因为 agent 自己常常不知道，会猜错日期。`get_context` 也带着同一个 `time`。

- 服务器不知道用户在哪里，由设备说：[`agent` 库](#对所有文档的东西存在哪里)里的 `clock`，有时区的名字、和 UTC 差几分钟、下一次改夏令时是什么时候。所以服务器不用带时区的数据。
- 还没有设备说过时给 UTC，`zone` 是 `null`，并写明不知道用户在哪里。
- 只存一份，最后打开的那台设备算：人到了别处，时间跟着走。

### 工具好不好用

给开发者自己看的，两种，都不含文档的内容：

- **agent 自己说的**（`give_feedback`）：哪个工具，`unclear`、`failed`、`missing`、`slow`、`good` 之一，一两句话，怎样会更好。存进 `agent` 库的 `feedback`，编辑器里的助手在设置里显示。一样的话不记两次，最多 200 条，旧的先去掉；像密码、密钥的不收。用户在助手里关掉（`options` 的 `feedback` 是 `false`）就没有这个工具；服务器只读时也没有。
- **自动记的**：`Host::called` 的 `Call` 有 `ms`（花了多久，连同排队）和 `wrong`（哪一种错）。怎么存、怎么加起来由应用定。

`wrong` 是报错的开头：到第一个句号、冒号、括号为止，引号里的和编号换成 `…`，最多 120 字。所以“没有 `甲` 这一块”和“没有 `乙` 这一块”算同一种，也不会把文档里的字带进记录。参数填错的整句留着，那里面只有参数的名字。

## OAuth

claude.ai、ChatGPT 这类平台不让人填密钥，要自己登录。`yueditor_mcp::oauth` 是一个很小的授权服务器：授权码、PKCE、刷新令牌，别的都没有。

**密码不在网页上输。** 平台打开的网页只显示一个 8 位的连接码；人在应用里（那台设备上有密码）输入它，看到是谁、会跳回哪个域名，再决定给它什么。设备生成一个 `yc_` 开头的秘密，用 `wrapKeysForAgent` 把内容的密钥包在里面交过来，这个秘密就是授权码。以后每次换令牌，密钥都跟着重新包，所以和密钥一样：**服务端存的东西自己打不开**。

```rust
use yueditor_mcp::oauth::{known, OAuth, Options, Page};

let oauth = OAuth::new(
    Options {
        public: "https://notes.example.com".into(), // 对外的地址，后面什么都不带
        path: "/mcp".into(),
        name: "我的笔记".into(),
        proxies: 1,       // 和 http::Options 的一样
        register: false,  // 要不要接受动态登记，见下面
        spare: known(),   // 取不到客户端资料时用的备份
        page,             // fn(&Page) -> String，网页的 HTML
    },
    Arc::new(MyLogins),   // 实现 Logins：把令牌的 SHA-256 和包好的密钥存下来
)?;
// 让 401 指向它；路由挂在应用的根上，它用 /oauth/ 和 /.well-known/。
let options = http::Options { resource_metadata: Some(oauth.metadata()), ..Default::default() };
let app = app.nest("/mcp", endpoint.options(options).router()).merge(oauth.router());

// 应用自己的接口，先认出是哪个用户：
oauth.find("me", "ABCD-EFGH");                                  // 谁在问；没有就是 None
oauth.approve("me", "ABCD-EFGH", secret, wrapped, terms)?;      // terms 原样交给 Logins::begin
oauth.refuse("me", "ABCD-EFGH");
```

`Host::agent` 收到的哈希可能是密钥的，也可能是访问令牌的（也以 `ym_` 开头）：应用在自己的表里两边都找，令牌要看有没有过期，和当时的 `resource` 是不是现在的 `oauth.resource()`。

| | |
| --- | --- |
| 连接码 | 5 分钟，用一次；大小写、空格、短横都不要紧，`o` 当 `0`，`i`、`l` 当 `1` |
| 授权码 | 点了允许以后 5 分钟，只能试一次；再出现一次，由它得到的令牌全部作废 |
| 访问令牌 | 1 小时 |
| 刷新令牌 | 30 天不用作废，每次换新。旧的在 1 分钟内还能再换（回答可能丢了，平台的两台机器可能同时来换），再晚就当成被人复制了，整个登录作废 |
| 认客户端 | CIMD：`client_id` 是一个 https 地址，去那里取它的资料。只连公网地址、不跟随跳转、最多 16 KB、4 秒，记住 1 小时；一次只去取一个 |
| 跳回哪里 | 和资料里写的一字不差；`localhost`、`127.0.0.1`、`[::1]` 不看端口，别的 `http` 和自定义的协议不收 |
| 同一个地址 | 一分钟 10 次，同时等着的 5 个，多了最早的作废；一共 200 个 |
| 输错连接码 | 每个用户一分钟 10 次 |
| 换新令牌 | 每个登录一分钟 10 次：用过的要记一个月 |

- 网页打不开、参数不对，都写在页面上，**不跳回去**：跳去哪里是对方说的。只有人点了允许或拒绝才跳。
- `register: true` 打开 `/oauth/register`，给不支持 CIMD 的旧客户端。登记的内容就写在发出去的 `client_id` 里，服务端不存，也不怕有人登记几百万个。谁都能自称是 Claude，所以默认不开；要看的是跳回哪个域名。
- `Page` 里的名字是对方写的，放进 HTML 前用 `oauth::escape`。
- 只有 `none` 这一种客户端认证。资料里只写了 `private_key_jwt` 的不收。
- 连接码会被拿来骗人：对方发起登录，哄人输入他的码。应用在确认时要写明跳回哪里，并提醒“只有你自己刚刚在连接时才输入”。

## 申请存在哪里

另一个叫 `requests` 的库，设备用 `createLibrarySync({ name: "requests" })` 同步，每份申请是目录里的一项（`type: "request"`），和别的内容一样加密。服务器写要什么，设备写怎么决定，两边从不写同一个字段，所以同时写也不会互相盖掉。

| 字段 | 谁写 | 是什么 |
| --- | --- | --- |
| `about` | 服务器 | `change` 改正文，`act` 做别的事，`question` 问一句，`done` 已经直接做了、只是告诉人 |
| `agent`、`by`、`why`、`createdAt` | 服务器 | 哪把密钥、它的名字、理由、时间 |
| `item`、`changes` | 服务器 | 哪篇，以及 `@yumg/yueditor/review` 的改动，可以直接交给 `editor.review.show` |
| `do` 和 `items`、`folder`、`title`、`set`、`what`、`change` | 服务器 | `create`、`flags`、`move`、`move_to_new`（`title` 是新文件夹的名字）、`trash`、`restore`、`create_folder`、`rename_folder`、`delete_folder`、`access`；`create` 的内容也在 `changes` 里 |
| `question`、`choices`、`many` | 服务器 | 问什么 |
| `withdrawnAt` | 服务器 | 收回了 |
| `decisions` | 设备 | `{ 改动的编号: { accepted, edited? } }` |
| `answer` | 设备 | 不是改正文的：`{ accepted?, choices?, text? }` |
| `decidedAt`、`said` | 设备 | 最后决定的时间，留的话 |

接受以后由设备去做，服务器不做。14 天没人理就算过期；删掉旧的由设备来。

## 对所有文档的东西存在哪里

又一个叫 `agent` 的库，设备用 `createLibrarySync({ name: "agent" })` 同步，编辑器里的助手也用它。每条是目录里的一项：编号是 `<种类>:<编号>`，`type` 是种类，属性是 `{ value, updatedAt }`，没有文档。

| 种类 | `value` |
| --- | --- |
| `guide`（编号 `agents`） | 指令，一段文字 |
| `summary`（编号 `memory`） | 记忆的概括，一段文字，设备写 |
| `memory` | `text`、`kind`、`since`；可以有 `used`、`until`、`doc`、`words`、`by`、`waits`、`replaces`。`by` 没有是编辑器里的助手，`"me"` 是用户，`{ id, name }` 是外面的 agent |
| `skill`（编号是名字） | `name`、`description`、`body`、`files`、`auto`；可以有 `license`、`compatibility`、`metadata`、`allowedTools` |
| `suggestion` | `why`、`by`、`at`，`what` 是 `instructions`（`old?`、`new`）或 `skill`（`name`、`description`、`instructions`） |
| `options`（编号 `options`） | `remembers`、`feedback` 等设置 |
| `clock`（编号 `clock`） | `zone`、`offset`（分钟）；一年内会变的还有 `next`：`{ at, offset }`。设备写 |
| `feedback` | `kind`、`text`、`at`；可以有 `tool`、`better`、`by` |

- 服务器只写 `memory`、`suggestion` 和 `feedback`。接受以后由设备去做：同意一条记忆就去掉 `waits` 和 `replaces`，并删掉被代替的那条；接受建议就改指令或技能，再删掉建议。
- 不认识的种类不动，不认识的字段留着，坏的当作没有。
- `updatedAt` 总比原来的大，服务器的钟慢了也一样，设备才知道哪个新。

## 权限

每把密钥一份 JSON，格式和算法见[设计](../../docs/design/2026-12-25-mcp.md#权限)。工具里拿到的是 `View`，它只给这把密钥看得到的：

- 看不到的和不存在的，每个工具的回答都一字不差。
- 看不到的文件夹，名字和编号也不出现在它里面的文档上。
- 不在任何文件夹里的文档，按所有文件夹里最严的规则算。不想这样，就给那个地方一个固定的编号。
- 改了权限，已经打开过的内容也立刻看不到。

### 指令、记忆、技能的权限

`context.read`、`context.start`、`memory.write`、`context.write` 四种，**三个预设里都是 `no`，`*` 也不打开它们**：升级以后，已有的密钥不会突然看到用户的指令和记忆。新建密钥时，应用自己把规则加进去：

```rust
let rules: Vec<Json> = Preset::Ask.context_rule().into_iter().collect(); // Read 是 None
let grant = json!({ "preset": "ask", "rules": rules });
```

| 预设 | `context.read` | `memory.write` | `context.write` |
| --- | --- | --- | --- |
| `read` | 不加规则 | | |
| `ask` | `auto` | `ask` | `review` |
| `free` | `auto` | `auto` | `review` |

- 它们不属于哪篇文档，所以 `where` 和只管几处的规则（带 `in` 的）不起作用。只看写了名字、没有 `in` 的规则，几条里按最严的算。用 `Grant::decide_context` 问。要关掉也得写名字，只写 `"*": "no"` 不够。
- 不能读，就也不能写：写的时候要说出现在有什么。`context.read` 只有 `auto` 有用，别的都当作不能。
- `context.write` 写成 `auto` 也还是 `review`。
- `context.start`（[连接时就给指令](#连接时就给指令)）不用写：能读就给。只有写成 `no` 才关掉。
- `memory.write` 是 `review` 或 `ask` 时一样：记下来，等人同意。
- 用得上时，`get_status` 的 `context` 和 `get_context` 的 `may` 写着各是什么；用不上就没有这些工具。

### 贴纸

`Names` 写 `stickers: true` 才有。四个工具：`list_stickers` 按名字找，`look_at_stickers` 看没有名字的，`name_stickers` 给它们起名，`add_sticker` 放进一篇。

**应用要这样同步**：另开一个 `createLibrarySync`，名字是 `stickers`。

| 条目 | 里面有 |
| --- | --- |
| `type: "sticker"` | `name`；内容是一个带图片的块 |
| `type: "pack"` | `name`、`order`、`stickers`（贴纸的编号，按顺序） |

**权限** `stickers.use` 三个预设里都是 `no`，`*` 也不打开，旧的密钥不会忽然看到贴纸。只有写了名字、没有 `in` 的规则才算。`add_sticker` 还要看那篇文档的 `files.add`，提议还是直接做由它定。

读权限用 `Grant::parse_with(…, tools::STICKERS)`；同时有待办时，两个合成一个：`&[tools::TODOS[0], tools::STICKERS[0]]`。

- 贴纸按名字挑，不用看图。名字空着或只是文件名的带 `unnamed`，对方的模型看得懂图才看得出来；起了名字存回去，下次不用再看。
- 人起过的名字改不了，回答的 `kept` 里说明。
- 看图只有 PNG、JPEG、GIF、WebP，一次合计 5 MB；SVG 和放不下的列在 `unreadable`，仍然能加。

## 限制

| | 默认 | 在哪里改 |
| --- | --- | --- |
| 每分钟请求 | 60 | 权限里的 `limits.perMinute` |
| 一次请求 | 1 MB | `Options::max_body` |
| 一个工具最多跑 | 30 秒 | `Options::tool_time` |
| `get_requests` 最多等 | 50 秒 | `Options::patience` |
| 每天改或提几次 | 200 | `limits.writesPerDay` |
| 同时等人决定的（申请、等着的记忆、建议一起算） | 20 | `limits.pending` |
| 记忆 | 200 条，每条 500 字 | 改不了，和编辑器一样 |
| 指令 | 20,000 字，连接时最多给 8,000 | 改不了，和编辑器一样 |
| agent 说的工具好不好用 | 200 条 | 改不了，和编辑器一样 |
| 一个技能，连同文件 | 400 KB | 改不了 |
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

- `js/core.js` 是编辑器核心打成的一个文件，直接编进程序。`js/tools.json` 和 `js/context-tools.json` 是和助手共用的工具，从编辑器生成，不手改。编辑器改了 Markdown、对比、大纲的写法或这些工具，或者改了 `js/` 里别的文件，要先构建编辑器，再运行 `node js/build.mjs` 和 `node js/fixture.mjs`，结果一起提交。
- 运行脚本的引擎、线程和上限在 [`yueditor-script`](../script-rs/README.md)，这里只写装哪几段、一次最多多久（64 MB、2 秒）。
- `tests/fixtures/library.json` 是编辑器自己的同步在真的服务端上留下的，加密格式变了才要重做，见 `make.mjs`。
- `Cargo.toml` 里让依赖在测试时也优化：QuickJS 不优化要慢很多，长文的测试会碰到 2 秒的限制，时过时不过。
