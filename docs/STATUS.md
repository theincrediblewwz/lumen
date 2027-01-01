# 桌面进度状态

## 2027-01-01 Mac 0.4.63 · 随手记快传

白板和 Markdown 章节共用树形选择与确认预览。整支快传可跨过折叠和无文字节点。收件箱支持折叠、查找隐藏的子项、复制整树与保留索引再次发送。只更新 Mac 客户端。沿用原有加密、配对和收件接口，未改动云端、数据库、历史记录或白板同步。

合成数据验证了多父、环、跳层、重叠、清单换行、图片父节点、超过 50 个节点、异常索引降级与 24 KiB 边界。前端 565 项、旧协议 3 项、WebKit 桌面交互和 Universal 构建通过。Android 0.13.0 真机、已上线网页与 Mac 原生剪贴板之间的实际互传尚待联调。

## 2027-01-01 Mac 0.4.62、随手记 0.11.2、快传与 Windows 接收器 0.2.0

已连接的电脑或手机能生成六位连接码。另一台电脑输入后，在发码设备核对两边的四位数字并确认。原有连接、二维码、完整连接链接和旧版长码继续可用。Windows 通用版可填写自己的收件箱网址，个人构建可预设网址。

桌面前端 553 项、快传服务与协议 6 项、Android JVM 82 项通过。隔离的 Worker、D1、浏览器和 Go 客户端验证了核对、批准、拒绝、竞争、过期、单次领取和旧版连接。Windows x64、ARM64 已交叉编译。Windows 托盘、DPAPI、系统剪贴板及 Android 安装包仍待对应设备验证。

## 2026-12-31 Mac 0.4.61、Windows 快传接收器 0.1.0、网页 0.1.2

Windows 托盘接收器可以在其他应用处于前台时收件，支持暂停、复制最新一批和断开本机。Mac 可以分享短网址并继续沿用原连接。新旧服务共用同一个收件箱。随手记 0.11.1 沿用原协议和白板操作。

桌面前端 553 项、快传协议和服务 4 项、WebKit 桌面与 Chromium 双会话验证通过。隔离 Worker 和 D1 验证了 Windows 客户端配对、编号、去重、重启、断线补收与回执。Windows x64 和 ARM64 已交叉编译。托盘交互、DPAPI 和真实系统剪贴板仍需在 Windows 运行验收。

## 2026-12-31 Mac 0.4.60、随手记 0.11.1、网页 0.1.1

手机沿用原白板输入框和长按多选。Mac 将临时文字放到「临时发送」，支持在普通和 Markdown 白板上按点选顺序右键快传。关闭快传面板后继续收件和自动复制。网页只接收、复制和管理快传，保留原有配对。原白板同步和资料格式不变。

使用隔离数据验证了单选、多选、文档章节边界、模拟重启后收件、前台网页复制和清理。前端 552 项、Rust 175 项、服务与协议 4 项、普通白板 26 项、文档白板 10 项通过。Android 需要在有 SDK 的环境打包，实体手机与 Windows 的跨端剪贴板仍待验收。

## 2026-12-31 Mac 0.4.59 快传界面

快传在 Mac 上使用与设备同步一致的浮窗，沿用系统的焦点管理、三套主题和玻璃效果。输入区固定在列表下方。选择白板节点、预览和设备设置在原窗口内切换。网页保留独立布局，Android 继续使用手机原生操作面板。用合成数据在 WebKit 里验证连接、空列表、深色窄窗、草稿与滚动位置保留、选取白板节点和按序合并。网页双会话回归通过。

## 2026-12-31 Mac 0.4.58 快传

菜单新增「随手记快传」。与网页共享界面和客户端协议，Android 0.11.0 可扫码、按点选顺序多选发送。仅发送显式选中的文字，保留原有白板与设备同步逻辑。部署说明见 lumen-cloud/README.md。

前端 550 项、Rust 常规 175 项、快传 4 项、Android JVM 81 项通过。线上用合成消息验证 Kotlin 与网页协议互通、两浏览器会话批量编号与自动复制、重复请求和清理。实体 Android、Windows 和跨网络剪贴板权限仍待单独验证。

## 2026-12-25 Mac 0.4.56 至 0.4.57 和随手记 0.10.0

优化白板平移和公式预排。首次绑定用空白板接收，之后支持确认单次双向同步。接收方可选择稍后或拒绝。保留旧设备兼容。

## 2026-12-25 Mac 0.4.55 待办外观

独立待办默认使用第二款「晴蓝侧光」。右键进入「节点外观」，可以预览并切换「薄荷光环」「晴蓝侧光」「暖橙微光」。勾选后保留样式，弱化边缘亮度。普通节点与清单的外观设置保持原样。白板内 AI 和工作区都可按节点设置待办样式。

前端 550 项、Rust 169 项通过，另有 2 项忽略。隔离 WebKit 检查了悬浮菜单、切换与撤销、重开、三套主题、窄窗口、55% 缩放和原有清单及批注操作。未执行安卓真机联调。安卓创建白板和首次合并预览仍待手机端接入。

## 2026-12-25 Mac 0.4.54 组合指令和排版

使用隔离资料库与已配置的模型实际对话，核验三组导图、勾选并从清单批注连到待办、同名章节的局部改写和跨白板分支复制。修正清单测量、标题卡宽度、横向分组叠放、连线留白和章节间空行。新行可在同一方案里勾选和标注。

「设备同步」可给每台手机单独授权一个新建位置。Mac 增加可选 create_board，重复请求沿用原 ID，旧版无需新增能力。对照安卓 0.8.0，安卓仍需实现新建调用和首次合并预览。见[协议](DEVICE-SYNC-v2.md)及[接入清单](POCKET-ANDROID-HANDOFF.md)。

## 2026-12-24 Mac 0.4.53 本板 AI、分支复制与章节编辑

[89 项操作对照](AI-CAPABILITIES.md)列出两个入口的能力。白板右下角的 AI 对话可直接查看并调整当前板的连线、流程、标签、附件和整板设置。方案在对话内核对和撤销。AI 工作区支持跨板复制有向分支，保留内部连线、子流程和批注起点。Markdown 文档白板可直接打开 AI 对话，按章节查阅、改写、新增、删除和同级调序。稿件变更后旧方案会失效。

隔离测试通过 545 项前端测试、162 项 Rust 测试和 25 组 WebKit 界面检查，另有 2 项联网测试未执行。测试覆盖窗口目标、授权、预览取消、同名章节、30 级子节、环路、原件保护和撤销。模型回执与 WebKit 中的系统调用使用模拟数据，原生事务在隔离资料库中读写并检查恢复。没有调用在线模型。

## 2026-12-24 Mac 0.4.52 白板和工作区的 AI 操作

[84 项操作对照表](AI-CAPABILITIES.md)列出每项手动操作的对应入口、权限和剩余缺口。板内对话和 AI 工作区共用待办、清单、节点样式、热力名称和标注工具。修改已有节点时可核对变更并取消。AI 工作区还可把单个节点及其附件、批注复制到另一块普通白板，保留原件。跨节点的连线需另行建立。

隔离测试通过 536 项前端测试、159 项 Rust 测试及 23 组 WebKit 交互检查。另有 2 项联网测试未执行。覆盖授权、取消、重复请求、图片尺寸、跨板副本与撤销。没有调用在线模型。500 节点样本连续缩放帧间隔中位数从 0.4.49 的 121.5 毫秒降至 17 毫秒，返回详情从 445 降至 206 毫秒，进入热力图从 55 增至 72 毫秒。每轮返回均恢复 204 个可见公式，仍需继续改善跨阈值长帧。

## 2026-12-24 Mac 0.4.51 设备同步与随手记 0.7

兼容原生随手记 a0ba35e 的单向投递、待办、清单、配图、节点外观、宽度与热力标签。右上角菜单新增「设备同步」，提供双向原白板的 Mac 端及旧版入口。待办圆圈只占首行，板内和工作区对话统一底栏，文档保存操作按需加载。

隔离资料库覆盖授权、分页、修改、重复提交、离线冲突、附件断点、删除和恢复。独立 Kotlin/JVM 探针已通过本机加密套接字与 Rust 交换。旧通道使用 0.7 源码在同一台电脑测试。手机 0.7 暂无双向实现，跨设备扫码与 Tailscale 真机测试待完成。参阅[协议](DEVICE-SYNC-v2.md)与[手机端任务单](POCKET-ANDROID-HANDOFF.md)。

## 2026-12-24 公式缩放、白板工具与随手记 0.6

Mac 0.4.50 双架构本机安装、签名核验和启动通过。右上角「白板工具」收纳撤销、重做、整理布局与适配全部内容。清单笔迹统一，重做外观、设置、知识库和对话输入。支持独立待办、原生清单与 Tailscale 或局域网收件。

同机 WebKit 正式资源三轮，500 节点公式白板返回详情中位数 445 → 143 毫秒，连续缩放帧间隔中位数 121.5 → 17 毫秒，三次返回均恢复 204 个公式。公式初开 727 → 799 毫秒，进入热力图 55 → 60 毫秒。532 项前端、145 项 Rust 和 22 组 WebKit 通过，另 2 项联网测试忽略。安卓 Kotlin 与 Rust 同机局域网接口互通，Tailscale 仅回环协议测试，未进行双机扫码。

## 2026-12-24 顶栏导航与随手记退出

Mac 0.4.49 已在本机安装并启动，兼容 Apple 芯片和 Intel。点「当前路径」可在标签下方展开路径、逐级跳转或复制完整地址。点空白处、再点按钮或按 Esc 都可收起。标签可以使用剩余的整行空间。设置和导入统一从右上角菜单进入，导入、导出分组展开，操作项带图标。

随手记收件箱固定顶部叉号和底部关闭操作，只滚动中间内容。扫码前可随时关闭，包括二维码仍在生成时。关闭会停止等待新配对，已经进入写入阶段的批次会完成事务。隔离的 Mac 应用实测两处按钮和前台 Esc 均可关闭监听。未改手机协议，实体手机跨设备扫码仍待复核。

528 项前端测试、142 项 Rust 测试和 16 组 WebKit 回归通过，另有 2 项联网测试按原配置忽略。下一步建议优先复核公式密集白板在 35% 缩放边界的停顿。用 500 个带公式标题的合成节点在 WebKit 中从约 30% 返回 36%，三次测量的中位数为 533 毫秒。测试使用生产前端包与合成存储，未测真实资料库的磁盘耗时。

