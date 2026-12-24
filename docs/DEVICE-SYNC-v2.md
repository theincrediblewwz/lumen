# Lumen 设备同步协议 lumen2

Mac 0.4.54。Android 0.8.0（308b2b7）现已支持已授权白板的双向增量同步。手机主动新建和本地旧板的首次合并尚需安卓接入，见[安卓对接说明](POCKET-ANDROID-HANDOFF.md)。

## 边界与数据归属

|通道|用途|身份与覆盖范围|
|---|---|---|
|lumen1|随手记单次收件|二维码仅一次、120 秒，手机单向投递至临时白板。兼容 images=1、lists=1、appearance=1|
|lumen2|原白板增量同步|一次配对，Mac 对每台设备分别授权原白板，手机确认后参与同步|
|.lumen.zip|手工迁移和备份|lumen.board-package/v1，追加为副本，不能按名称或内容猜测身份|
|WebDAV|原有资料库同步|沿用原引擎与冲突历史。设备连接不使用其账号、地址或全库快照|

Mac 是局域网或 Tailscale 内的协调端。手机发起连接，Mac 不要求手机对外监听。Mac 的 IO_LOCK、写前日志、快照、编辑器保存与刷新、附件校验及系统凭据库由已有实现提供。WebDAV 的整库提交会带出未授权资料，设备同步仅使用所选白板的投影和独立游标。双方在线且允许时，手机持续执行同步循环。远程不会收到目录路径、知识库、聊天历史、批注原始数据、布局视口、背景动效、流程元数据和未挂载文档。

## 配对与传输

1. 用户在「设备同步」选择 Tailscale（默认）或局域网。Mac 只监听对应私有 IPv4 的 TCP 46572，不开放公网、路由器映射或公共中继服务。二维码中的 host 只允许 IPv4 字面量，局域网限 RFC1918，Tailscale 限 100.64.0.0/10 的隧道接口。不要向其他地址重试或自动改用别的网络。换网后核对 Mac 中的地址，更新保存的端点并沿用配对身份。
2. 二维码为 UTF-8 JSON。以下示例中的 key、secret、ID 与 grant 都是测试占位。每次生成新凭据，禁止把真实码、密钥和原始帧记录到日志、自动备份或剪贴板。

```json
{"v":"lumen2","scope":"0123456789abcdef","transport":"lan","host":"192.168.1.24","port":46572,"id":"00001111222233334444555566667777","key":"<32 随机字节的标准 Base64>","caps":["delta","tombstone","sha256","graph","markdown","appearance"]}
```

3. 每次连接只收发一个请求。手机先写 32 字节小写十六进制 ASCII 的 id，无换行。Mac 发 32 字节随机 challenge。HKDF-SHA256 的 salt 是 challenge，输入密钥为首次 pair 的二维码 key 或之后的设备 secret，先 Base64 解码为 32 字节。按方向分别用 UTF-8 的 `lumen2/request/<id>` 和 `lumen2/response/<id>` 作为 info，派生各 32 字节 AES 密钥。见 [JVM 参考实现](../scripts/DeviceProtocolProbe.kt)。
4. 双向帧均为大端 u32 长度 N、随机 12 字节 IV、AES-256-GCM 密文与 16 字节标签。N 含 IV 和标签，不含长度本身，28 至 8388608。AAD 为 ASCII `lumen2`。明文为一个 UTF-8 JSON 对象。按字节精确读取并验证后才解析。重试开启新连接、重新取 challenge 和 IV。等待超时、断开、认证失败都不可确认本地发件箱。
5. 手机用安全随机源生成独立的 32 字节 secret，先安全暂存。发送下例。Mac 仅接受一个候选，显示名称和校验码。取 SHA-256(secret 原始字节) 前四字节，按无符号大端整数取模 1000000，左补零至六位。双方数字一致，用户在 Mac 点击确认后才登记设备。Mac 系统凭据库以资料范围及设备 ID 区分密钥。手机用 Android Keystore 保护 secret，不得把二维码 key 当作长效密钥。120 秒到期、关闭或取消后未批准的候选失效。用新 secret 尝试 hello 直到确认或过期。授权前不得读写白板。

