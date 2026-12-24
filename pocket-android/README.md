# 随手记 0.3.0

原生 Kotlin Android 客户端。列表与白板共用本机记录。可离线使用，扫码后由手机主动把改动发到 Lumen Mac 的「临时白板」。Mac 开发和验收请先看 [两端联调说明](MAC-SYNC.md)。

- 点底部图片键选一张图，可以配文字、发纯图或创建待办。编辑时可更换、移除。点缩略图预览，双击或双指缩放。
- 列表左滑进入子层，右滑返回。长按白板空白处创建记录、待办或贴图。长按卡片可添加子项或删除。
- 点记录在底部编辑，可从垃圾桶删除。删除父项时可保留子项或整支移入回收站。点左上角白板标题可删除整板。更多 → 回收站可恢复，永久删除另行确认。
- 更多 → 本地存储与备份显示本机实际路径。记录写入应用私有 files/notes.json，图片按内容摘要放入 files/photos/。卸载会清除本机数据。带图导出 ZIP，纯文字导出 JSON，不含回收站。备份未加密，请妥善保管。导入先核对清单和图片，确认后追加为独立副本。副本有新的 ID，下次同步会作为新内容发出。

## 编译

本目录是独立 Gradle 工程。使用 JDK 17、Android SDK 36、Gradle Wrapper 8.14.3。最低 Android 7.0。设置 ANDROID_HOME 或使用未跟踪的 local.properties。首次构建需下载依赖。

```sh
./gradlew :app:assembleDebug
```

Windows 使用 gradlew.bat。调试包为 ink.pocket.notes.debug，与正式包并存。正式版需自行设置环境变量 POCKET_STORE_FILE 和 POCKET_PASS，密钥别名 pocket，密钥与库密码一致，使用 `:app:assembleRelease`。正式包名 ink.pocket.notes，版本号 3。只有同包名且签名一致才能覆盖升级。仓库不含签名材料。

## 测试

需要安装 Rust 和 Cargo，在本目录执行。测试工具独立编译，只用于回环联调，未打入 APK。

```sh
cargo build --manifest-path interop/Cargo.toml --locked
./gradlew :app:testReleaseUnitTest
```

测试覆盖二维码编解码、发送与回执、图片分包、旧收件箱兼容、备份损坏、层级和回收站。更完整的收件箱测试见 [联调说明](MAC-SYNC.md)。

## 来源和边界

参考同仓库 android-app/data/pocket.ts、app/pocket.tsx、PocketModule.kt 和 Mac 的 BoardCanvas、NodeCard、documents.rs 与 pocket.rs。保留原 android-app 工程。随手记使用自己的应用私有目录，不读取或迁移 LearnStuff 数据。图片处理、删除范围与备份格式见 [设计说明](DESIGN-0.3.md)。