## 2026-12-25 01:26 +08:00 随手记 0.9.0

Android 支持把现有手机白板绑定到指定的 Mac 原板，预览后合并并持续双向增量同步。Mac 0.4.54 按设备授权项目后，手机也能新建普通白板并找回创建回执。保留旧收件箱，未改本分支 Mac 程序。见 [本板同步设置](../pocket-android/README.md) 和 [验收记录](../pocket-android/QA-0.9.md)。

Android 测试 68 项、Mac 同步模块 14 项通过。隔离模拟器覆盖安装、双端改动、回执丢失与 UI 精修复测完成。真实跨机网络、扫码和休眠重连待复测。

## 2026-12-25 00:00 +08:00 随手记 0.8.0

Android 已接入 lumen2。Mac 授权原白板，手机逐板确认，之后自动双向传输。旧收件箱和离线资料包保留。见 [使用说明](../pocket-android/README.md) 和 [测试结果与边界](../pocket-android/QA-0.8.md)。

本分支只更新 Android 工程与交接文档。已核对 main 上 Mac 0.4.53 的协议并运行 Rust 联调，不改变本分支的 Mac 程序。模拟器已覆盖安装、配对、双向改动、断线重试、冲突及解除配对。下一步在实体手机和 Mac 上分别验证局域网、Tailscale、扫码拒绝与后台时效。

## 2026-12-24 20:22 +08:00 随手记 0.7.0

Android 可以展开长文编辑器、调节白板节点宽度和外观、复制原文以及全屏阅读。手机可导入 Mac 的 .lumen.zip 副本，使用桌面解析器离线显示 Markdown 和公式。见 [覆盖测试、挖孔屏和互通验收](../pocket-android/QA-0.7.md)。

Mac 产品源码保持 0.4.48。现有扫码仍从手机发往电脑。新增外观字段、普通待办、清单和 Tailscale 接收由 Mac 端按 [开发说明](../pocket-android/MAC-HANDOFF-0.7.md) 接入。

## 2026-12-24 18:47 +08:00 随手记 0.6.0

Android 增加白板阅读与移动、按内容排版、分层定位、结构化清单和本机系统提醒。扫码可选 Tailscale 或局域网。正式签名覆盖、数据核对、清单联动、后台通知和交互复测见 [Android 验收](../pocket-android/QA-0.6.md)。

Mac 0.4.48 保持原样，当前配对请在手机选择局域网。下一步由 Mac 端接入独立待办、清单和 Tailscale 收件，再做实体设备联调。字段、冲突策略和验收步骤见 [Mac 交接](../pocket-android/MAC-HANDOFF-0.5.md)。

## 2026-12-24 17:00 +08:00 随手记 0.4.0 精修

独立 [Android 工程](../pocket-android/README.md) 已按 15 个界面场景调整。底部编辑支持本机草稿，横竖屏跟随键盘留出光标和操作空间。列表可跟手翻页并保留层级，白板标出来源卡片和新建落点。删除默认保留子项并支持撤销。白板切换、备份状态和扫码说明已更新。沿用 Mac 0.4.48 的收件箱协议，未改动桌面应用或原 android-app。

在 Android 15 模拟器覆盖安装，升级前后和最终导出的 22 块测试白板、86 条记录及共享图片内容一致。Android 19 项测试、桌面 Pocket 5 项测试和真实收件箱回环通过。帧统计、Lint 警告及验证范围见 [验收记录](../pocket-android/QA-0.4.md)。下一步为实体手机与 Mac 同一 Wi-Fi 的扫码收发及不同输入法验证，未发布 Mac 安装包。

## 2026-12-24 随手记图文同步与批注连线

Mac 0.4.48 已接入公开仓库 pocket-android-mac 分支 026aa68 的配图协议。打开「菜单 → 随手记收件箱」，用手机随手记的「扫码同步」核对地址后发送。二维码限一次，120 秒有效。手机可分批发送文字、待办、配图和纯图，接收后在「项目首页 → 临时白板」按来源白板查看。换图和移除只修改手机管理的引用，保留原件、电脑附件和既有布局。两边都改过的记录分别保留。手机上的删除、层级和自由排版只保留在手机端。

批注工具条跟随节点居中悬浮，靠近窗口上边缘时移到下方。下划线、荧光底和手绘标记的连线使用相同笔色，选中时加粗。正文换行或清单字号改变后，连线起点随标记重新定位。

528 项前端测试、142 项 Rust 测试及四组 WebKit 验收通过。另有 2 项 Rust 测试按原有配置忽略。用 Android 端 Kotlin 解码和收发代码读取 WebKit 中的二维码，经本机局域网地址送到隔离的 Mac 收件箱。已验证图文与纯图、重复发送、分批中断重试、重开白板、换图、移除、冲突另存和坏图整批拒收。下一步在实体 Android 手机与 Mac 间复核相机扫码和同一 Wi-Fi 下的跨设备传输。

## 2026-12-24 14:30 +08:00 随手记 0.3.0 与 Mac 收件箱

独立原生工程在 [pocket-android](../pocket-android/README.md)，原 android-app 保留。配图、纯贴图、回收站、带图备份和向下兼容的图片传输已接入。见 [Mac 联调与验收](../pocket-android/MAC-SYNC.md)。

Windows 上验证 Android 覆盖安装、相册选图、白板贴图、删除恢复、备份导入及扫码相机。手机工程 15 项测试和收件箱 3 项测试通过。另用手机导出的 PNG 完成 Kotlin 与桌面 Rust 收件箱的回环收发、落盘和错误回执测试。下一步在 Mac 构建应用并与 Android 真机扫码联调。没有运行发布流程。

## 2026-12-24 清单字体与文字批注

Mac 0.4.47 的「节点外观」可同时设置清单标题、列名、各格文字的字体和字号。留空跟随白板。选中单元格内的文字可直接高亮、加下划线并选择颜色，原文和空行保持不变。整格高亮、手绘批注与标记连线仍可用。清除本格标记或删除所在行列时，已建立的连线保留为普通连线，支持一次撤销恢复。

526 项前端测试、139 项 Rust 测试通过，另 2 项按配置忽略。WebKit 合成白板覆盖四种样式、重复文本、改字与换行、鼠标和键盘选区、切换看板、重开、批注连线、删行删列与撤销。清单缩放和插图回归、26 项白板操作及 5 组外观检查通过。下一步可用实体触控板复核小字号下选字和边缘拖动的手感。

## 2026-12-24 清单编辑与外观

Mac 0.4.46 简化四种清单的标题和进度区。右上角「…」可增行增列，右键列名或单元格可删除指定列，最后一列保留。右键单元格还能删行、高亮、插入和移除图片。清单外框和单元格均可从四边、四角拖动，Esc 取消，一次撤销恢复。

524 项前端测试、139 项 Rust 测试通过，另 2 项按配置忽略。WebKit 使用合成白板验证行列删除、附图与高亮撤销、手绘连线、四种外观和八向拖动。双栏看板在原尺寸和约 65% 缩放下检查右栏拖动，删列重开后两栏一致。26 项白板交互回归及长标题、热力图和输入位置检查通过。下一步可用实体触控板复核低倍率下清单边缘拖动的手感。

## 2026-12-23 节点面板标题编辑

Mac 0.4.45 修复长标题中间开始输入时面板跳回顶部的问题。标题优先使用原生自适应高度，旧版内核在测量结束后同步恢复面板滚动位置。

WebKit 在合成长标题的前、中、后段验证中文输入。原生布局和模拟兼容路径均验证了输入、换行、退格、多行插入及保存。522 项前端测试、139 项 Rust 测试通过，另 2 项按配置忽略。下一步可用系统中文输入法实测候选词切换。

## 2026-12-23 长文本节点与热力图拖动

Mac 0.4.44 在粘贴长标题时按字号、段落和换行估算宽度，短标题保持原宽。标题编辑默认收起预览。节点预览保留段内换行和段间空行。调整长标题时由实际排版决定高度，修复上边缘跳动和缩短后底部留白。快速移动模式下，缩进热力图的已选节点仍有独立轮廓，可在聚合区域内单独拖动。

522 项前端测试和 139 项 Rust 测试通过，另 2 项按配置忽略。WebKit 合成白板覆盖 48% 缩放下的超高标题和旧高度、编辑预览、换行、分页、热力图聚合拖动和撤销重做。下一步用实体触控板复核三指拖动的手感，继续保留安卓真机验收任务。

## 2026-12-22 清单、划线与随手记

Mac 0.4.43 增加四种清单视图、图片单元格、批注连线和随手记收件箱。Android 2.1.0-preview.9 支持离线多白板与扫码发送。

516 项前端测试和 139 项 Rust 测试通过，另 2 项按配置忽略。WebKit 使用合成白板验证四种样式、大图自动扩展、文本划线、手绘、连线和保存。安卓通过类型检查、增量测试及 Metro 资源导出。TCP 加密收发使用本机回环测试。下一步需在 Android 原生构建和真机上验证相机、局域网、离线重启与系统键盘。

## 2026-12-13 文档阅读与画布交互

Mac 0.4.42 的文档白板支持向右或向下展开。阅读模式允许在正文上拖动画布。长公式随卡片宽度调整。普通白板修复了拖动中断回跳、超长标题撑开缩小面板以及节点加高后预览仍分页的问题。横向拉宽纯标题节点时，另一侧边界跟随换行后的高度。

已通过 514 项前端测试、137 项 Rust 测试（另有 2 项忽略）和 65 项 WebKit 界面检查。使用合成数据验证 30 级文档、1,155 个公式、长标题、预览缩放及中断后的拖动提交。后续可补充不同屏幕密度下的实机触控板检查。

## 2026-12-06 白板和项目标签

