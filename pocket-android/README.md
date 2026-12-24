# 随手记 0.5.0

原生 Kotlin Android 客户端。列表与白板共用本机记录。可离线使用，扫码后由手机主动把改动发到 Lumen Mac 的「临时白板」。Mac 开发和验收请先看 [两端联调说明](MAC-SYNC.md)。

## 本版操作

点输入栏左侧图标新建清单，或长按白板空白处选择「清单」。点行勾选，点标题编辑，行末「…」补充时间和备注。普通待办仍是一条独立记录。白板默认阅读，拖动卡片只平移画面，点右上角「阅读」切到「移动」才可调整卡片位置。按白板恢复子层、滚动锚点、镜头及移动模式。

扫码默认 Tailscale，可切局域网。已发布的 Mac 0.4.48 请选局域网。Tailscale 和原生清单接收需更新 Mac，旧接收端会跳过整张清单，手机保留其待发状态。见 [Mac 开发交接](MAC-HANDOFF-0.5.md) 和 [0.5 验收](QA-0.5.md)。

## 记录与整理

- 点底部输入栏写一笔，点待办可每行添加一项。点已有记录在底部编辑。选一张图可配文字或单独保存，点输入栏缩略图可查看、更换或移除。
- 点 × 收起后，在「继续草稿」或原记录中接着写。要丢弃未提交的修改，打开输入栏的「… → 放弃草稿」。草稿仅存于本机。
- 在列表左滑某条或点右箭头进入子层，右滑或点父项返回。切到白板时会标出来源卡片。长按空白处新建记录、待办或贴图，长按卡片可添加子项，点「…」编辑或删除。全览缩小时轻点卡片会先放大。
- 长按列表记录或打开编辑栏的「…」可删除。默认保留子项，可勾选整支移入回收站。误删可立即撤销，之后仍可从「更多 → 回收站」找回。手机删除不会删除 Mac 已接收的记录。
- 点左上角白板标题查看当前及最近使用的白板。点每块白板旁的「…」可重命名或删除。

## 升级与备份

旧版随手记正式包使用相同签名时直接覆盖安装，保留应用数据。请勿卸载。记录与草稿沿用应用私有 `files/notes.json`，图片按内容摘要放入 `files/photos/`。在「更多 → 本地存储与备份 → 本机文件位置」可查看和复制本机路径。

备份页可以导出全部已保存白板，也可查看上次导出时间和位置。带图导出 ZIP，纯文字导出 JSON。备份未加密，不含草稿、回收站和收件箱回执。导入会先核对清单和图片，确认后追加为独立副本。副本有新的 ID，下次同步会作为新内容发出。

## 编译

本目录是独立 Gradle 工程。使用 JDK 17、Android SDK 36、Gradle Wrapper 8.14.3。最低 Android 7.0。设置 ANDROID_HOME 或使用未跟踪的 local.properties。首次构建需下载依赖。

```sh
./gradlew :app:assembleDebug
```

Windows 使用 gradlew.bat。调试包为 ink.pocket.notes.debug，与正式包并存。正式版需自行设置环境变量 POCKET_STORE_FILE 和 POCKET_PASS，密钥别名 pocket，密钥与库密码一致，使用 `:app:assembleRelease`。正式包名 ink.pocket.notes，versionCode 为 5。只有同包名且签名一致才能覆盖升级。仓库不含签名材料。

## 测试

需要安装 Rust 和 Cargo，在本目录执行。测试工具独立编译，只用于回环联调，未打入 APK。

```sh
cargo build --manifest-path interop/Cargo.toml --locked
./gradlew :app:testReleaseUnitTest
```

测试覆盖二维码编解码、发送与回执、图片分包、旧收件箱兼容、备份损坏、草稿隔离、层级与回收站。参见 [0.4 设计](DESIGN-0.4.md) 和 [验收记录](QA-0.4.md)。更完整的收件箱测试见 [联调说明](MAC-SYNC.md)。

## 来源和边界

参考同仓库 android-app/data/pocket.ts、app/pocket.tsx、PocketModule.kt 和 Mac 的 BoardCanvas、NodeCard、documents.rs 与 pocket.rs。保留原 android-app 工程。随手记使用自己的应用私有目录，不读取或迁移 LearnStuff 数据。图片处理、删除范围与备份格式见 [设计说明](DESIGN-0.3.md)。