```json
{"v":2,"caps":["delta","tombstone","sha256","graph","markdown","appearance"],"op":"pair","name":"随手记 · 手机","secret":"<本机新生成的 32 字节标准 Base64>"}
```

认证成功的响应统一是 `{"ok":true,"result":{...}}` 或 `{"ok":false,"error":"原因"}`。pair 的结果是 `{"pending":true,"expires":1800000120}`，时间用 Unix 秒。认证前可直接断开。每个请求均须携带整数 v=2 和上述六个必需能力。允许额外能力，Mac 只返回已支持集合。不匹配时拒绝写入，不能静默回退到 lumen1 覆盖原板。

## 同步顺序

手机所有本地记录按 (scope, device, board, grant) 隔离。下表省略每次必带的 v 和 caps。除 pair、hello、wait、create_board 外，每个请求还要带 board 和 grant。

|op|请求补充字段|结果与行为|
|---|---|---|
|hello|无|v、caps、boards，每板含 id、name、available、grant、accepted、ack、seq。缺席、停用、授权改变时停止旧队列，保留本地副本|
|create_board|target、localId、name|创建或查回原白板，返回 created、board 和 head。只在本设备已获新建权限时可用|
|accept|无|用户预览该板并确认后调用，返回 head。首次复制到新空间，不允许直接覆盖同名旧稿|
|pull|after，首次 0|返回 head、cursor、rows，最多 256 条。按 cursor 续拉至 head。每行是该对象当前状态，允许跨版本跳号|
|get|sha256、offset|按摘要下载该板仍可达的内容，返回 sha256、size、offset、bytes|
|ack|cursor|整页与所需附件完成持久化后确认。返回单调不减的 ack，不能超过已发游标|
|put|sha256、size、可选 offset 和 bytes|先省略 bytes 查询断点，再从 received 续传。返回 received、complete|
|push|seq、changes|每板每次一个在途批次。回执含 seq、head 和 conflicts。先核对 seq 再清理已落盘批次，继续拉取，不得把 head 当作本地 cursor|
|wait|无|最多等待约 10 秒。Mac 的立即同步会提前唤醒。收到 sync=true 后重新 hello、拉取并推送。手机手动同步与本地修改可中断等待|

Mac 预览会显示白板、节点、连线和文档数，确认时重验白板版本。移出范围后原 grant 作废，重新选中会产生新 grant。暂停和解除配对都会停止该设备访问，解除时移除凭据。双方本地原件不删除。设备上次同步时间按成功 push 或 ack 更新，待发送数为 Mac 上超过该设备确认游标的对象数，无法推算离线手机队列。

### 完整增量示例

