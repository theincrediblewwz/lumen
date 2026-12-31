# 给 Lumen Mac 端的开发说明 · 随手记 0.7

请在 Mac 最新 main 上接入 [pocket-android-mac 分支的 Android 源码](https://github.com/theincrediblewwz/lumen/tree/pocket-android-mac/pocket-android)。先看 [0.5 的普通待办、清单、Tailscale 接收约定](MAC-HANDOFF-0.5.md)，再加节点外观。保留现有资料库、手机标识和收件箱回执。请先用临时资料库运行测试。

## 收件时如何对应节点

- 普通记录的 `text` 是 Mac 节点的 `title` 原文。保留 Markdown、数学公式和换行。Android 复用 Mac 的 reader/engine、highlight、fitDisplayMath 和 KaTeX，编辑及复制保留源码。不要把渲染后的 HTML 写入标题。
- `check=true` 表示独立待办，`done` 表示完成。请给 Mac 节点保留这两个字段，圆圈只占第一行的缩进。清单继续用 `checklist`。人工输入的方框符号要原样保留。
- `image` 仍按原收件协议保存为手机管理的图片文档，加入节点 `docs`，缺省保留，空字符串只移除手机管理的图片。请保留其他附件和批注。
- 只有完整支持下述样式后，才在 lumen1 二维码根对象声明整数 `"appearance":1`，与 `images`、`lists` 独立协商。沿用原有 scope、传输和确认流程。旧二维码仍能收取支持的正文及首图。

## 样式字段

以下是升级后的示例节点。安卓实现见 NodeLook.kt、Book.kt、Ticket.kt 和 NodeTest.kt。

```json
{
  "id":"example-7","text":"**分组讨论**","rev":3,
  "check":false,"done":false,"x":0.1,"y":20,"w":310,
  "appearance":{"fontFamily":"serif","fontSize":17,"backgroundColor":"#e2f1eb"},
  "heatLabel":{"name":"数学","fontSize":14,"color":"#106858"}
}
```

| 字段 | 接收规则 |
| --- | --- |
| w | 134 至 1440 白板坐标单位，按宽度重排，内容决定高度。不要把屏幕像素或固定高度写进节点。 |
| appearance | fontFamily 为 system、sans、serif、mono。fontSize 为 12 至 48 的整数。backgroundColor 可选，用 #RRGGBB。 |
| heatLabel | 一个命名标签，名称 1 至 60 个 Unicode 码点，颜色 #RRGGBB，字号 12 至 32。 |
| styleReset | true 恢复手机管理的外观。若之后又改宽，同时出现的 w 有效。 |

1. 只有收到 w、appearance、heatLabel、styleReset 中任一字段时，才处理手机样式快照。四个字段全缺省时保留原状。有快照时，缺省的标签或宽度表示清除上次手机管理的对应值，回到自动排版。保留 Mac 独有的背景动效、列表外观、其他元数据和本机独立修改。
2. 旧版收件完成后，换支持样式的新二维码，Android 可能按同一 id 和同一 rev 补发一次样式。请额外记录已处理的样式版本，允许等版本第一次补样式，避免再建节点、覆盖桌面改过的正文或重复插入图片。更旧的记录不能覆盖较新的修改。
3. 先校验整批。桌面与手机双方修改同一字段时保留双方内容并提示冲突。事务落盘后才发成功回执。分别测首次导入、旧回执补样式、重复扫码、改色、更名、清空标签、恢复自动宽度、离线重试及回执丢失。

## Mac 传到 Android

现阶段从 Mac 导出 `.lumen.zip`，在手机「更多 → 本地存储与备份 → 导入备份」确认预览并追加为副本。格式采用 portable_documents.rs 的 `lumen.board-package/v1`。保留 title、x/y、w、appearance、heatLabel、check/done、checklist、docs 以及文档图片清单和摘要。Android 已按此读取节点、附件正文和图片集。附件图片在节点下方集中显示，手机按需生成缩放副本。

当前扫码方向为 Android 到 Mac。Android 追加副本有新 ID，下一次扫码会产生新记录。布局、父子关系、额外附件、删除和本机提醒目前不随扫码发送。自动回传与两端合并仍需另行设计稳定 ID、版本、冲突和删除确认。请勿把手机副本当成覆盖 Mac 原始白板的依据。
