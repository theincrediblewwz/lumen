# 随手记 0.3 配图与删除

依据公开 main b287c0d 的 Mac 0.4.43 源码。macos-knowledge-app.yml 和 tauri.macos.conf.json 对应同一套 BoardCanvas.tsx、NodeCard.tsx、canvas/composition.ts、documents.rs 和 pocket.rs。Mac 已支持空白处插入贴图、节点附图、图片文档和撤销，收件箱仅处理文字与待办。

- Android 使用系统单图选择器，输入栏附图、换图、移除和点击放大。支持图文、纯图和待办，一条一张。白板空白长按直接插图。仅存重采样的静态副本，长边至多 2048 像素、每张至多 2 MiB，自动纠正方向，重编码不复制定位等原图元数据。原图不动。
- 每张图按内容摘要存放于应用私有 photos 目录。先落图再写 notes.json。带图备份用 ZIP 封装清单和图片，导入先核对引用、长度和摘要再确认。仍支持原文本 JSON。回收站不参与导出或同步。
- 删除可选仅本条并提升子项、删除整支或删除整板。先入回收站，恢复时按 ID 查找归属，找不到则回到根层或新建恢复白板。最后一块白板移入后补一块空板。彻底删除需要单独确认。手机删除不向电脑发送删除指令。
- 独立分支 pocket-android-mac 扩展 Mac 源码。二维码增加 images=1 能力标记。旧二维码跳过带图记录，不确认其回执。沿用 lumen1 和 4 MiB 单包限制。配图通过已有 prepare_image 和事务写入，手机不传文件路径。保留电脑端人工修改，冲突另存。仅用合成数据测试，不发布、不触碰实际资料库。
- 参考 [Android 系统照片选择器](https://developer.android.com/training/data-storage/shared/photo-picker)、[大图采样](https://developer.android.com/topic/performance/graphics/load-bitmap)、[EXIF 方向](https://developer.android.com/reference/androidx/exifinterface/media/ExifInterface)、[归档安全](https://developer.android.com/privacy-and-security/risks/zip-path-traversal)。
