# 随手记 Android 对接清单

Mac 0.4.51 已提供 [lumen2 协议、字段表与完整示例](DEVICE-SYNC-v2.md)。对照 [pocket-android-mac 的原生工程](https://github.com/theincrediblewwz/lumen/tree/a0ba35e/pocket-android) 0.7.0。只改 pocket-android。保留 lumen1 投递和离线资料包，旧设备不自动获得任何原白板的权限。

## 建议接入顺序

1. 在 Scan.kt 和 Ticket.kt 按 v 分流。lumen1 继续走原来的扫码发送。新增 DeviceTicket 与 DeviceTransport，解析 lumen2 的 scope、transport、host、port、id、key 和能力。只向所选通道的有效私网地址建立连接。扫码后在手机生成 32 字节随机设备密钥，保存在 Android Keystore 保护的存储中。使用 [Kotlin/JVM 参考探针](../scripts/DeviceProtocolProbe.kt) 的帧格式、方向密钥、AAD 和完整读取方式。pair 后显示六位校验码，两边确认一致再批准。不要持久化二维码密钥。
2. 为 LocalStore.kt 和 Book.kt 增加事务性映射，按配对 scope、设备 id、board、grant 区分。本地本子保留自己的 ID，关联远端 ID，不按名称合并。在 hello 返回清单里选板，显示名称与接收提示。用户确认后才 accept，首次 pull 暂存所有分页和依赖，校验并提交成功再 ack。权限取消或 grant 更换时停止同步，保留本地未发稿并重新确认。不得自动清空或重新推送旧副本。
3. 在 Record.kt、NodeLook.kt、Checklist.kt、Event.kt 与 CanvasBoard.kt 跟踪每次增删改、拖动结束、缩放节点宽度、连线、勾选、排序、标签修改。正文对应 title，坐标为画布逻辑坐标，保留 w、check、done、行 ID、appearance、heatLabel 与 reminder。lumen1 保持 styleReset，lumen2 只提交实际编辑的字段，按协议显式清除。缺省值和未支持的字段保持原状。设备本地调度通知。
4. 在 PhotoArchive.kt 外增加按 SHA-256 的缓存，按 offset 断点 put/get，下载到临时文件校验后再原子替换。Mac 发来的附件、批注关联、复杂清单和未知字段必须保留，不能把不可编辑内容回传为空列表。MacPackage.kt 只负责备份或导入副本，千万不要把导入资料包当作已配对白板。
5. 新增串行的 SyncWorker。在线且用户允许时做 hello、拉取、上传、再次拉取与 ack，空闲使用 wait 等待电脑唤醒，手动立即同步打断等待。暂停时不重连。后台按系统限制使用 WorkManager 或用户可见服务。每块板持久化合并基线、下载游标、未发变更、在途批次、待传附件。每一批先本地落盘再 push。断线后指数退避并加抖动，优先重发完全相同的在途批次。超时不能跳过 seq。不要把远端应用产生的更新再次加入发件箱。
6. 本地有未上传编辑时保留原 base 及本地副本，避免 pull 改成新 base 后覆盖 Mac 端并改。冲突提示“请在电脑上核对”，返回的冲突 ID 与本机稿关联。Mac 解决后拉取最新版本，保留可找回的手机稿。墓碑需要和 rev 一起保存，不能因断线或重复投递复活。解除配对后清理设备凭据，保留用户数据。

## 联调验收

全程使用新的隔离资料库与测试本子，准备两块同名白板、一个未授权板和一块文档白板。记录版本、通道、对象数和游标，不记录正文、凭据、配对码与图片。

|场景|通过标准|
|---|---|
|真实手机扫码、拒绝、过期、重新配对|拒绝或过期不能读取原板，重启后已批准设备无需重新扫码|
|Tailscale 与局域网分别实测|手机进入前台可自动增量，手动同步能唤醒，暂停和撤销后停止，未授权板不可见|
|授权两块板，首次拒绝再确认|原件无修改，不按同名合并，不重复创建，手机实际落盘后电脑待发数归零|
|双向编辑、离线重连、回执丢失、杀进程|坐标、宽度、排序、连线、待办、清单、公式、标签和 Markdown 一致，同一批只生效一次|
|大图中断、多图去重、附件和批注|断点恢复，按摘要校验，未支持字段与 Mac 批注保持完整|
|离线并改与删除|可以逐项核对双方，保留本机或采用手机，可恢复删除，旧手机不复活节点|
|回退验证|0.7 的单向随手记和资料包继续可用，知识库与对话未改变|

## 当前证据

Mac 侧已在隔离资料库进行 Rust 用例、WebKit 界面检查与独立 Kotlin/JVM 客户端到 Rust 的本机加密连接测试。0.7 源码的旧通道在同机局域网地址上测试。探针按 scripts/DeviceProtocolProbe.kt 中的类名编译，设置 LUMEN_JVM_PROBE_CP 为生成目录和 Kotlin、JSON 依赖的类路径后运行 cargo test --manifest-path src-tauri/Cargo.toml jvm_probe_if_configured -- --nocapture。未设置时该探针不连接。仍需安卓端实现以上新通道，并在真实手机上完成两种网络、扫码、密钥重启、后台调度及故障恢复验收。