```json
{"v":2,"caps":["delta","tombstone","sha256","graph","markdown","appearance"],"op":"hello"}
{"ok":true,"result":{"v":2,"caps":["delta","tombstone","sha256","graph","markdown","appearance"],"boards":[{"id":"b_1","name":"实验笔记","available":true,"grant":"abcd","accepted":false,"seq":0,"ack":0}]}}
{"v":2,"caps":["delta","tombstone","sha256","graph","markdown","appearance"],"op":"accept","board":"b_1","grant":"abcd"}
{"ok":true,"result":{"head":2}}
{"v":2,"caps":["delta","tombstone","sha256","graph","markdown","appearance"],"op":"pull","board":"b_1","grant":"abcd","after":0}
{"ok":true,"result":{"head":2,"cursor":2,"rows":[{"kind":"node","id":"n1","rev":1,"deleted":false,"data":{"title":"读 $x^2$\n\n原文","x":10,"y":50,"w":300,"check":false,"done":false,"color":null,"appearance":{"fontFamily":"serif","fontSize":17},"heatLabel":{"name":"原理","color":"#106858","fontSize":14},"docs":[],"reminder":null}},{"kind":"board","id":"b_1","rev":2,"deleted":false,"data":{"name":"实验笔记","order":["n1"]}}]}}
{"v":2,"caps":["delta","tombstone","sha256","graph","markdown","appearance"],"op":"ack","board":"b_1","grant":"abcd","cursor":2}
{"ok":true,"result":{"ack":2}}
{"v":2,"caps":["delta","tombstone","sha256","graph","markdown","appearance"],"op":"push","board":"b_1","grant":"abcd","seq":1,"changes":[{"kind":"node","id":"n1","base":1,"set":{"x":200,"y":100,"appearance":{"fontFamily":"mono","fontSize":18,"backgroundColor":"#d0ede6"}}},{"kind":"node","id":"n2","base":0,"set":{"title":"今天的任务","check":true,"done":false,"x":440,"y":20,"w":300,"reminder":{"at":"2026-12-25T09:00:00+08:00","zone":"Asia/Shanghai","repeat":"weekly"}}},{"kind":"node","id":"n3","base":0,"set":{"title":"清单","x":430,"y":240,"w":464,"checklist":{"headers":["时间","事项","备注"],"widths":[88,186,122],"rows":[{"id":"r1","done":false,"cells":[{"text":"09:00"},{"text":"整理数据"},{"text":"核对公式"}]}]}}},{"kind":"edge","id":"e1","base":0,"set":{"from":"n1","to":"n2","directed":true,"label":"接着"}},{"kind":"board","id":"b_1","base":2,"set":{"order":["n1","n2","n3"]}}]}
{"ok":true,"result":{"seq":1,"head":7,"conflicts":[]}}
```

每行一个独立 JSON。head、rev、cursor 均以实际响应为准。分页期间新增变更可出现在下一页，手机须原子暂存依赖未齐的边。不要把暂缺端点当作删除。修改普通节点只提交改过的字段。标题直接传 Markdown/LaTeX 源文本，保留空行。x/y 是白板绝对坐标，不能用 lumen1 归一化值。新节点要求 title、x、y。宽度 w 以白板单位计，手机使用 134–1440，Mac 兼容 120–4000，null 回到默认宽。check、done 是布尔值，普通记录不得 done=true。待办与 checklist 互斥。节点 color 为 #RRGGBB 或 null。appearance 子对象使用 system/sans/serif/mono、12–48 整数和可选 #RRGGBB 底色，按整体替换手机可编辑部分。heatLabel 的 name 为 1–60 Unicode 码点、color 为 #RRGGBB、fontSize 为 12–32。清除样式传 null，省略保留。lumen1 则使用 styleReset 与同版本样式补发。

board.order 是当前全部节点的 ID 数组，排序变化时提交。父子关系用有向边表示，存在多个入边或环时保留完整图，禁止随意选父级。手机三列清单一次更新整表，行 ID 保持不变。listReadOnly 表示复杂清单只读，Mac 保留自定义列、单元格图片和批注。reminder 为至多 8192 字节的 JSON 对象或 null，各端独立调度，Mac 当前仅保存元数据。

文档白板使用单个 kind 为 document 的对象，id 等于 board。data 含 name 及 text，超过 128 KiB 时用 body 摘要代替。set 只传 text 或已上传的 body 对象。Mac 写入可编辑稿，保留原始 Markdown 和视图属性。不会把自由白板转换为文档白板。

## 从手机新建普通白板

### 授权与身份

在 Mac「设备同步 → 对应手机 → 手机新建白板」选一个项目并确认。每台手机默认关闭。授权仅允许在这个项目下新建普通白板，不包括读取项目、子项目或任何旧板。手机拿到项目显示名和不透明的 `target`，没有项目 ID、目录路径或其他项目列表。关闭权限、换项目或原项目消失后不能再沿用原目标。原有白板的同步权限由「同步范围」单独管理。

`hello.result.caps` 含可选项 `create_board` 表示 Mac 支持。请求仍使用原六项必需能力。没有此能力、`creation` 缺失或为 null 时不展示新建入口，也不要调用旧收件箱替代。以下 JSON 每行是一个完整的请求或响应，凭据为示意值。

