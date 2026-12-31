# 随手记与 Lumen Mac 联调

0.5 起手机新增清单与双网络选择。完整字段和兼容要求见 [给 Mac 端的说明](MAC-HANDOFF-0.5.md)。以下章节记录已发布的 0.4 图文协议。

随手记 0.4.0 对接公开 main 的 [432ad30](https://github.com/theincrediblewwz/lumen/commit/432ad30f1e1d5dc519837f5bc782d454139510cb)（Mac 0.4.48）。Mac 端已具备配图收件箱，本次只更新独立的 pocket-android 工程与说明。旧 android-app 工程独立保留。

## Mac 端入口

| 位置 | 职责 |
| --- | --- |
| [App.tsx](../src/App.tsx) 与 [PocketInbox.tsx](../src/components/PocketInbox.tsx) | 随手记收件箱菜单、二维码、两分钟倒计时对应的会话、状态和刷新 |
| [pocket.rs](../src-tauri/src/pocket.rs) | pocket_start 生成二维码，exchange 收发加密数据，ingest 写入临时白板并确认 |
| [documents.rs](../src-tauri/src/documents.rs) | prepare_image 创建 Mac 现有贴图文档与不可变图片资源 |
| [BoardCanvas.tsx](../src/components/BoardCanvas.tsx) 与 [NodeCard.tsx](../src/components/NodeCard.tsx) | 白板贴图、节点附件和展示 |
| [手机客户端](app/src/main/java/ink/pocket/notes/) | Main 选择并确认，Book 按版本分包，Ticket 收发，Photos 和 PhotoArchive 管理本机图片与备份 |

从仓库根目录执行。版本与构建目标参考 [Mac 构建流程](../.github/workflows/macos-knowledge-app.yml)，本机需要 Xcode 工具、Node 24、Rust 1.95 和相应的两个 Apple 编译目标。

```sh
npm ci --no-audit --no-fund
npm run check:secrets
npm run build
cargo test --manifest-path src-tauri/Cargo.toml --locked --lib pocket::
npm run tauri -- build --target universal-apple-darwin --bundles app --ci -- --locked
```

在测试资料目录和同一局域网内验收。打开 Mac「菜单 → 随手记收件箱」，用手机首页「扫码同步」扫描并核对地址与图片数。每个码限一次，120 秒内有效。收到回执后查看「项目首页 → 临时白板」。若手机提示还有下一批，请刷新码继续。不要保存或分享二维码和会话密钥。

## 兼容约定

- 保留 lumen1 传输和确认机制。Mac 在原有 qr 对象中增加整数 images=1。先升级任意一端都可继续传纯文字。未声明该能力时，手机会跳过整条带图或待移除图片的记录，不将其标记为已收。
- 原有 boards、items、id、rev、text、check、done、x、y 字段不变。每条最多一张静态 JPEG 或 PNG 副本，最长边 2048 像素、至多 2 MiB。新增 item.image 使用无填充的 Base64 URL 编码。缺省表示不改图片，非空表示附图或换图，空字符串表示移除手机管理的配图引用。纯图允许空正文，普通纯图节点标记 sticker。待办沿用勾选标题。
- 每包加密后含随机数与标签不超过 4 MiB，最多 256 块白板。仅整批落盘并返回有效成功回执才确认对应版本。坏图或传输失败可重扫。按资料目录和记录版本去重，重发不叠加节点。
- 电脑上改过的标题或已移除的手机附图会触发冲突另存。换图和移除保留其他电脑附件，不删除已有资源文件。手机删除记录或整板只进本机回收站，电脑端已接收的节点不变。
- 当前方向为手机发送到 Mac。手机子层和自由布局保存在本机及备份，Mac 仍用既有坐标规则。草稿、回收站、最近使用时间均不进入发包快照。只有提交编辑后才更新待发送的记录版本。此分支不提供 Mac 回传、远程删除或自动同步。

## Mac 实机验收清单

1. 用独立测试库依次接收文字、待办、图文、纯贴图。重开白板后检查正文、勾选和图片。
2. 重扫验证无重复。手机换图、移除图片，检查 Mac 上手工添加的其他附件仍在。两端分别修改同一条的文字后再发送，检查两份内容均在。
3. 两张接近上限的不同图片分批发送，第二批中断后重扫。检查已回执的首批不重发。
4. 用旧版收件箱验证只发纯文字，更新收件箱再扫，补发图片。手机删除记录和恢复白板都不应导致电脑删除。

## 可选的跨端回环测试

默认 Android 单测使用 interop/src 的小型 Rust 回环端。要验证真实的收件箱和落盘逻辑，可在一次性仓库副本内将 interop/receiver_check.rs 追加至 src-tauri/src/pocket.rs。仅用于测试，切勿提交该追加改动。运行 `cargo test --manifest-path src-tauri/Cargo.toml --locked --lib --no-run`，将生成的库测试可执行文件绝对路径放入 POCKET_DESKTOP_TEST_BIN。可选设置 POCKET_TEST_PNG 指向不超过 2 MiB 的测试 PNG。在手机工程目录运行 `./gradlew :app:testReleaseUnitTest --tests '*PocketTest.rustExchange' --rerun-tasks`。测试使用本机回环和独立临时目录，检查成功回执、图片内容、错误回执和事务回滚。
