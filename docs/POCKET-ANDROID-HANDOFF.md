# 随手记 Android 对接清单

Mac 0.4.54 已支持按设备授权的普通白板创建。本文核对 [pocket-android-mac 的 Kotlin 客户端 0.8.0](https://github.com/theincrediblewwz/lumen/tree/308b2b7/pocket-android)。安卓的改动请在 `pocket-android` 完成。已有板的双向增量、断点传图和配对应继续复用。唯一新增的远程操作是 [create_board](DEVICE-SYNC-v2.md#从手机新建普通白板)。

## 先区分两种入口

|手机用户的意图|实现|
|---|---|
|把本地笔记建成一块新的 Mac 白板|显示 hello 返回的唯一允许位置，预览并确认后发 create_board，保存返回的 board，再进行首次合并。|
|把本地笔记并入一块已授权的 Mac 白板|用 hello 中用户选中的 id 和 grant，直接走首次合并。不要调用 create_board。|
|照旧接收一块 Mac 白板|沿用现有 accept 和新建副本流程。|

## 在 0.8.0 上增加的代码

1. **DeviceWire.kt**。保持原六项 `capabilities` 和 `checkCaps`。当前 `DeviceApi.hello()` 只返回列表，另加一个返回完整结果的方法，让现有调用仍可取 boards。功能开关取自响应 `caps` 中的 `create_board`，再确认 `creation.target` 和 `creation.name` 可用。旧 Mac 缺字段时隐藏入口。无需更改二维码或加密帧。
2. **DeviceHub.kt**。增加「在 Mac 新建」和「绑定已有白板」。列出授权位置、手机白板、Mac 目标、节点和附件数量，明确这会继续双向同步。拒绝没有权限、已绑定别处、正在编辑、未处理草稿或已在发送中的板。只允许普通白板之间首次合并。文档白板继续走专用投影。
3. **Book.kt、LocalStore.kt、DeviceSync.kt**。网络发送前将创建意图持久化，含 scope、设备 id、当前 target、不可变的本地白板 uid、名称和源版本。用现有 persist 和 epoch 保护，按设备和本地 ID 串行。不要在重试时生成新 ID。收到结果后保存 `(scope,device,localId) ↔ (board.id,grant)` 和阶段。不要把令牌和帧写入日志。
4. **DeviceRound.kt、DeviceProjection.kt**。先建立远端单独的暂存副本，再做下述首次合并。不改变一般同步轮次中的重试、撤销、墓碑或批注冲突逻辑。
5. **DeviceFiles.kt**。沿用 sha256、put/get 分片、附件校验和不可用时的保留机制。同步未完成前保留两份原稿的附件引用，缺图不能推断为移除。

### 调用片段

```kotlin
// intent 必须已落盘。api.call 负责在原通道上发送 v 和六项必需能力。
val result = api.call(deviceRequest("create_board")
    .put("target", intent.getString("target"))
    .put("localId", deviceId(intent.getString("localId")))
    .put("name", intent.getString("name")))
val offer = result.getJSONObject("board")
require(offer.getBoolean("available"))
require(offer.getString("localId") == intent.getString("localId"))
deviceId(offer.uid)
deviceId(offer.getString("grant"))
// 在向用户确认关联前只暂存 offer，不得直接替换本地白板。
```

请求样例及完整的 accept、pull、ack、push 见[协议](DEVICE-SYNC-v2.md)。以下两行是相同请求第一次成功并丢失回执后，按原 ID 重发的结果。

```json
{"op":"create_board","v":2,"caps":["delta","tombstone","sha256","graph","markdown","appearance"],"target":"0123456789abcdef0123456789abcdef","localId":"book_123","name":"观鸟记录"}
{"ok":true,"result":{"created":false,"board":{"id":"b_abc","name":"观鸟记录","localId":"book_123","available":true,"grant":"abcd","accepted":false,"ack":0,"seq":0},"head":1}}
```

## 首次合并已有内容

现有协议足够。0.8.0 的 `newReplica` 总是分配随机 local，`DeviceRound.exchange` 要求首次没有 base 时 local 为空。`DeviceProjection.changes` 会把 base 中有、当前没有的对象编成删除。因此不要只把 local 改为已有板 ID 再直接运行同步。

1. 固定并保留本地快照 L 与版本。用户确认接收后，以新建的暂存 link、空 local 走现有 accept 和分页 pull，下载校验素材并得到远端投影 R。已存在 link、历史 seq、ack 或 flight 时优先恢复原持久化状态，不能用新副本冒充旧游标。缺失历史状态时停止并提示检查，必要时由 Mac 重新授权。
2. 暂存 R、rows、cursor、ids 和 grant，先不替换 L。展示双方节点、连线、附件和冲突差异。以 R 为基线构造合并稿 M，保留全部远端对象和顺序，再追加本地独有对象。没有共同历史的同名记录独立保留，不能按标题去重。检查远端 ID、本地 ID、行 ID、连线 ID 与全部墓碑。冲突时保留双方，给追加的副本分配新的稳定 ID 并重映射端点、父子关系和关联附件。写入映射及后续重试必须用同一批 ID。
3. 用户取消时保留原稿和可恢复记录，不发 push，不主动删除已在 Mac 建好的板。确认前重新检查 L 版本、grant 和远端 head。有变化则刷新预览。确认后让 R 和 M 的 local 都指向原本地 uid，link.base 仍为 R，按投影方向保存远端到本地的 ids。以一个持久化事务保存原稿备份、M、link、rows、cursor、授权和待发送状态。成功落盘后才 ack。
4. 由现有 `changes(M)` 计算相对 R 的增量，首次只允许新项 `base:0`，禁止 delete、覆盖旧对象、改整板排序或重命名。先节点后边，贴图先 put，沿用 flight、seq 和批次持久化。再次 pull 并核对两边，任何冲突都留存双方。首次完成后进入正常自动同步，才允许用户后续的显式编辑与删除。

## 异常恢复

- 断线或回执丢失时先 hello，查同一设备的 `boards[].localId`，核对 grant 后恢复。找不到且目标仍有效，重发原创建意图。`created:false` 仍是成功。不要把 head 当作已拉取的 cursor。
- `CREATE_DISABLED` 或 `TARGET_CHANGED` 需停止自动建板，刷新后让用户确认新位置。`BOARD_REVOKED` 或 `BOARD_UNAVAILABLE` 需保留本地副本并回 Mac 检查，不另建板。`BOARD_LIMIT` 需在 Mac 减少范围。`INVALID_CREATE` 需修正输入。暂停、断开配对或 grant 改变时沿用 updateOffers 的失效处理，保留冲突稿。
- 身份依据配对和稳定 ID。重新配对不能推断旧关系，优先引导用户重新选择原板。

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
|关权限、授权空项目、两个同名项目|只有指定的项目可新建，手机看不到兄弟目录或其他板|
|发出后断网、杀进程、重发、关闭授权、删除原板|同一手机白板只有一个原板 ID，不补授权，不复活|
|两端非空，重名节点、照片和连线|确认后两份原稿均有备份，无删除，关联正确，取消时原稿保持不变|

## 当前证据

本轮对照 Android 0.8.0 源码，Mac 侧通过隔离资料库的原生事务、协议和 WebKit 交互测试。WebKit 使用模拟设备，原生用例包含提交前中断恢复和提交后回执丢失。尚未在实体手机和 Mac 上联调新建、绑定及两种网络。新增入口仍需 Android 实现。