```json
{"v":2,"caps":["delta","tombstone","sha256","graph","markdown","appearance"],"op":"hello"}
{"ok":true,"result":{"v":2,"caps":["delta","tombstone","sha256","graph","markdown","appearance","create_board"],"creation":{"name":"课堂随记","target":"0123456789abcdef0123456789abcdef"},"boards":[]}}
{"v":2,"caps":["delta","tombstone","sha256","graph","markdown","appearance"],"op":"create_board","target":"0123456789abcdef0123456789abcdef","localId":"book_123","name":"观鸟记录"}
{"ok":true,"result":{"created":true,"board":{"id":"b_abc","localId":"book_123","grant":"abcd","name":"观鸟记录","available":true,"accepted":false,"ack":0,"seq":0},"head":1}}
```

- 手机先向用户展示本地白板、目标电脑和项目，确认后持久保存创建意图。`localId` 必须是这块手机白板持久的 ID，1 至 128 个 ASCII 字母、数字、下划线或连字符。`name` 去除首尾空白后为 1 至 120 个 Unicode 码点，不含控制字符，只在首次创建时使用。请求不能带路径、项目 ID、白板 ID、grant 或内容。
- Mac 验证配对身份、暂停状态、网络通道和当前 target。在资料库的写入锁内创建空白板，项目索引、board.json、设备授权、初始版本记录和映射由同一事务落盘。创建不会给其他设备授权。
- 幂等键为 `(scope, device, localId)`，以当前配对身份为界，名称不参与匹配。更名、重试、重启都不会重建或重命名原板。响应里的 `board` 与 hello 的单个授权项相同。`head` 是已记录的版本头，不能当作手机已经持久化的游标。后续仍须走正常的 accept、pull、ack、put、push。
- 回执丢失先重新 hello。仅向本设备返回的创建项含 `localId`。按 ID 找到它后恢复绑定，或重发相同请求。已有映射返回 `created:false` 及当前授权状态。不得把 seq、ack 或手机现有队列清零。target 失效时即便曾经创建过，也先从 hello 查仍获授权的板。撤销白板授权或删除原板后保留映射，重发不会恢复授权或复活原板。重新配对属于新身份，必须由用户重新核对既有白板。
- 创建只建立空板与独立授权。即使手机先前有内容，也要先获取这块板的当前投影，核对后做并集。详见[安卓接入与首次合并](POCKET-ANDROID-HANDOFF.md)。已有白板之间的绑定直接复用该流程，无需 create_board。

```json
{"ok":true,"result":{"created":false,"board":{"id":"b_abc","localId":"book_123","grant":"abcd","name":"观鸟记录","available":true,"accepted":false,"ack":0,"seq":0},"head":1}}
{"v":2,"caps":["delta","tombstone","sha256","graph","markdown","appearance"],"op":"accept","board":"b_abc","grant":"abcd"}
{"ok":true,"result":{"head":1}}
{"v":2,"caps":["delta","tombstone","sha256","graph","markdown","appearance"],"op":"pull","board":"b_abc","grant":"abcd","after":0}
{"ok":true,"result":{"head":1,"cursor":1,"rows":[{"kind":"board","id":"b_abc","rev":1,"deleted":false,"data":{"name":"观鸟记录","order":[]}}]}}
{"v":2,"caps":["delta","tombstone","sha256","graph","markdown","appearance"],"op":"ack","board":"b_abc","grant":"abcd","cursor":1}
{"ok":true,"result":{"ack":1}}
{"v":2,"caps":["delta","tombstone","sha256","graph","markdown","appearance"],"op":"push","board":"b_abc","grant":"abcd","seq":1,"changes":[{"kind":"node","id":"mobile_1","base":0,"set":{"title":"带望远镜","x":80,"y":80,"check":true,"done":false}}]}
{"ok":true,"result":{"seq":1,"head":3,"conflicts":[]}}
```

### 新建请求失败

例如 `{"ok":false,"error":"TARGET_CHANGED 新建位置已失效，请重新确认"}`。新建错误按 error 的第一个空格前的标识处理。未识别的错误保留本地原稿和待发送记录。

