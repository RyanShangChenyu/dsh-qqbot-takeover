# DSH QQ 会话接管与自动推送扩展

基于腾讯开源的 [dsh-qqbot](https://github.com/tencent-connect/dsh-qqbot) 0.5.6 的非官方扩展，面向 DeepSeek Harness（DSH）桌面版。手机只需 QQ，即可远程继续电脑上的已有会话，并接收桌面 Agent 的新回复。无需在电脑端启动 QQ 客户端，也无需改装手机。

[English README](README.en.md)

## 功能

- **跨工作区接管**：在 QQ 中查询已登记的 DSH 工作区会话，并继续原会话，而不是另建一条对话。
- **主动推送**：可将未来完成的桌面 Agent 最终文字回复，以及 Agent 通过 `present` 明确交付的图片、视频发至本人 QQ 私聊。
- **引用续聊**：引用机器人推送消息，直接回复指令，定位对应的原会话。无需重复选择工作区。
- **安全边界**：仅在私聊白名单恰好包含一名用户且关闭群聊时启用扩展；默认关闭主动推送，全部工作区推送需显式确认；不转发隐藏推理、工具日志或任意文件。

## 安装

已在 Windows、DSH Desktop 0.3.0-rc.2、上游 QQ 插件 0.5.6 上实机验收。不保证其他 DSH 版本兼容。

1. 从本仓库下载 [安装包](dist/tencent-connect-dsh-qqbot-0.5.6-takeover.6.tgz)。不要解压此安装包。
2. 在 DSH 桌面端打开「插件 → 添加插件」，输入下载的 `.tgz` 的本地绝对路径，安装或覆盖同名官方插件。它保留原插件包名，不能作为另一个并行实例安装。
3. 在设置「QQ 机器人」扫码绑定（若已有有效绑定，正常情况下无需重复绑定），把私聊访问设置为白名单，仅保留你本人；关闭群聊。
4. 在 QQ 给机器人发送 `/resume help`，验证扩展已启用。若依赖下载失败，检查 npm 源、网络和代理设置；不要把机器人密钥写进项目代码。
5. 若想恢复官方版本，可在 DSH 插件管理中重新安装原版 `@tencent-connect/dsh-qqbot@0.5.6`。升级官方插件可能覆盖此扩展，建议备份配置并先验证版本兼容性。

## 使用

桌面端已打开的会话会复用原 Agent。恢复已关闭的会话时，插件先核对该会话保存的预设并加载它。如果预设缺失、解析到其他预设或无法加载，消息不会提交。请先在 DSH 桌面端打开原会话并检查预设。

在私聊发送 `/help` 查看英文指令。用 `/help resume`、`/help push` 查用法，或用 `/help 视频` 搜索说明。旧英文别名如 `/bot-help` 和 `/bot-status` 仍可用。DSH 专有功能（模型、预设、压缩、恢复归档、验收推送）单独列出。

在 QQ 私聊发送 `/resume`，点选列表中的指令或手动输入 `/resume 2`。确认机器人回复的工作区和标题后，直接发送下一条任务。发送 `/exit` 返回原 QQ 会话。

列表按 DSH 桌面端的最近活动时间排列，每页 10 条。没有桌面列表服务时按创建时间排序。翻页沿用同一份编号，30 分钟内可选择已展示的条目。刷新或重新筛选后，旧消息的点选指令会失效，手输编号以最新列表为准。筛选仅匹配标题和工作区名，不检索聊天正文。旧版 `/sessions` 与 `/switch` 使用独立的编号。

| QQ 指令 | 含义 |
| --- | --- |
| `/help`、`/help keyword` | 查看帮助或搜索指令 |
| `/status`、`/ping`、`/version`、`/me` | 会话状态、连接、版本、本人 OpenID |
| `/new`、`/stop` | 开始新的普通 QQ 会话、停止当前 QQ 请求。不会中断独立的桌面任务 |
| `/workspace`、`/workspace 2`、`/switch 1` | 按工作区选择会话。工作区和会话翻页用 `/workspace page 2`、`/threads 2` |
| `/sync` | 按需读取已接管会话最近 3 个已完成回合的摘要与近期附件 |
| `/media`、`/images`、`/videos` | 查看最近 6 个已完成回合明确交付的附件。每页最多 3 个，例如 `/videos 2` |
| `/resume` | 查看最近会话，📌 标记当前选择 |
| `/resume keyword` | 按标题和工作区筛选。多个词用空格分隔，纯数字用引号包住，例如 `/resume "2026"` |
| `/resume 2` | 接管已展示的第 2 条会话 |
| `/resume next`、`/resume prev` | 下页、上页 |
| `/resume current`、`/resume help` | 查看当前会话、用法 |
| `/exit` | 退出接管，返回原 QQ 会话 |
| `/sessions` | 查看已有可接管的会话（最多 20 个，仅显示标题等定位信息） |
| `/sessions name` | 按工作区名筛选 |
| `/switch 1` | 接管列表中第 1 条会话（列表有效期 5 分钟） |
| `/switch main` | 返回原 QQ 机器人会话 |
| `/push status` | 查看自动推送状态 |
| `/push test` | 仅推送名为 QQ-DSH-Takeover-Test 的工作区的新回复 |
| `/push all` | 查看开启全部工作区推送的风险提示 |
| `/push all confirm` | 确认开启全部符合条件的工作区未来新回复推送 |
| `/push off` | 关闭推送并清空引用索引 |

**示例**：电脑上打开工作区内已有的会话，发送任务后离开电脑。开启推送时，完结的回复会发送到 QQ。手机引用这条回复并输入「继续修改第三个方案」，指令进入原会话。也可用 `/sessions` + `/switch` 手动接管。

验收模式：先创建名为 `QQ-DSH-Takeover-Test` 的 DSH 工作区，发送 `/push test`，在桌面会话内让 Agent 回复一段文字并通过 `present` 工具交付测试图片或视频。在 QQ 引用推送并发送一个无害的测试指令，检查原会话是否继续。

## 边界及安全

- 电脑须开机联网、DSH 持续运行。Windows 可自行设置 DSH 开机启动；完整系统重启后自动重连尚未单独验收。
- 仅处理已登记、未归档且不属于 QQ 原生会话映射的会话。忙碌的会话不会被抢占；原工作目录、Agent 和权限配置保持原样。手机能发什么任务仍取决于 DSH 的权限设置。
- 自动推送默认关闭；全部推送会将工作区的新回复传输到腾讯 QQ 服务，可能包含敏感或公司内部信息。请仅在你获授权的工作区使用；若有保密风险，不要打开全部模式。
- 媒体仅限显式交付、实际路径位于原工作区内的受支持图片/视频；每轮最多 4 个，图片最大 20 MiB，视频最大 100 MiB（平台限制可能更严格）。不推送任意磁盘文件。历史内容不批量补发。手动查询只读取当前会话最近 512 个事件中的完整回合，排除从父会话继承的记录。
- 推送引用映射在本机用户配置目录中保存，最长保留 7 天、最多 1200 条索引记录。重启插件后手动选择的会话需重新选择；仍有效的已保存引用可用于续聊。
- 本项目不是腾讯或 DeepSeek 官方维护的版本；不提供免登录、免权限审批或绕过平台限制的功能。请按自己的风险承受能力使用。

## 开发与复现

本仓库以 npm 发布的 0.5.6 运行时代码为基线，扩展实现直接使用可编辑的 JavaScript（`package/lib/`），不是上游 TypeScript 源码仓库。上游原有文档、版权和许可证在 `package/` 中保留。

```sh
node --test takeover.test.mjs autopush.test.mjs media.test.mjs
npm pack ./package --ignore-scripts --pack-destination ./dist
```

需要 Node.js >= 20.3.0。测试覆盖会话筛选/接管、白名单约束、主动推送、引用路由、媒体路径与格式等；隔离测试已通过，包含翻页和过期编号。新版点选交互仍需在 QQ 客户端验收。此前已实机验证了同一桌面会话的 QQ 接管、文字/图片/视频发送以及引用后原会话续聊。未对所有媒体类型逐一独立验收引用、也未验证所有版本或长期运行稳定性。

主要改动：`package/lib/session/resume.js`、`package/lib/session/takeover.js`、`package/lib/commands/takeover.js`、`package/lib/transport/auto-push.js`、`package/lib/transport/presented-media.js`，以及相关命令、网关、会话、收发与轮次跟踪的接入。

## 许可证

MIT，保留 Tencent Connect 的原始版权声明。参见 [LICENSE](LICENSE)。上游项目：[tencent-connect/dsh-qqbot](https://github.com/tencent-connect/dsh-qqbot)。