0.4.30 在顶栏添加标签页。打开白板后可以返回首页继续打开其他白板，项目支持通过右键在新标签页中打开。标签悬停显示关闭按钮，锁定后可跨重启保留。长路径显示末尾，可横向滑动并复制完整路径。切换会先保存当前白板，返回时恢复阅读位置与缩放。 [0.4.30 源码预览](https://github.com/theincrediblewwz/lumen/releases/tag/mac-v0.4.30)

## 2026-12-02 节点外观与热力图操作

0.4.29 增加节点级字体、字号、底色和背景特效。白板缩小后，热力区域之间的箭头保留视野内的线段。在热力块、名称、聚合计数和连线提示上起拖也能平移。连线说明在平移时保持宽度和换行。文件夹收藏支持荧光、流光与海浪。 [0.4.29 预览](https://github.com/theincrediblewwz/lumen/releases/tag/mac-v0.4.29)

## 2026-11-19 项目展开、素材导航与资料恢复

0.4.0 加入原地展开和收起动画，以及项目与白板卡片之间的箭头。素材预览显示序号与页码，用双箭头切换素材。删除确认框和创建入口也已调整。真实 ZIP 恢复确认项目层级、坐标、封面、标签、连线、子流程与原件。项目包包含子项目阅读进度。 [下载 Mac 0.4.0](https://github.com/theincrediblewwz/lumen/releases/tag/mac-v0.4.0)

## 2026-11-19 节点预览与双向翻页

0.3.1 在节点上同时显示标题、完整问题与首份附件。精简两个底角的分页按钮，第一页收起上一页，Markdown 和 PDF 的正文避开按钮。独立 Mac 进程验证默认预览、下一页和返回第一页。 [下载 Mac 0.3.1](https://github.com/theincrediblewwz/lumen/releases/tag/mac-v0.3.1)

## 2026-11-19 AI 工作区

0.3.0 在项目画布和白板菜单提供 AI 工作区。模型可以新建项目、白板、子流程和节点，编辑 Markdown、连线、标签、封面和收藏。应用前预览整批方案，应用后可以从回执打开成果或撤销。 [AI 工作区说明](WORKSPACE_AI.md)

473 项前端测试、126 项 Mac Rust 测试和 27 套 WebKit 界面测试通过。独立 Mac 进程用本地模拟模型走通生成、查看和整批撤销。公开版本的 270 份运行与构建输入匹配已验证通用包，627 份公开源码文件逐项校验。 [下载 Mac 0.3.0](https://github.com/theincrediblewwz/lumen/releases/tag/mac-v0.3.0)

## 2026-11-19 项目和白板封面

0.2.2 提供 38 张离线图片、6 款简约样式及恢复默认。照片连续贴合整个文件夹轮廓，正面高光和页签投影保留层次。封面随项目和全库资料包保存。新建项目、新建白板和重命名弹窗修复了内容裁切和控件贴边。 [项目画布指南](PROJECT_CANVAS.md)

473 项前端测试、121 项 Mac Rust 测试和 26 套 WebKit 界面测试通过。发行安装包的 260 份运行和构建输入与公开源码一致，615 份公开源码归档逐件核对 Git。 [公开 CI](https://github.com/theincrediblewwz/lumen/actions/runs/44355556832) · [下载 Mac 0.2.2](https://github.com/theincrediblewwz/lumen/releases/tag/mac-v0.2.2)

## 2026-11-18 项目连线名称与标签

0.2.1 支持单击项目箭头编辑名称，使用 Markdown 与公式渲染。项目、白板和节点可用系统颜色与自定义命名标签，点眼睛可按标签查看或恢复全部。详情见[项目画布](PROJECT_CANVAS.md)。

473 个前端测试、119 个 Mac Rust 测试及 25 套 WebKit 界面测试通过。独立 macOS 进程验证单击箭头、名称公式、三类标签、筛选和重开保存。公开 [CI 记录](https://github.com/theincrediblewwz/lumen/actions/runs/44322592788)。双架构 Mac 安装包的运行和构建输入与公开源码逐项核对，验证范围见发行附件 `BUILD-INFO.json`。

## 2026-11-18 项目画布与文件夹连线

0.2.0 首页直接进入项目画布。可拖动、嵌套项目，混排白板，按路径返回任一层，并从文件夹右侧拉出箭头。项目资料包保留子树、位置和包内连线。操作见[项目画布说明](PROJECT_CANVAS.md)。

473 个前端测试、117 个 Mac Rust 测试及 24 套 WebKit 界面测试通过。独立 macOS 进程验证旧白板、公式、子项目、拖动连线和重开后保存。公开 [CI](https://github.com/theincrediblewwz/lumen/actions/runs/44312158272) 已通过。双架构 Mac 安装包的运行和构建输入与公开源码逐项核对，验证范围见发行附件 `BUILD-INFO.json`。

## 当前：0.1.19 素材分页与子流程可读性已验证（2026-11-18）

节点完整文档分页后继续下一文档或图片，PDF显示原始页，高分辨率图片等比扩大；子板右边界可拉宽，顶栏一键收起/展开预览仅影响子流程；普通与聚合热力节点保留同色系明亮呼吸光边，右面板遮住光路，图标改明亮绿色。原文和资源顺序保持，无数据迁移或新依赖。

473前端、112 Mac Rust通过/2项既有忽略、23套WebKit/250组通过，覆盖完整正文/末尾/非空页/字体重排、连续图文和PDF原页、约1.1MB Markdown、子板拉宽/折叠隔离和光边/遮罩。独立原生四页正文、358→460px拖宽、普通/热力光边和两张PDF原页通过，13份合成原件字节不变；系统WKWebView显式分栏及尾部空页兼容已修。

[公共CI44295904543](https://github.com/theincrediblewwz/lumen/actions/runs/44295904543)和[完整Mac44295909279](https://github.com/theincrediblewwz/lumen/actions/runs/44295909279)均成功，含双架构、严格签名和原生启动。[下载Mac0.1.19](https://github.com/theincrediblewwz/lumen/releases/tag/mac-v0.1.19)。发行App沿用相同运行与构建输入的已验证产物，196份运行/构建输入逐项一致；公开源码归档与本标签Git逐文件核对。详见附件BUILD-INFO.json与[操作说明](./MATERIAL_PREVIEWS.md)。Android未重发，旧发行保留。

## 0.1.18 图片柔光与每板缩放设置已验证（2026-11-18）

修复50%缩放时纯图缺少文字节点绿色柔光的问题，基础/悬停阴影及缩小柔光统一，图片保持原比例与无边框。白板设置新增0.25–3倍双指缩放灵敏度，默认1倍，按板自动保存与同步，旧板无需迁移；矮窗口内面板可滚动。

469前端、112 Mac原生/2项既有忽略、22套WebKit/231组通过，新增检查覆盖三主题100%/50%、慢/快实际响应与指针锚点、重开和板间隔离。独立原生滑条调节、落盘及退出重开通过。[公共CI44149586408](https://github.com/theincrediblewwz/lumen/actions/runs/44149586408)和[完整Mac44149591202](https://github.com/theincrediblewwz/lumen/actions/runs/44149591202)均成功，含双架构、严格签名及原生启动。

[下载Mac0.1.18](https://github.com/theincrediblewwz/lumen/releases/tag/mac-v0.1.18)，发行App采用已验证的相同运行输入产物，194份运行/构建输入逐项一致；源码与Git文件集合及全部blob核对。构建来源及摘要见附件BUILD-INFO.json。旧发行保留，Android未重发。

## 当前：0.1.17 图片边框修复已验证（2026-11-17）

移除旧的4px图片内边距覆盖，修复图文节点图片越过边框；修正高度测量重复计算负边距造成的底部留白。图文节点沿用普通节点边框和阴影，纯图使用稍深的独立阴影，保持原比例和框外连接/缩放控件。三主题/1440与720px的真实App WebKit和既有编辑/流程检查通过；[公共CI44084343316](https://github.com/theincrediblewwz/lumen/actions/runs/44084343316)与[完整Mac44084349086](https://github.com/theincrediblewwz/lumen/actions/runs/44084349086)均成功。468前端、112 Mac原生/2项既有忽略、21套WebKit/220组和独立原生视觉检查通过。[下载Mac0.1.17](https://github.com/theincrediblewwz/lumen/releases/tag/mac-v0.1.17)，发行App与已验证构建完全相同，194份运行/构建输入逐项一致；Android未重发。

## 当前：0.1.16 子流程与混合内容构建完成（2026-11-17）

- 线性子白板、框内右侧编号、右下悬浮追加、局部可见步骤直接选中；追加/插入/拖动换位、四角柔光路径和真实图文附件。
- 语境粘贴、多资源首位预览和空标题、Answer Export ZIP离线图文；内容自适应/真实整理、图片阴影、扩大的连线手柄；动态端点、关系公式与三点提示、手动拖弯/吸直、统一白板设置。
- 468前端、112原生（2项既有忽略）通过；17组新界面、既有回归及原生保存/重开检查。多行默认文档名已修为跨平台可读的文件名，正文保持完整。流程/形状/尺寸/字体在保存、副本、同步及恢复中保留。
- [公共CI44078255623](https://github.com/theincrediblewwz/lumen/actions/runs/44078255623)与[完整Mac44078271497](https://github.com/theincrediblewwz/lumen/actions/runs/44078271497)成功，含双架构、严格签名和原生启动。21套WebKit/220组通过。公开代码验收提交f678901，后续只完善发布文档；194份运行/构建输入与实际发行App完全相同。[Mac0.1.16下载](https://github.com/theincrediblewwz/lumen/releases/tag/mac-v0.1.16)与[子流程说明](FLOW_COMPOSITION.md)。Android产品未改，本轮未重发APK。

## 当前：0.1.15 白板编辑已交付（2026-11-17）

- 完成贴图、收藏置顶、即时编辑和自动保存、完整问题Markdown、标题公式、每板字体、新建/编辑Markdown、0.1%渐进热力图、四角缩放、26px连线吸附与工具栏精简。面板单入口、专用编辑窗口两行工具，移除重复标题/标签；贴图仅显示原比例像素，悬停才显示信息。宽节点/600×100横图/30×500竖图按持久尺寸显示。
- 修复分享虚拟列表滚动先更新位置、后挂载消息造成漏读。保留600条完整检查，350ms延迟及首尾留白120条样本旧19条、新120条，超时不把部分回答当完整。
- 463前端、110Mac原生通过/2既有忽略、20份Mac WebKit/203组和隔离原生交互通过；[桌面、Rust和Android CI44026916678](https://github.com/theincrediblewwz/lumen/actions/runs/44026916678)及[完整Mac44026920810](https://github.com/theincrediblewwz/lumen/actions/runs/44026920810)均成功，含双架构、严格签名及原生启动。
- [Mac0.1.15预发行](https://github.com/theincrediblewwz/lumen/releases/tag/mac-v0.1.15)已发布，tag=d87b6e6，5份附件远端大小/digest逐项核对。公开源码537文件与Git blob一致；191运行/构建输入与实际发行App一致。App沿用已验证的原始构建，完整来源见附件BUILD-INFO.json。旧附件未覆盖。
- 保存、冲突、历史及升级/回退见[白板编辑说明](CANVAS_AUTHORING.md)。Android本轮未修改产品或重发APK；公共独立Git历史保留，无真实用户资料/凭据导入和付费Provider验收。

## 0.1.14 与公共主线同步（2026-10-29）

- 桌面源码0.1.14：长Markdown无损顺序分批、满载/限流有限重试、AI重构图谱与忠实逐轮图谱。忠实方式每条回答一个节点，AI只生成标题、简短导读及建议层级，原回答完整保留。知识库、PDF/图文原件、会话与项目/全库备份恢复继续保留。
- Android源码2.1.0-preview.8 / code23，知识核心已与桌面迭代上下文收集保持一致。本次没有重发Android APK，旧公开预览包不冒充新源码安装包。
- 当前开发入口是本公共仓库main：桌面在根目录，Android在android-app；README与SOURCE.json说明公开构建、来源和适配。公共Git历史保留，未导入其他仓库的私有历史、治理文件、真实用户资料或凭据。
- 验证：桌面457、原生104通过/2项既有环境测试忽略、Android287合同和2项离线知识转换通过；19份Mac WebKit报告/184组本机检查及隔离原生进程验证通过。公共代码提交c884eb0的[桌面、Rust、Android CI](https://github.com/theincrediblewwz/lumen/actions/runs/40759936538)与[Mac完整打包](https://github.com/theincrediblewwz/lumen/actions/runs/40759937720)均成功，含19份WebKit/184组、双架构签名与原生启动；后台QA使用显式流完成时机，保留完整落盘/隔离/取消断言。
- [Mac 0.1.14下载](https://github.com/theincrediblewwz/lumen/releases/tag/mac-v0.1.14) · [两种导入方式、升级与恢复](LONG_MARKDOWN_AND_FAITHFUL_IMPORT.md)。已发布为预发行，5份附件远端大小/摘要及tag=c884eb0均已核对。App与经验证安装包完全相同，185个运行源码/构建输入与公开代码逐项一致；完整来源见BUILD-INFO.json。旧附件保持不变。

## 历史记录

以下保留原公共仓库的发布与里程碑记录，仅用于溯源；当前开发与验证状态以上方和对应Release为准。

### 旧公共里程碑

> **开工前先读本文件；每完成一件事就更新本文件。**
> 本文件只记录「进度」。计划与任务清单见 [PLAN.md](./PLAN.md)，设计与决策见 [DESIGN.md](./DESIGN.md)。

**最后更新** 2027-01-01 · Mac 0.4.63、随手记 0.11.2、快传与 Windows 接收器 0.2.0。

---

## 2026-09-23 Android 公开预览发布

- 用户明确要求将 Android 端作为 Lumen 的安卓版提交到本公开仓库，并制作安装包和 GitHub Release。基于桌面同步适配提交 `875440d` 与 Android 已验收提交 `52ddd83`，仅提取 Android 的 182 个已跟踪文件；不带入 LearnStuffQuickly 的私有历史、其他治理文件、验收数据库或用户资料。
- 新增仓库入口、安装/签名/数据边界文档、Android CI 合同检查以及共享同步核心的跨平台摘要核验；原有 `v*` 桌面 Release 工作流保持不变，Android 标签采用 `android-v2.1.0-preview.3`。
- 安装包复用此前已完成 Android 15 合成模拟器验收的 APK。版本 `2.1.0-preview.3` / code 18 / DB v14；调试证书签名，因此作为 GitHub **预览版**，不能宣称应用商店正式签名或不同证书安装的原位升级。
- 公开前要求：桌面/Android 自动测试、类型/lint/构建、密钥扫描、文件来源一致性、APK 签名/校验和与 CI 全绿。真实 WebDAV 三端、Mac 原生、物理 Android 和 TalkBack 仍未验证，见 [Android 说明](./ANDROID-PREVIEW.md)。
- 当前状态：PR [#1](https://github.com/theincrediblewwz/lumen/pull/1) 已在三项检查全绿后合入 `main`，合并提交 `77f4a46e0ebc2f0ff1c48b936442433cbfeefb19`。主分支 CI [35867048535](https://github.com/theincrediblewwz/lumen/actions/runs/35867048535) 的桌面类型/测试/构建/密钥扫描、Android 类型/lint/220 项测试及 Rust 单测全绿。
- 标签 `android-v2.1.0-preview.3` 指向上述合并提交；[Release](https://github.com/theincrediblewwz/lumen/releases/tag/android-v2.1.0-preview.3) 已公开且标记为 prerelease。三项附件均为 `uploaded`：APK 95,057,093 字节，SHA-256 `7d064dec08bcf273152a2cd835df55f326996d1ec261f1bc522c82af38d6af88`；`SHA256SUMS.txt` 和 `BUILD-INFO.txt` 的 GitHub 摘要与本地逐项一致。公开页面可见，旧桌面 `v*` 标签及 Release 未改。
- 下一步：用用户选定的 HTTPS WebDAV 服务和合成资料完成 Android/Windows/Mac 真实往返与冲突恢复，在 Mac 和物理 Android 上验收；在正式签名前确定私钥保管、升级和备份恢复方案。没有真实服务/设备证据之前，预览状态保持不变。

## 2026-09-22 Android 融合与 WebDAV 同步预览

- 用户已批准安卓融合与 Windows/macOS 共同同步，并明确对话可保存为文档和新节点。当前隔离分支 `codex/android-sync`，尚未提交或推送。
- 已实现：共享行协议与精确 vendored core、持久 outbox、HTTPS WebDAV/OS 凭据、原始附件、未知字段、冲突分支与引用保护；磁盘 CAS、IO 互斥、可恢复多文件事务、常规文件替换不再先删旧文件。
- 对话支持单条/所选/全部已完成消息保存，原会话、文档、节点与来源同事务写入，Android 共享 selection_key 幂等，支持可点回链与可选父连线。
- 已验：双向真实 domain fixture（Android SQLite 实际投影和 recapture）、前端测试、类型检查/构建、Rust 单元测试、密钥扫描。最新数值和限制见 `docs/ANDROID-SYNC-PREVIEW.md` 与任务证据目录。
- 已构建隔离 Windows debug/no-bundle 本地预览；主任务已复测启动/响应、WebView 的 exe 旁路径、正常关闭；首次 C 盘缓存偏离保留记录。预览库采用 exe 相对路径可搬移，用户绝对路径设置保持原样。全部原生交互与真实三端联调未完成。未使用真实资料、Provider 或 WebDAV 账户；Mac 实机尚未验证。
## 一、已定案的决策（不再重复询问）

| 项 | 决定 |
| --- | --- |
| 项目命名 | **脉络（Lumen）**，包名 `com.lumen.app`，仓库 `theincrediblewwz/lumen` |
| 技术栈 | **Tauri 2.x + React 18 + TypeScript + Vite**；主目标平台 macOS(arm64)，Windows 次之 |
| 仓库形态 | **公开**仓库（Actions 分钟数不限） |
| 构建节奏 | 按里程碑构建（M2/M4/M5/M7，约 4–6 次）；push 与 PR 只跑 Linux 检查 |
| 签名公证 | 一期不做，出 ad-hoc 构建（自用 + 极小范围分享） |
| 密钥管理 | 私密文件放 `.local/`（已 gitignore）+ `scripts/check_secrets.js` 扫描兜底 |
| 文件读写 | 全部走 Rust 侧 `std::fs`，**不暴露 fs 插件给前端**（权限面最小） |
| 节点结构 | **图存树显**：允许一个节点有多个父节点（交叉引用）；数据结构用图，默认呈现为树 |
| 单元测试 | **Vitest**（DESIGN §8 已定）；纯函数内核跑在 Node 环境，测试文件与源码同目录 `*.test.ts` |
| 坐标系约定 | 容器 transform = `translate3d(x,y,0) scale(zoom)`；`screen = world*zoom + (x,y)`。screen 指相对**画布容器左上角**，client 坐标须先减去容器 rect |
| 标题栏策略 | **native_mac**：macOS 用 `titleBarStyle=Overlay` 保留系统红绿灯 + 内容延伸；Windows/Linux `decorations=false` 自绘右侧窗口按钮。路径与「更改目录」收进标题栏菜单 |

## 二、已完成

| 事项 | 验证情况 |
| --- | --- |
| 设计文档 v0.2（含 §11 跨平台与发布策略、ADR-001~010） | — |
| 进度规划（M0–M7、任务看板、9 项风险） | — |
| MCP 环境：白名单加 `cargo`/`rustc`/`rustup`，超时 900s | `cargo 1.95.0` / `rustc 1.95.0` 实测通过 |
| 密钥防线：`.local/` + `.gitignore` + 扫描脚本 | **负向测试通过**：注入假 `sk-` 密钥被正确拦截（退出码 1） |
| 仓库骨架（前端 + `src-tauri` + CI + 文档） | `npm install` 成功；`npm run build` 成功 |
| **M1-1/M1-2** Tauri + Vite + React + TS 工程；命令层与 capability 最小权限 | `cargo check` 通过（Tauri 2.11.5 / dialog 2.7.3） |
| **M1-3** BoardRepository：数据模型、目录布局、原子写、id 路径穿越校验 | **6 项 Rust 单测全部通过** |
| **M1-4** 设置：存储根目录选择（系统目录选择器）+ 配置持久化 | 代码完成，待 GUI 验收 |
| **M1-5** 项目 / 白板 CRUD 与最小界面 | 代码完成，待 GUI 验收 |
| 首次推送至 GitHub | CI `#1` 状态 `completed / success` |
| **应用首次成功启动** | Vite 监听 5173 正常；Rust 编译通过；`lumen.exe` 已运行，无报错 |
| **测试基建：Vitest 接入** | `npm test` 跑通；`vitest.config.ts`（node 环境，`src/**/*.test.ts`）+ `test`/`test:watch` 脚本 |
| **M2-1** `CanvasEngine`：视口平移/缩放 + 屏幕↔世界坐标换算（纯函数内核 + 薄类封装） | **30 项 Vitest 单测全部通过**；`npm run typecheck` 通过；`check:secrets` 通过 |
| **UI 改版**：右键菜单替代底部固定表单 + 自定义现代化标题栏（native_mac） | `typecheck`/`npm test`(30)/`npm run build`/`cargo check` 全通过 |
| **UI 优化**：字体栈/字号/间距升级、屏蔽 WebView 原生右键菜单、白板主区改纯白 + 外壳灰层次 | `typecheck` 通过；用户实机确认（HMR 已热更） |
| **M2-2/M2-3** 白板画布 v1：节点卡片渲染 + 滚轮缩放/空白平移 + 右键新建/拖拽移动/双击编辑 + 防抖落盘 | `typecheck`/`npm test`(30)/`check:secrets` 通过；后台 sess-3 运行无报错，待用户实机验收手感 |
| **侧边栏收起 + 全屏模式** | 项目/白板栏各自可收起为竖条；F11/菜单进全屏、Esc/按钮退出（Tauri setFullscreen）。`typecheck` 通过，dev 已热更 |
| **M2-8** 命令栈：撤销/重做（新建/删除/改标题/拖拽移动） | 纯函数 history.ts + **9 项单测**（合计 39 passed）；Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y + 右键菜单；`build` 通过 |
| **UI 修整**：侧栏统一开关 + 画布工具栏 | 标题栏「脉络」旁三横线一键收起/展开整条侧栏（移除两条竖条 rail）；画布左上角悬浮工具栏 **＋新建节点 / 撤销 / 重做**，双击空白亦可新建 |
| **画布交互修复 + 热力光晕**：右键/删除可靠化、节点缩小发光、项目二次点击取消选中 | 右键菜单改 Portal 到 body 并 stopPropagation（修复点菜单被画布 pointer-capture 吞掉导致「右键新建/删除」时灵时不灵）；移除左上角「＋新建节点」按钮（回归右键/双击空白新建），仅保留撤销/重做；节点 ::before 热力光晕随 zoom 缩小而增强；再次点击已选项目=取消选中并收起白板栏 |
| **UI 视觉大改版**：液态玻璃主题 + 节点重设计 + Markdown 气泡卡 + 全局动画 | 新增 settings.ts(主题/玻璃通透度/模糊/动画，持久化)+SettingsPanel(菜单「设置…」进入)； 全应用 .glass-surface 毛玻璃(跨引擎一致，ADR-015)；节点改为「概括标题+完整问题」自适应高度(修复长标题截尾)； 点击节点弹 NodeBubble 玻璃气泡卡看完整问题+Markdown 文档列表；侧栏收起/节点创建/气泡/面板均加动画。build+test(39) 通过 |
| 玻璃可见化 + 动画补全精修 | 修复玻璃看不出效果：开玻璃时给整窗铺主题化环境光晕背景(--ambient-*)+画布对浮层微透，让 backdrop-filter 有内容可折射；侧栏改为常挂载 width/opacity 过渡(收起也有动画、更丝滑)；补全动画：白板栏滑入、列表项 hover 位移、按钮按压、三横线旋转、全屏/占位淡入、设置分区错落入场；结论：callstack/liquid-glass 是 React Native(原生 iOS Swift)库，本 Tauri/DOM 项目无法使用。build+test(39) 通过 |
| **项目/白板重命名**（rename_project / rename_board 命令 + 存储层） | **Rust 单测 8 项全过**（新增 rename 2 项）；同步改 index/project/board.json |
| **原生液态玻璃**（window-vibrancy，ADR-017/018） | Mac=Liquid Glass(macOS26+)/vibrancy fallback、Win=Mica/Acrylic、CSS native-glass、设置 原生/网页/关闭 三档；Windows 实机编译+启动无 panic（`700e5f2`）；Mac 观感待 Mac 上验 |
| **玻璃观感修正**：内容区实色化、外壳主题色半透明（`835382a`） | 修"整片米黄+焦点变色"：board-canvas 改回实色不透材质，titlebar/sidebar 主题色半透明+轻 backdrop-filter，浮层/node-card 提高不透明度 |
| **平台策略：Windows/Linux 纯实色、原生玻璃仅 Mac**（ADR-019，`solid_win`） | Cargo window-vibrancy 依赖只留 macOS target 并给 tauri 加 macos-private-api feature；`apply_native_material` 仅 `#[cfg(target_os="macos")]`；前端 `applySettings(s,platform)` 非 mac 时 native 退化 off、设置面板"原生"按钮禁用标"·仅Mac"。`cargo check`/`npm run build`/`check:secrets` 全过；Windows 实机 tauri:dev 启动无 panic（sess-5） |
| **M3 连线层 EdgeLayer**：贝塞尔连线+箭头+锚点吸附+有向无向+标签+级联删除+持久化+撤销 | 新增 `src/canvas/geometry.ts` 纯函数(borderPoint/edgeGeometry/boxContains) + **12 单测**(合计 **51 passed**)；BoardCanvas 历史栈改 Graph{nodes,edges}、锚点拖拽建连线、SVG 边层随世界层 transform、端点吸附边框、Delete 删选中连线/节点、右键切有向/无向+标签内联编辑、删节点级联清边；App onCanvasChange 落盘 edges。`typecheck`/`npm test`(51)/`npm run build`(47模块)/`check:secrets` 全过；dev sess-5 HMR 生效 |
| **外壳配色刷新**（ADR-021）：侧栏/顶栏更清新明亮 | `--bg-chrome` 冷灰 #f6f7f9→近白微青绿 #fbfdfc、`--bg-hover` 改强调色淡染、边框带绿浅色；三主题补 `--edge-color`/`--edge-label-bg` 连线配色。待用户看观感 |
| **修复 M3 编辑模式卡死三连 bug** | 编辑态无退出路径导致：锚点全灭/Delete 被拦/拖不出连线。改 showAnchors 为 `editingId!==n.id`、编辑区 onBlur 自动退出+保存、Esc 取消、加操作提示。typecheck/test(51)/build/check:secrets 全过 |
| **修复连线拉不出来** | 锚点拖拽改用 window 级监听 + graphRef，不再依赖会被卸载的锚点元素/指针捕获。typecheck/test(51)/build/secrets 全过 |
| **修复连线完全不可见（根因）** | 连线 SVG 原画在 0×0 世界层内，WebView2 不渲染零尺寸 SVG。改为铺满画布的全尺寸 SVG 覆盖层、屏幕坐标绘制、视口变化实时重算（ADR-022）。typecheck/test(51)/build/secrets 全过 |
| **连线锚点 4→1** | 四点拖出的线一样、冗余且误导，改为节点右侧单个连线手柄（实心墨绿+中心白点）。typecheck/test(51)/build/secrets 全过 |
| **连线样式设置**：曲线/直线/折线 | geometry.edgeGeometry 加 style 参数+5 单测(56 passed)、settings.edgeStyle 持久化、SettingsPanel 分段控件、切换即时重绘 |
| **修复曲线退化成直线** | 贝塞尔控制柄改为沿弦垂直方向弓出，任意摆位都有明显弧度 |
| **M2-6 悬停简介 Tooltip** | 悬停节点 400ms 浮出只读预览卡（标题+问题前 4 行+文档数） |
| **M2-7 节点内容面板 NodePanel** | 点击节点右侧停靠：编辑标题/问题、7 色标记、文档列表、二次确认删除；Esc 关闭 |
| **曲线弧形重画** | 单拱对称弧（拱顶抬起+二次转三次贝塞尔），更自然、拱高更收敛 |
| **精简右键菜单** | 节点右键去掉「编辑」（已由面板覆盖），右键即开面板、仅留「删除节点」 |
| **颜色标记联动** | 节点色驱动 选中框/outline/光晕/连线锚点 同色；左侧色条加粗 3→6px |
| **chrome 调清新明亮** | 侧栏/标题栏改薄荷白+顶部冷绿高光渐变，白板栏亮一档做纵深（仅 light，paper/dark 未动） |
| **M4 阅读内核（M4-1~8 全）** | markdown-it+KaTeX 引擎、公式两级保护、TOC 跳转、字号/主题/进度、编码探测、分批排版 |
| **M4 文档导入 + 独立阅读窗口** | NodePanel 导入/打开/移除 md；Tauri 独立窗口(reader-*) + 浏览器浮层回退 |
| **修复深色/纸感侧栏发白** | chrome-2/渐变变量泄漏到非浅色主题，已在 dark/paper 显式覆盖 |
| **文档预览方卡** | NodePanel 关联文档改缩略渲染方框（DocPreview），点开进阅读器 |
| **阅读器跟随主体主题+title** | 去掉阅读器独立主题，改用主体 token；窗口标题「X — 脉络 Lumen」(ADR-027) |
| **数学猜测渲染** | 设置开关；无分界符但明显是数学的片段自动识别渲染 |
| **公式定界符归一化** | \(…\)/\[…\] 自动转 $/$$，修复公式标红不渲染；猜测渲染默认开启(v2) |
| **已开阅读窗前置** | 再次点击文档时 unminimize+show+置顶+聚焦，把已开窗口抬到最前 |
| **PDF 式双页** | 左右两页铺满整屏、向下翻跨页(transform 切页)，无横向滚动 |
| **节点面板文档区独立滚动** | 标题/问题固定，关联文档区单独滚动，不再挤压文本框 |
| **双页=竖向分栏纸页** | 竖向滚动的一张张纸，中缝分左右两栏，左栏满→右栏→下一张(ADR-030) |
| **阅读模式=单页/双页** | 均连续；单页铺满整宽(不居中收窄)，双页=真 PDF 双页连续(ADR-031) |
| **双页不截断公式** | 块不拆分,装不下整块换页留白;目录可收起 |
| **下标误判修复** | _TS_/snake_case 不再当公式标红，x_1/a_{ij} 仍渲染 |
| **双页放大不溢出+可调页面大小** | 显示宽==测量宽;默认按宽铺满,页面大小可调,间距收紧(ADR-032) |
| **M5 AI 地基**（provider/aiSettings/boardContext + 单测） | OpenAI 兼容请求构造 + SSE 解析 + outline 上下文；typecheck/126 测试/secrets 净 |
| **M5-1/M5-2 AI 对话窗 + 流式** | Rust ai_chat_stream(reqwest 流式)+ai_cancel;FAB+独立窗(?ai=1)+浮层回退;回答复用 M4 渲染(ADR-034) |
| **M5-3 白板工具调用** | AI 可主动查白板结构/节点文档/检索(agentic function calling,4 工具);"正在查阅"提示(ADR-035) |
| **M5-6 节点引用回链** | AI 回答里 [[node:id]] 显示为节点标题胶囊(不再乱码),点击跳白板并居中闪烁高亮(ADR-036) |
| **修 AI 回答表格/加粗乱码（真落盘）** | AiChat guessMath 真正置 false(此前一次提交因 /tmp 被 rf 覆盖未生效,已回读线上第 80 行确认=false);AI 输出规范 md 不需猜公式,表格/加粗/引用胶囊恢复正常(ADR-037) |
| **M5 对话历史持久化** | 每块白板对话长期存 `<root>/<project>/<board>/chats.json`(退出不丢),Rust chats_read/chats_write + api.chatsRead/chatsWrite + chatStore.ts(多会话结构);AiChat 打开自动续接最近会话,＋新对话/🕘历史面板切换;浏览器回退 localStorage;chatStore.test.ts 8 测试(ADR-038) |
| **M5-4 上下文预算/历史压缩** | budget.ts:token 估算+单条超长硬截断+按预算保留最新历史,挤出的最旧历史压成一条 system 摘要保持连贯;system 提示词与本轮问题恒保留;设置加"上下文预算"滑杆(2k-32k);budget.test.ts 11 测试(ADR-039) |
| **M5-7 API Key 加密+隐私** | 密钥不明文落盘:Tauri 走 OS 原生凭据库(Keychain/凭据管理器/Secret Service,keyring crate),localStorage 只存非敏感字段;secret_set/get/delete/has 命令+api;aiSettings 异步载入/保存密钥,旧明文自动迁移清除;浏览器回退 localStorage;隐私开关 shareBoard 沿用;cargo check✓/aiSettings.test 扩至 6 例(ADR-040) |
| **O-4 系统打开 PDF** | open_doc_external(Win/mac/linux)+api.docOpenExternal |
| **目录/块级公式渲染** | TOC 标题公式(TocItem.html)与多行 $$ 块修复(不再变红) |
| **文档预览卡放大** | 去掉节点标题的另建预览框；关联文档预览卡单列、字号加大到可读 |
| **阅读窗自绘标题栏** | 阅读窗去系统装饰，自绘可拖拽标题栏(Win三键/mac红绿灯位) |
| **设置滚动修复** | 头部固定不随滚动消失 + 圆角自定义滚动条 |
| **阅读体验** | 连续滚动/双页(无缝+页码+翻页)、全屏 |
| **修节点面板定位两 bug（ADR-041，发 v0.1.5）** | 用户报：① 展开「项目/白板」侧栏时节点面板被挤出可视区；② 按住面板标题栏起拖时面板突然下移一截。根因是**坐标系串味**——面板是 `.board-canvas` 内的 `position:absolute`，却把 `getBoundingClientRect()` 的**视口坐标**写进 `style.left/top`：侧栏展开使画布左边界右移 224/448px，面板随容器被推出屏幕；画布上方还有 44px 标题栏，每次起拖重新测量都会再叠加一次偏移，于是每拖一次下移 44px。改：浮动态 `.node-panel.is-floating` 用 `position:fixed`，测量与写入口径统一为视口；首次测量即 `clamp`；监听 `resize` 重新夹紧；`.np-head` 提层盖住顶边 `np-resize-n` 拉伸条（防误触发「从顶边缩小」）；四角手柄 `z-index:7` 保留拉伸；新增双击标题栏复位。验证：tsc EXIT=0 / vitest **221 passed(15 files)** / vite build ✓ / **cargo check ✓(lumen v0.1.5)** / check:secrets 净。**待用户实机验收** |
| **修 macOS 拖 .md 到节点失灵（ADR-042；Windows 核对后确认本来就是对的，未改）** | 用户报「Mac 端没有『拖 Markdown 到节点/面板导入』的功能」。根因不在前端逻辑，而在**原生拖放坐标的跨平台口径不一致**：wry 的 Windows 后端走 `ScreenToClient` 上报**物理像素**（webview2/drag_drop.rs:167,184），macOS 后端用 NSPoint/NSRect 算 `(x, frame.height - y)` 上报**逻辑点**（wkwebview/drag_drop.rs:42）；两边到 `tauri-runtime-wry/lib.rs:4872` 都被原样包成 `PhysicalPosition` 且不缩放，契约却声明为物理像素（tauri-runtime/window.rs:103）。旧代码一律 `/ devicePixelRatio`，于是 Retina(dpr=2) 上坐标被砍半、命中测试全部落空 → 症状正是「Mac 没反应、Windows 正常」。改：新增纯逻辑 `src/canvas/dropPoint.ts`（按平台选口径 + 越界时自动切另一口径兜底）+ **11 单测**；`BoardCanvas.hitNodeAtPhysical` 改用它。顺带支持**拖到「问题节点面板」上**= 导入到面板当前展示的节点（面板 `position:fixed` 浮在最上层，命中判定时先判面板再判画布节点）。验证：tsc ✓ / vitest **232 passed(16 files)** / vite build ✓ / cargo check ✓ / 密钥扫描净。**待 Mac 实机验收落点精度** |
| **阅读器目录栏可拖动调宽（ADR-043）** | 用户报目录条目文字被省略号截断、只有悬停才看得到全貌，而宽度写死 232px。改：`ReaderPrefs` 增 `tocWidth`（180–640px，`clampToc` 夹紧，非法值回退默认）；在目录与正文之间插入 8px 拖拽把手（**同级 flex 项**，不做成目录内的绝对定位子元素——目录是 `overflow-y:auto` 的滚动容器，后者会随内容滚动并被裁切）；pointer 事件 + `setPointerCapture`，拖动中只跟手更新本地 state、**松手才写 prefs**；键盘 `←/→` 微调（Shift 加速）、`Home` 或双击复位；双页模式下把 `tocWidth` 并入重分页依赖 |
| **Markdown 表格不渲染（ADR-044）** | 用户报导出的规范表格在软件里「压根没渲染」。两个独立成因：① **guessMath 吃掉分隔行**（主因，导入文档默认开启）——`looksLikeMath` 的绝对值规则 `/\|[^\|]+\|/` 命中 `|---|---|`，被包成 `$|---|---|$` 后整表降级成段落（ADR-037 只在 AI 回答里绕开 guessMath，导入文档仍中招）；② 形近/不可见字符（零宽空格 U+200B、形近竖线 U+2223/U+2502/U+FF5C、形近横线 U+2212 等）。改：新增 `normalizeTablePipes()`（始终执行，跳过代码围栏/行内代码，形近横线只在分隔行里换），guessMath 加表格分支（分隔行原样放过、数据行按单元格猜测）；顺带修「单元格里的竖线导致整格内容被丢弃」——按表头列数把多余单元格并回末格并转义成 `\|`。新增 `src/reader/table.test.ts`（14 用例） |
| **发 v0.1.7（Release 已 Publish）** | 提交 `0264256`(fix + 11 单测 + 文档) → `d79ed2e`(bump 0.1.6) → `3d4577d`(Release 工作流) → `fc1ed57`(bump 0.1.7 + 发版自检步骤)。tag `v0.1.7` 触发 Release 工作流 run `34300100599`（macOS 4m32s ✓ / Windows 8m24s ✓，两 job 全绿）。产物：dmg 5.31MB / zip 5.24MB / NSIS 4.03MB / MSI 5.33MB / app.tar.gz 5.24MB，**已 Publish** → https://github.com/theincrediblewwz/lumen/releases/tag/v0.1.7 。注：v0.1.6 那版只发到内部验证、tag 已删除，正式对外版本直接跳到 0.1.7 |
| **发 v0.1.8（Release 已 Publish）** | 提交 `2ba04c6`（目录栏拖宽 + 表格渲染修复 + ADR-043/044）→ `ef9a798`（bump 0.1.8 + 修回被版本脚本写坏的 package-lock.json）。tag `v0.1.8` 触发 Release run `34303061035`：mac 4m30s / win 8m39s，**两个 job 的产物都传成功了**；mac job 末尾的「校验 Release 产物」步骤因 `gh api --jq` 表达式用双引号、jq 收到少了引号的 `.tag_name==v0.1.8` 而报 invalid token 标红，**不影响产物**（该步骤已修）。5 个产物齐全，已 Publish → https://github.com/theincrediblewwz/lumen/releases/tag/v0.1.8 |
| **发 v0.1.5（Release 已 Publish）** | 提交 `5cf4769`(fix) + `59cc847`(chore: bump 0.1.5)；tag `v0.1.5` 推送触发 Release 工作流（run `34237288809`：macOS 4m59s ✓ / Windows 6m52s ✓）；产物 dmg 5.32MB / zip 5.24MB / NSIS 4.04MB / MSI 5.34MB / app.tar.gz 5.24MB；**Release 已 Publish 并置为 Latest** → https://github.com/theincrediblewwz/lumen/releases/tag/v0.1.5 。同批 CI(`34237267520`) 双 job 全绿：Rust 单测 1m5s ✓ / 类型检查·密钥扫描 23s ✓ |

## 三、进行中

### M6 打磨阶段（P1 全清，P2 进行）
- **M6-1~M6-4 完成**：三主题统一 / 动效对齐 DESIGN §4.3 / prefers-reduced-motion / 树状自动布局。
- **M6-5** PDF 点击 = 调系统默认程序打开（决策⑳），视为完成。
- **M6-6 全局搜索 完成并推送（`82e90fe`）**：Rust `search_all` 跨白板全文检索 + 前端 `GlobalSearch`（Ctrl/Cmd+K 弹窗、防抖 live search、键盘导航、命中高亮、点击跳转白板高亮）。
- **M6-7 导出 md/HTML/PNG/SVG 完成并推送（`c2a4dd4`）**：
  - 纯函数 `src/canvas/boardExport.ts`（`buildForest` 图→森林；`exportMarkdown` 保留父子层级；`exportHtml` 独立内联样式；`exportSvg` 按坐标画卡片+连线+箭头）+ 11 测试。
  - Rust `export_text` / `export_binary`（写入白板 `exports/` 目录，`safe_export_name` 限 .md/.html/.svg/.png，自写 base64 解码无新依赖）。
  - 前端 `api.exportText/exportBinary` + App 应用菜单「导出 · md/HTML/SVG/PNG」；PNG 由 SVG 经 Image→canvas→toDataURL 栅格化（2x）。
- **M6-8 快照与恢复 完成（本轮，待提交）**：
  - Rust `storage.rs` 加快照层：`snapshots_dir`（白板 `.snapshots/`）、`snapshot_board`（打开前存 `board.<ts>.json`，与最近一份去重、保留最近 20 份 `prune_snapshots`）、`list_snapshots`（倒序+节点/连线数+字节数+auto_backup 标记）、`restore_snapshot`（恢复前先存「恢复前保险」快照再覆盖，纠正归属）、`delete_snapshot`、`safe_snapshot_name` 防穿越；+ Rust 单测 `snapshot_create_list_restore_and_prune`（cargo test **12 passed**）。
  - commands.rs 加 `snapshot_list/create/restore/delete`，lib.rs 注册。
  - 前端 `api.snapshotList/Create/Restore/Delete` + `SnapshotMeta` 类型；新建 `src/components/SnapshotPanel.tsx`（列出历史版本、存快照、恢复、删除，「恢复前保险」徽标）；App 打开白板时自动 `snapshotCreate`、应用菜单加「快照与恢复…」、渲染面板；styles.css 加 `.snap-*` 样式（复用 `.gs-overlay/.gs-panel`）。
  - 验证：tsc EXIT=0、vitest **198 passed(14 files)**、vite build EXIT=0、cargo test **12 passed**。
- **M6-9 快捷键与可访问性 完成（本轮，待提交）**：
  - 纯逻辑 `src/canvas/shortcuts.ts`：平台感知 combo 体系（`mod`=⌘/Ctrl）、`parseCombo/matchCombo/matchShortcut/formatCombo/formatShortcut`、`isEditableTarget`、`isMac`（可注入 platform）、`SHORTCUTS` 定义表（全局/视图/画布/节点四组）+ `shortcuts.test.ts` **23 passed**。
  - 新建 `src/components/ShortcutsHelp.tsx`：Shift+/（?）打开的帮助面板，按组列出全部快捷键，平台感知显示 ⌘/Ctrl（`role=dialog aria-modal`，双栏布局）。
  - App.tsx：全局 keydown 改用 shortcuts 模块（全屏 F11 / 搜索 mod+K / 帮助 ? / Esc 退全屏），加 `helpOpen` state、菜单「快捷键帮助 ?」、渲染 `<ShortcutsHelp>`。
  - BoardCanvas.tsx：keydown 集中匹配，新增 视图缩放（mod+= / mod+- 以视口中心为锚）、mod+0 重置 100%、Shift+1 适配全部内容（`fitAll`）、N 视图中心新建节点、方向键微移选中节点（Shift 步长 20/普通 2，进历史可撤销）、Esc 取消选中；工具栏加 `role=toolbar`+aria-label、缩放（−/百分比/＋）与适配按钮。
  - styles.css：`.tb-zoom`（等宽百分比）与 `.sc-*` 帮助面板样式（主题感知、窄屏单栏）。
  - 验证：tsc EXIT=0、vitest **221 passed(15 files)**、vite build EXIT=0。
- **M6 打磨阶段全部完成**（M6-1~M6-9）。
- **M7-3 用户文档 完成并推送（`2d9e371`）**：`docs/USER_GUIDE.md` + `README.md` 全量刷新。
- **M7-6 CI + M7-1 打包配置 + M7-4 验收清单 + M7-5 性能基线 完成（本轮，待提交）**：
  - **M7-6**：`.github/workflows/ci.yml` 补 `npm test` + `npm run build` 步骤，新增 `rust-test` job（Linux 装 webkit2gtk/gtk 依赖 + `cargo test`）。release.yml 已存在（tag `v*` 触发 mac arm64 + win 构建，tauri-action）。
  - **M7-1 打包配置**：`src-tauri/tauri.conf.json` bundle 段补全 icon 列表、publisher、short/longDescription、copyright、NSIS `installMode=currentUser`、macOS `minimumSystemVersion=11.0`；`cargo check` EXIT=0 通过。图标齐全（icons/ 下 icns/ico/png 全在）。
  - **M7-4**：新建 `docs/ACCEPTANCE.md`——DESIGN §3 FR-1~9 逐条映射状态（✅自动化覆盖 / 🟩需实机 / ⏳待实机 / ➖本期不做），汇总自动化覆盖与需实机项。
  - **M7-5**：新建 `docs/PERF.md`——前端产物体积已实测（dist ~1.79MB，主 JS ~650KB/CSS ~90KB/KaTeX 字体 ~0.5MB）；画布 FPS、阅读首屏、安装包体积、启动时间列方法+目标待实机回填。
- **M7-1 Windows 打包 成功（本轮，本机实测）**：`npm run tauri:build` 通过——release 编译约 1m45s，产出 **NSIS `Lumen_0.1.0_x64-setup.exe` 4.26 MB**（<10MB 目标达标）+ MSI 5.65 MB + lumen.exe 14.0 MB；体积已回填 `docs/PERF.md`。产物在 `src-tauri/target/release/bundle/`（target/ 已 gitignore，不入库）。顺手清理了仓库里遗留的未跟踪临时脚本（`_acl*.js`、`gen_sample.mjs`）。
- **M7-1 全平台打包完成 + Release `v0.1.0` 已发布（本轮）**：GitHub Actions release 工作流 `34195641889` SUCCESS（win + mac aarch64 双 job 全绿），draft release 已由用户手动 Publish。产物体积实测（已回填 `docs/PERF.md`）：
  - macOS arm64 `Lumen_0.1.0_aarch64.dmg` **5.38 MB**（<15MB 达标）+ `Lumen_aarch64.app.tar.gz` 5.30 MB（更新包）；
  - Windows `Lumen_0.1.0_x64-setup.exe`（NSIS）**4.04 MB** + `Lumen_0.1.0_x64_en-US.msi` **5.34 MB**（CI 构建，与本机略有差异，均达标）。
  - 一期 ad-hoc 未签名，macOS 首次打开需右键「打开」绕过 Gatekeeper。**M7-1 🟢 完成。**
- **新功能：OS 文件拖放到节点导入（`6007aa5`，本轮）**：从桌面/资源管理器拖 `.md`/`.markdown` 到白板某节点上，松手即 `docImport` 到该白板 `docs/` 并 `attachDocs` 挂到该节点（按 path 去重）。用 Tauri v2 原生 `onDragDropEvent`（拿真实绝对路径 + 物理坐标）→ dpr 换算 → `toWorld` → `boxContains` 命中；拖动时高亮目标节点（`.is-drop-target`）+ 底部「松开嵌入」提示条，导入中显示「正在导入文档…」；非 md 过滤提示。改 `BoardCanvas.tsx`/`NodeCard.tsx`/`styles.css`，`typecheck` EXIT=0，sess-11 HMR 生效，**待用户实机验收落点精度**。
- **M7 剩余**：M7-2 自动更新(P2，未做)；ACCEPTANCE/PERF 里标 ⏳ 的实机走查项（重启一致性、FPS 压测、阅读首屏、IME、AI 实调、启动计时）。
- 应用以后台会话 `sess-11` 运行中。

### M5（已完成，等实机验收）
- **M5 AI 对话：M5-1~M5-7 全部完成并推送**。当前等用户实机验收。
- 应用以后台会话 `sess-11`（`powershell -NoProfile -Command "npm run tauri:dev"`）运行中，`lumen.exe` 在用户桌面（此前会话因 /tmp 脚本跨会话清空 + 软件被用户关闭而中断，已重建 MCP 客户端并重启）。
- **等用户实机验收 M5**：
  - M5-7 密钥加密：设置里填 Key 保存 → 重开应用不用重填即可对话；`chats.json`/应用配置中不含明文 Key。
  - M5-4 上下文预算：调低「上下文预算」滑杆后连续多轮长对话，不报超长错且 AI 记得早前内容。
  - 复验：表格/加粗正常渲染、🕘历史面板切换会话、＋新对话、[[node]] 引用胶囊点击跳转高亮。
- **早期里程碑仍挂验收（非阻塞）**：M2-2/2-3 画布手感、M3 连线交互、外壳配色。


## 四、等待用户执行

| 事项 | 命令 | 说明 |
| --- | --- | --- |
| **验收：目录栏拖动调宽** | 打开任意文档 → 鼠标移到目录右边缘出现 `col-resize` 光标 → 左右拖动 → 关掉再开，宽度应记住；双击把手或按 `Home` 复位 | 拖宽后长标题应能完整显示；建议顺手试试键盘 `←/→` |
| **验收：表格渲染** | 打开含表格的文档（尤其是从 PDF/网页复制来的、或 AI 生成的），表格应正常渲染，不再是一整段 `\|` 竖线文本 | 若还有不渲染的表格，把那段 md 原文发我，我按原文补用例 |
| （可选）实机验收 M1 | 应用若仍在运行，直接操作：选目录 → 建项目 → 建白板 | 有问题告诉我，我来改 |
| （可选）本地跑单测 | `npm test` | 验证 CanvasEngine 换算内核（30 用例） |
| **Mac 实机验收：拖 .md 导入** | 从访达拖一个 .md 到节点上（应高亮并显示「松开鼠标，把文档嵌入该节点」）→ 松手导入；再试拖到右侧「问题节点面板」上，应导入到面板当前节点 | 需 Mac 构建：**v0.1.7 产物**（https://github.com/theincrediblewwz/lumen/releases/tag/v0.1.7 里的 `Lumen_0.1.7_aarch64.zip`）或 `npm run tauri:dev`；**验证前务必先关掉 DevTools**，开着控制台会让 macOS 的 `onDragDropEvent` 坐标失真 |
| **实机验收 v0.1.5 面板定位** | 开白板 → 点节点出面板 → 展开/收起侧栏，面板应纹丝不动 → 拖标题栏，起拖不再下跳 → 双击标题栏可复位 | 装 v0.1.5 或 `npm run tauri:dev` |

> 注：推送等我已能自行完成（凭据已缓存，且走 ghproxy 镜像），不再需要用户代劳。

## 五、下一步（接下来我做的）

**M5 · AI 对话已全部完成**（决策：OpenAI 兼容优先 / PDF 调系统程序）。分解（全 ✅）：
1. ✅ M5 地基：Provider 纯逻辑层（OpenAI 兼容请求体 + SSE 流解析，单测）+ AI 设置持久化 + Rust `open_external`（O-4）
2. ✅ M5-1 悬浮 FAB + 独立 AI 对话窗口（绑定当前白板）
3. ✅ M5-2 网络传输走 Rust 命令 `ai_chat_stream`（reqwest 流式 + 事件回传，守"前端零网络"边界）+ 可中断
4. ✅ M5-3 白板工具：read_board_outline / list_nodes / read_node_doc / search_board
5. ✅ M5-4 token 预算 + 超长截断 + 最旧历史压缩（budget.ts，11 测试）
6. ✅ M5-5 回答渲染复用 M4 管线（含修 guessMath 乱码）；M5-6 引用回链 [[node:xx]]；M5-7 Key 加密(OS 凭据库 keyring)+隐私开关
7. ✅ 附加：对话历史长期持久化到白板 chats.json（退出不丢，多会话）

**下一步**：M5 全部完成，待用户实机验收后可收尾进入下一里程碑（M6）。验收基线：tsc EXIT=0 / vitest 177 passed(12) / cargo check ✓ / vite build ✓ / secrets 净。


## 六、阻塞项

- 无。**但 M2-2 起涉及视觉与交互，我在无 GUI 的沙箱里无法看效果**，需要你跑 `npm run tauri:dev` 后反馈（截图或描述）。M2-1 为纯逻辑，已用单测证明。

## 七、待定问题

| ID | 问题 | 何时需要定 |
| --- | --- | --- |
| ~~O-5~~ | ~~结构自由度~~ | ✅ **已定：图存树显**——允许一个节点有多个父节点（交叉引用），数据结构用图，默认呈现为树 |
| ~~O-3~~ | ~~AI 供应商与鉴权方式~~ | ✅ **已定：OpenAI 兼容优先**（baseURL + API Key，可接官方或任意兼容网关）；Provider 层预留 Anthropic/Ollama 扩展位 |
| ~~O-4~~ | ~~「点击 PDF」的确切语义~~ | ✅ **已定：调系统默认程序打开**（不在应用内嵌 pdf.js；经 Rust `open_external` 命令） |
| O-6 | 是否支持直接导入 ChatGPT 导出 JSON | M6 后 |

## 八、踩过的坑（避免重犯）

| 坑 | 说明 |
| --- | --- |
| **不要替用户判断「可能会失败」** | `git push` 我原以为会卡在浏览器鉴权而交给了用户，实际凭据已缓存、直接就成功了。**先自己试，失败了再交给人** |
| **Vite 端口 EACCES** | Tauri 模板默认的 1420/1421 在部分 Windows 上被 Hyper-V/WSL 动态端口保留段排除，Node 报 `EACCES`（不是 `EADDRINUSE`，别按「端口被占用」去查）。已改用 5173/5174 |
| Tauri 构建脚本需要图标 | 即使只是 `cargo check`，build script 也要求 `src-tauri/icons/icon.ico` 存在。须先 `npm run tauri -- icon <源图>` 生成；源图可用 `node scripts/make_icon.js` 生成 |
| `"type": "module"` | 仓库内 `.js` 脚本必须写 ESM；用 `require` 会静默失败——曾因此把临时文件误提交 |
| TS6310 | `composite` 项目不可设 `noEmit`；已改为单一 tsconfig + `@types/node` |
| MCP 无法直接 spawn npm | 本机 npm 是 `npm.ps1`，须经 `powershell -File` 包装；MCP 里用 `powershell -NoProfile -Command npm ...` 可跑通 |
| MCP 配置改动不生效 | 只换隧道不重启 `server.mjs` 时，`config.json` 改动不会重新读取 |
| MCP `apply_patch` 对 JSON 上下文不稳 | 给 `package.json` 打小补丁时报「patched」却未生效（同尺寸）；改用 `write_file` 全量覆盖更可靠 |
| **在 Windows 上跑出 GUI 不代表平台错了** | Tauri 用系统 WebView（Win=WebView2 / mac=WKWebView），同一套 React 代码在开发机（本机是 Windows，故产物为 `lumen.exe`）即可调试；「主目标 macOS」指最终发布用 mac 构建。macOS 的 `.app`/`.dmg` 必须在 mac 或 CI mac runner 上 `tauri build` |
| **自定义标题栏控件必须退出拖拽区** | 整条 titlebar 设 `-webkit-app-region: drag` 后，内部按钮要加 `no-drag`，否则点击被窗口拖拽吞掉 |
| **Tauri 原生拖放坐标：macOS 报逻辑点、Windows 报物理像素** | `tauri://drag-drop` 的 `payload.position` 契约写的是 `PhysicalPosition`，但 wry 的 macOS 后端（wkwebview/drag_drop.rs:42，用 NSPoint/NSRect 按「点」计算）给的其实是**逻辑点**，Windows 后端（webview2/drag_drop.rs:167,184，`ScreenToClient` 之后）给的才是物理像素 —— 而 tauri-runtime-wry 一律原样透传、不做缩放。于是「统一除以 devicePixelRatio」在 Windows 正确、在 Retina Mac 上把坐标砍半，表现为拖放**完全没反应**（不是「落点偏一点」，是整块失灵，很容易被误判成「某个平台没实现这个功能」）。**凡是按平台分叉的坐标换算，都要抽成纯函数并配单测**；升级 tauri/wry 后若上游修正了这个不一致，单测会立刻报警（ADR-042） |
| **release 在 draft 状态下 `html_url` 是 `untagged-xxxx`，不是「没挂到 tag」** | v0.1.6/v0.1.7 排查踩的大坑：draft release 的 `html_url` 一律是 `/releases/tag/untagged-<hash>`，`GET /releases/tags/<tag>` 返回 404，`gh release view/delete <tag>` 也报 "no matches found"。曾据此误判为「tauri-action 产出悬空 release」，为此加了预建 draft 步骤、删 tag 重建，全都白做。**真相：这是 draft 的正常表现，一 Publish（`PATCH .../releases/<id>` 置 `draft=false`）`html_url` 立刻变回 `/releases/tag/<tag>`，按 tag 查也恢复正常**。所以排查时先把 draft 发布了再看，别在 draft 阶段下结论 |
| **CI 里建 release：别用 `gh release create`，直接打 REST** | 本机 gh 2.92.0 的 `release create <tag>` 在该 tag 尚无 release 时报 "no matches found for `<tag>`"（带 `--verify-tag` 时同样报错），而在已有同名 release 时反而能建成第二个（于是出现重复 release）。可靠写法：`gh api -X POST /repos/<o>/<r>/releases --input <json>`，再按 **id** 上传产物 `gh api -X POST https://uploads.github.com/repos/<o>/<r>/releases/<id>/assets?name=<文件名> -H "Content-Type: application/octet-stream" --input <文件>`，最后 `PATCH` 置 `draft=false` 发布。注意 `gh api` 要写完整 URL，`--repo` 不被 `api` 子命令接受 |
| **Windows runner 的默认 shell 是 PowerShell** | 在 `runs-on: windows-latest` 的 job 里写 `run: |` 的 bash 脚本会直接 `ParserError: Missing '(' after 'if'`（日志里能看到 `pwsh.EXE -command`）。凡是要跑 bash 的步骤，都得显式加 `shell: bash`（macOS/Ubuntu 默认就是 bash，加了也无害） |
| **本机 `gh` 认不出仓库（git remote 是 ghproxy 镜像）** | remote 指向 `https://ghproxy.net/https://github.com/...`，gh 报「none of the git remotes configured for this repository point to a known GitHub host」。应对：除 `gh api` 外的子命令都加 `gh --repo theincrediblewwz/lumen ...`；**`gh api` 不支持 `--repo`**，必须写完整 URL：`gh api https://api.github.com/repos/theincrediblewwz/lumen/...` |
| **CI 里 `gh api --jq` 的表达式必须用单引号** | 写成 `--jq ".[] | select(.tag_name==\"${TAG}\") | .id"` 时，里面的 `\"` 会被 YAML→bash 逐层吃掉，jq 实际收到 `.tag_name==v0.1.8`（少了引号）→ `invalid token`，v0.1.8 发版因此被标红。正确写法：jq 表达式一律用**单引号**包（`--jq '.[] | "\(.id) \(.tag_name)"'`），需要按变量过滤就交给 `awk -v t="$TAG" '$2==t { print $1; exit }'`。另外，**自检类步骤不要 `exit 1`**——产物已经传出去了，为一个提示把整个 Release 标红不划算 |
| **read_file 的返回带首行说明，写回前必须去掉** | MCP `read_file` 的返回以 `--- <路径> --- (N lines)` 开头。拿它改两笔再 `write_file` 写回，会把这行一并写进文件；YAML 里 `---` 是文档分隔符，文件当场变成非法 YAML（PyYAML 报 expected '<document start>'）。脚本里读进来先做 `while lines and lines[0].startswith('--- '): lines.pop(0)`，写完再用 PyYAML 验一遍 |
| **版本 bump 脚本会悄悄改坏文件** | 给 package-lock.json 改版本号时，匹配串里含了行尾逗号、替换串却没写回去，文件从 v0.1.6 起就是**非法 JSON**（依赖树实际没被锁定，而 npm 遇到坏 lock 会退化成按 package.json 重新解析，所以 CI 一直没报错）。教训：bump 脚本改完必须 `JSON.parse` 校验；替换串里不要丢掉匹配串捕获之外的字符 |
| **「猜测渲染」类启发式必须先排除结构性语法** | guessMath 把「看起来像数学」的裸片段包成 `$…$`，但 GFM 表格分隔行 `|---|---|` 会命中它的绝对值/范数规则 → 整张表降级成段落，表现为「功能没有实现」而非「渲染偏差」，极易误判。凡是这类**事后启发式**，都要先把结构性语法（表格分隔行、代码围栏、行内代码、已有公式区）排除在外；同理，启发式输出若含转义字符（如合并单元格产生的 `\|`），就不要再喂给 KaTeX，否则会标红报错。已固化为 `src/reader/table.test.ts` |
| **复制粘贴带来的形近/不可见字符** | 从 PDF、网页、部分 AI 输出复制的 Markdown 常混入零宽空格 U+200B（「阶段」变「阶<ZWSP>段」，影响搜索/复制/断行）、形近竖线 U+2223/U+2502/U+FF5C、形近横线 U+2212/U+2013/U+2500。markdown-it 只认 ASCII `|` 与 `-`，用了它们表格就整块失效。处理原则：**不可见字符与形近竖线可全局替换（正文里没有正当用途），形近横线只在分隔行里替换**（否则会误伤正文的减号/破折号）；代码围栏与行内代码一律跳过 |
| **浮动面板的坐标系必须和定位方式对齐** | `getBoundingClientRect()` 给的是**视口坐标**，`position:absolute` 的 `left/top` 却是**容器坐标**。给画布内的浮动面板写坐标前，要么改 `position:fixed`（推荐），要么手动减去容器 rect。混用的症状：容器尺寸一变元素就漂移，且每次重新测量都会再叠加一次偏移（表现为「每次拖动都往下跳一截」）。改 `fixed` 前务必确认祖先链上没有 transform/filter/backdrop-filter/contain——否则 fixed 会被该祖先重新锚定，bug 原样复发（ADR-041） |
