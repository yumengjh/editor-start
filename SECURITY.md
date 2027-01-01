# 安全问题

请不要在公开的 issue 里写可以被利用的安全问题，用 GitHub 的私密报告：[Report a vulnerability](https://github.com/yumengjh/editor-start/security/advisories/new)。只有维护者看得到，修好以后再公开。

请写明是哪个包、哪个版本，怎么重现，会造成什么后果。最在意的是这几类：粘贴、导入或显示别人的文档时执行了脚本，端到端加密的内容被服务端看到，以及模型的密钥泄露。

只修最新的版本。

演示站的安全响应头在 `src/lib/security.ts` 和 `vite.config.ts` 里。加第三方脚本、字体、图片域名或 API 域名之前，先相应地收紧 Content Security Policy。
