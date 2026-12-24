# 随手记 0.6.0 · Android 复测

2026-12-24，Android 15 隔离模拟器。使用正式签名的离线构建，包名 ink.pocket.notes，versionCode 6。延续 [0.5 的清单、备份与扫码验证](QA-0.5.md)。

## 交互与内容

- 0.5.0 原地覆盖到 0.6.0。对比有 24 块白板、116 条记录和一张共享图片的 ZIP，notes.json 和图片条目的 SHA-256 分别相同。测试数据不含用户资料。
- 列表长文全文显示，白板图片保持比例，点按打开全屏。进入第二层「春天的照片」并滚动，退出、结束进程后重新启动，整屏可见控件边界完全一致。第 17 天一项在 1325 至 1506 px。
- 320 dp 宽、130% 字号复测。日期拆为月日和年星期两行，时间与其同高，清单文字平衡换行。编辑提醒时打开键盘，保存和删除仍可见。提醒标记移到对应清单行下方，两种视图都能直接改时间。
- 1080 × 2340，440 dpi。预热后 adb 连续左右滑动 12 轮，再切换列表与白板 12 轮。按 dumpsys gfxinfo 的 Janky frames 统计，切换前一版 106/607，本版 6/653，P95 从 48 ms 降到 27 ms。左右滑动本版 26/596，P95 19 ms。仅在切换动效期间使用合成图层。数据为该模拟器单轮观察，实机高刷与厂商桌面遮罩另验。

## 提醒

- 首次保存请求通知权限。拒绝后事件保留、可从应用进入系统设置。开启通知和准点提醒后，Android 显示对应排期。默认使用普通闹钟作为无准点权限时的后备。
- 应用退到后台、测试进程结束后，生日通知按时出现，点开显示明年同日。一次性清单行通知点开原清单，触发后无下次闹钟。对照 AlarmManager，勾选时撤销、取消勾选后恢复。记录移入回收站后撤销，恢复时重新排期。删除提醒后原记录保留。所有测试事件均已清除。
- 本机日历规则覆盖一次、每天、每周、每年、闰日、跨时区、夏令时及错过周期。接收系统重启、改时、时区变更、准点授权和应用更新后重新排期。未做实体手机重启、长时间休眠或厂商后台管理实测。系统强行停止应用会影响提醒，需再打开应用。

## 工程检查与互通范围

- Release 组装、31 项测试、Release Lint 通过。Lint 有 34 项警告，涉及原生视图构造、绘制分配、无障碍和 API 使用等，未屏蔽警告。
- 在隔离接收端样例分别以 lan、tailscale 运行 Android 测试，各 31 项通过，包含真实 Kotlin 与 Rust 回环。此处只验证协议和载荷，未接入实体 Tailscale 网络或 macOS。没有改动或发布桌面程序。
- Mac 0.4.48 选局域网可用旧协议。原生清单与 Tailscale 收件需要 Mac 增加相应能力，详见 [开发交接](MAC-HANDOFF-0.5.md)。移动端到 Mac 仍是主动发送。提醒不进入导出备份或同步负载。

实现依据见 [Android 定时与闹钟](https://developer.android.com/develop/background-work/services/alarms/schedule)、[通知授权](https://developer.android.com/develop/ui/views/notifications/notification-permission)、[自适应图标](https://developer.android.com/develop/ui/compose/system/icon_design_adaptive) 和 [Tailscale 地址](https://tailscale.com/docs/concepts/tailscale-ip-addresses)。