|错误|手机动作|
|---|---|
|CREATE_DISABLED、TARGET_CHANGED|刷新 hello，停止自动重试。显示新位置并重新征得用户确认。|
|INVALID_CREATE|检查名称、稳定 ID 和请求字段，不通过更换 ID 绕过。|
|BOARD_REVOKED、BOARD_UNAVAILABLE|停止发送，提示电脑用户检查原板和授权。不要创建副本代替。|
|BOARD_LIMIT|该手机已有 256 块授权板。由 Mac 用户调整范围。|
|断线、编辑器忙、未收到回执|保留创建意图并退避。重连后先 hello，仍有效时按原幂等键重试。|
|暂停、通道改变、解除配对|停止旧会话，保留本地数据。重新授权后核对新的 grant，不复用旧队列。|

## 附件

标准 Base64 带填充，摘要是原始字节的 SHA-256 小写十六进制。按摘要去重，下载前先查本地缓存。分块上限 512 KiB。手机新增单件上限 16 MiB，每次授权的暂存上限 256 MiB。bytes 省略用于查询断点，收到 complete 后才可以在 push 里引用。以下各行仍须补上公共字段、board 和 grant。

```json
{"op":"put","sha256":"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad","size":3,"offset":0,"bytes":"YWJj"}
{"op":"push","seq":2,"changes":[{"kind":"node","id":"n2","base":4,"set":{"docs":[{"id":"d1","kind":"markdown","title":"笔记","sha256":"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"}]}}]}
{"op":"get","sha256":"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad","offset":0}
```

docs 是有序数组。追加图片传 kind=image 和上传摘要，支持 PNG/JPEG。手机自建附件可用同一 ID 和新摘要更新。保留已有引用只需传 id，省略手机管理的引用表示解除挂载，未引用文件不在同步时清除。电脑原有附件自动保留，不能通过上传覆盖电脑原文件。下行每个引用带 id、title、managed 和 body，按需携带 images 字典、original 或 unavailable。内容描述符含 sha256、size、mime。先校验分块偏移、总长度、最终摘要，再将图片交给 PhotoArchive。不要将电脑路径、知识库文件或任意 URI 当作下载参数。

## 重试、删除与冲突

- ID 仅用 ASCII 字母、数字、短横线或下划线，最长 128。手机新建对象请用随机 UUID。稳定标识包含 board、kind、id。base 是上次实际合并的对象 rev，新建填 0。每个 push 提交 1–256 个不同对象，seq 从 1 开始。重复最后一次完全相同的批次会返回已持久化回执，不能改变内容重用 seq。进程重启也先重发未确认批次。
- 先把手机编辑、base、不可变的在途批次和附件保存在本地。拉取不得覆盖未发修改或提高其 base。网络失败建议 1、2、4、8 秒起退避至 60 秒，加随机抖动。失去授权、摘要错误和版本不兼容须明确提示。超时不代表失败或成功。
- 删除示例为 `{"kind":"node","id":"n2","base":4,"delete":true}`。电脑写入墓碑，关联线条一并处理。下行如 `{"kind":"node","id":"n2","rev":10,"deleted":true,"data":null}`。不自动复活，不允许从手机删除整板。恢复节点后可恢复端点齐全的连线。撤销授权不等于删除。
- 版本不同、相同对象离线并改、带批注的正文替换等会保存冲突，正常操作和冲突稿一并持久化后才确认。手机保留本地分支，交由 Mac「设备同步」核对。Mac 可选择保留本机或采用手机，处理时再次校验当前版本。处理后保留历史。载荷非法、缺少附件或连线悬空时，整批拒绝，不推进 seq。不能自动将冲突删除当作用户已确认。
- Mac 的写入先让主窗口结束待保存操作，正在编辑时请求稍后重试。事务包含白板、快照、附件、冲突与版本记录。只有落盘后才回成功。Mac 不转发本机 API 凭据与原始配对密钥。
