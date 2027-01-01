# 脉络（Lumen）

> **本地优先的极简白板，把 AI 辅助学习的过程结构化为「问题树」。**
> 每个节点是一个你问过的问题，每条连线是一次思维的延伸，每篇文档是一次 AI 回答的原文。

## 当前源码

| 应用 | 版本 | 入口 |
| --- | --- | --- |
| Lumen · Mac | 0.4.63 | main 根目录的 [界面](./src/) 和 [桌面后端](./src-tauri/) |
| 原生随手记 · Android | 0.11.2 | 用 Android Studio 打开 [pocket-android](./pocket-android/) |
| 随手记快传 · 浏览器与服务 | 0.2.0 | [Cloudflare Workers + D1 部署与使用](./lumen-cloud/) |
| Windows · 快传接收器 | 0.2.0 | [下载 x64 / ARM64](https://github.com/theincrediblewwz/lumen/releases/tag/windows-relay-v0.2.0) · [托盘接收与构建说明](./lumen-cloud/windows/) |

在 Mac 的「随手记快传」中连接自己的手机、Windows 或网页。手机在原白板打字或听写，长按节点「多选快传」。Mac 可右键快传节点，按住 ⌘ 或 Shift 点选多个节点会按顺序编号。临时输入收在「临时发送」里。Mac 保持运行即可自动接收和复制。Windows 运行托盘接收器后就能在当前应用按 Ctrl + V 粘贴，不必打开网页。网页可搜索、多选复制和清理。服务仅传递快传密文，无需上传白板。

同步整块原白板请使用「设备同步」。先绑定，随后按白板请求单次双向同步。接收方可以确认、稍后处理或拒绝。旧版收件箱继续保留。详见[协议](./docs/DEVICE-SYNC-v2.md)和[安卓说明](./pocket-android/README.md)。

在白板内可以一次提出创建清单、勾选、局部划线和连到待办的方案，支持确认和撤销。多组横向分支可按顺序上下排列。AI 工作区支持跨板复制分支并保留内部连线、附件、清单与批注。详见[操作对照表](./docs/AI-CAPABILITIES.md)和[使用手册](./docs/USER_GUIDE.md)。

## 历史源码包 · 0.4.48

[0.4.48 发行说明与源码下载](https://github.com/theincrediblewwz/lumen/releases/tag/mac-v0.4.48) · [白板编辑与保存](./docs/CANVAS_AUTHORING.md)

| 应用 | 版本 | 源码入口 | 单独下载 |
| --- | --- | --- | --- |
| Lumen · Mac | 0.4.48 | 仓库根目录下的 [界面](./src/) 和 [桌面后端](./src-tauri/) | [Mac 源码 ZIP](https://github.com/theincrediblewwz/lumen/releases/download/mac-v0.4.48/Lumen-macOS-0.4.48-source.zip) |
| 随手记 · Android | 0.3.0（版本号 3） | [pocket-android/](https://github.com/theincrediblewwz/lumen/tree/mac-v0.4.48/pocket-android) · 独立 Kotlin / Gradle 工程 | [Android 源码 ZIP](https://github.com/theincrediblewwz/lumen/releases/download/mac-v0.4.48/Lumen-Pocket-Android-0.3.0-source.zip) |

开发 Mac 端请在根目录运行下方的桌面命令。开发随手记请用 Android Studio 打开 `pocket-android/`，或直接打开解压后的手机端工程。旧版 LearnStuff 预览工程单独保留在 `android-app/`。本次只发布源码，GitHub 自动生成的 Source code 包含整个仓库。

### 随手记发到 Mac

1. 让手机和 Mac 在同一局域网。Mac 打开「菜单 → 随手记收件箱」。
2. 手机点「扫码同步」，核对地址和待发送内容，再确认发送。二维码一次有效，120 秒后过期。
3. 在 Mac「项目首页 → 临时白板」按白板名查看文字、待办、配图或纯图。若还有下一批，刷新二维码继续发送。

两端都改过的内容会分别保留，手机删除操作不会删除 Mac 上的原件。详见[图文同步与联调说明](https://github.com/theincrediblewwz/lumen/blob/mac-v0.4.48/pocket-android/MAC-SYNC.md)。

## 版本记录

**0.4.48 图文同步与批注。** Mac 收件箱支持图片，整批保存成功才确认收件。划线、高亮工具条跟随节点居中，批注引出的连线从标记到箭头保持同一笔色。

**0.4.44 至 0.4.47 清单与长文本。** 清单支持删列、拖边调整大小、修改整张清单字号和标记局部文字。长文本粘贴时自动调宽并保留换行，编辑标题时可按需预览。在快速移动模式下，缩到热力图也能单独拖动已选节点。

**0.4.43 清单与随手记。** 普通白板右键新建清单，四款外观共享同一份内容。插入图片时自动调整行列。文字划线和手绘批注都能拖出连线。桌面菜单中的随手记收件箱可通过一次性二维码接收 Android 端的离线增量。安卓原生扫码仍待真机验证。

**0.4.42 文档白板和节点预览。** 导图可向右或向下展开，开启阅读模式后从正文拖动就能平移。长公式适应卡片宽度，文字预览随高度重新分页。节点拖动中断后保留已移到的位置，长标题面板可以缩成一行。

**0.4.40 节点面板滚动。** 长标题下方的正文和关联文档可以继续往下滑。此版本也包含白板切换与文档预览优化、Markdown 文档白板及其与 TextCompare 的互传。

**0.4.30 白板和项目标签。** 打开白板会保留标签，点脉络图标可回到项目首页。项目可以右键在新标签页中打开。选中标签时，左侧显示对应路径。长路径可横向滑动或复制。锁定的标签在重启后仍会保留。

**0.4.29 节点外观与热力图操作。** 单个节点可设置字体、字号、底色和三款背景特效。从热力块、名称和连线提示上也能拖动画布。连线名称随画布移动，越过窗口边缘时保持原来的换行。文件夹收藏新增海浪，流光和荧光也已调整。

**0.4.16 文件夹收藏特效与热力图切换。** 项目展开预览会显示收藏星标。文件夹内有收藏时，可在设置中选择荧光或流光。放大白板查看文档时，预览分批恢复并保留页码。

**0.4.14 AI 排版与热力名称。** 开启「白板整理」后，普通 AI 对话可移动、配色和重排已有分支。缩小白板后可右键设置节点的荧光名称。多个重要节点合并时，悬停可查看列表，点选即可平滑定位。

**0.4.13 白板长任务与交互修复。** 工具轮次和写入批次可调。暂停时保留已保存的白板操作和对话进度。导出提示约三秒淡出，顶栏说明可完整显示，并修复保存或拖动中断后卡住的问题。

**0.4.12 AI 排版与对话诊断。** AI 工作区可按阅读顺序排布节点，选择方向和间距，并在应用前预览配色与高亮。普通对话可查看本次响应各阶段的耗时，节点引用会随白板更新。

**0.4.11 快速移动与 AI 配置管理。** 白板右上角可开启快速移动，直接拖动未选中的节点。顶栏按钮有悬停说明，AI 设置可删除选中的已保存配置。

**0.4.10 多层项目预览。** 单击预览里的子文件夹可继续展开下一层。再点该文件夹会收起它的下级内容，双击仍可进入。 [项目画布指南](./docs/PROJECT_CANVAS.md)

**0.4.9 菜单开关。** 右上角菜单和项目里的「新建」点一下展开，再点一下收起。点击白板空白处也可关闭。

**0.4.5 白板与流程手势。** 未选中节点时，拖动会平移视野。流程图独立滚动和调宽，双指手势作用于流程面板。右侧问题面板可以缩成一行，并记住展开或缩小的状态。

**0.4.4 画布交互。** 图片翻页控件在悬停时显示。带公式的节点可以缩回，空白双击区分关闭面板与新建。扩大了 Mac 顶栏拖动区，并减少了平移缩放时的重复刷新。

**0.4.3 贴图预览。** 同一节点的多张图可用双箭头切换，缩小白板时也容易点到。挂载成功提示在约三秒后淡出。新贴图按当前白板已有图片的显示比例等比放置。 [素材预览](./docs/MATERIAL_PREVIEWS.md)

**0.4.2 专注视图。** 选中一个白板节点，右上角可进入专注视图，只查看它沿有向箭头衍生的分支。起点挂载的流程以青蓝荧光标记，步骤大图等比展示。退出后恢复原来的布局、缩放和阅读位置。[专注视图使用说明](./docs/MATERIAL_PREVIEWS.md#专注视图)

**0.4.1 直线与荧光高亮。** 项目画布和白板默认使用直线，拖动可弯折。展开文件夹可见内部箭头、名称和公式。节点标题及 Markdown 编辑器支持选中文字后添加荧光高亮。[项目画布](./docs/PROJECT_CANVAS.md) · [高亮与素材预览](./docs/MATERIAL_PREVIEWS.md)

**0.4.0 项目画布与资料恢复。** 文件夹支持原地展开，项目与白板卡片可以互连。附件用双箭头跨素材。项目包和全库包可恢复当前嵌套结构。 [项目与恢复](./docs/PROJECT_CANVAS.md) · [素材预览](./docs/MATERIAL_PREVIEWS.md)

**0.3.0 AI 工作区。** 可通过聊天在指定上级项目下新建子项目和白板，组织主题、分支、标签与子流程。整批预览后应用，也可以撤销。

**0.2.2 项目与白板封面。** 右键卡片可选择 38 张图片和 6 款简约样式。文件夹照片连贯铺满页签与正面，半透明高光和投影区分层次。新建和重命名弹窗增加了内容留白。 [项目画布指南](./docs/PROJECT_CANVAS.md)

**0.2.1 项目连线名称与标签。** 单击项目箭头即可填写名称和公式。文件夹、白板和节点可使用颜色和自定义标签，并通过眼睛筛选。[项目画布指南](./docs/PROJECT_CANVAS.md)。

**0.2.0 项目画布预览。** 首页及各级项目都使用画布。自由摆放项目和白板，沿路径返回，或从文件夹右侧拖出有方向的项目关系。详见[项目画布](./docs/PROJECT_CANVAS.md)。

**0.1.19 素材分页与子流程可读性已完成构建和验收。** 文档逐页接下一素材、大图等比扩大；子板可拉宽及独立收起预览，普通/热力节点都有明亮子流程光边，右侧面板遮挡光路，图标改亮绿色。操作见[素材分页](./docs/MATERIAL_PREVIEWS.md)。

**0.1.16 已完成构建和验收。** 新增节点内线性流程、框内右侧编号和右下悬浮追加、局部可见步骤直接选择、流畅拖动换位；画布/面板粘贴、多图文资源与首位预览、Answer Export ZIP；内容自适应、关系公式与三点提示、可拖动直弯连线。详见[子流程与内容组合](./docs/FLOW_COMPOSITION.md)。0.1.15的收藏、独立Markdown编辑器、自动保存与分级热力图继续保留。

桌面使用 Tauri 2、React 18、TypeScript 和 Vite，支持长 Markdown 分批分析、临时满载重试与两种对话导入方式。

- **AI 重构图谱**：按主题重新组织问题树，各批结果在本机合并。
- **忠实逐轮图谱**：每条 AI 回答保留为一个节点；新 AI 只生成概括标题、简短导读和建议层级，原回答由本机逐字保留。支持分享对话、明确问答标题和“第 N 条回答”导出；长回答分片分析后仍保留为同一节点。

两种方式都先预览、再确认写入。失败或取消不写入部分结果，完整原文与轮次选择依据随资料保留。详细说明见 [导入、升级与恢复](./docs/LONG_MARKDOWN_AND_FAITHFUL_IMPORT.md)。已有知识库、PDF/图文资料、白板工具、会话历史与资料包恢复功能继续保留。

## LearnStuff · 独立 Android 预览版

此工程保留在 **2.1.0-preview.9 / versionCode 24**，包名仍为 `com.learnstuffquickly.app`，图标名称仍为 LearnStuff。包含节点 PDF/图文原件、阅读、讨论与划词提问、知识交换、备份和 WebDAV 同步能力：[源码与开发说明](./android-app/README.md)。桌面 0.1.14 的两种对话导入界面属于桌面功能，本次没有宣称 Android 已提供同样的导入入口。

[旧公开 Android 预览 APK](https://github.com/theincrediblewwz/lumen/releases/tag/android-v2.1.0-preview.3) · [安装、签名和数据说明](./docs/ANDROID-PREVIEW.md)。旧公开附件保持不变，不能当作当前源码版本的安装包；新二进制以 [Releases](https://github.com/theincrediblewwz/lumen/releases) 的明确版本和校验和为准。真实 WebDAV 与物理设备行为须以对应版本的验收记录为准。

---

## 它解决什么问题

用 ChatGPT / Claude 做研究时，知识是**线性聊天流**，但思考是**树状分叉**的：

- 想复用前面某个回答，只能反复滚动找
- 导出成 Markdown 存文件夹后，信息变成一堆无结构的平铺文件
- 「这个问题从哪个问题分叉出来的」完全丢失——只留下一地树叶，看不到树

脉络把这三者重新组织起来：**白板画布 + 问题树 + 本地 Markdown 库 + 离线公式阅读器 + 白板感知的 AI 助手**。

## 核心概念

```
项目 Project  一门学问 / 一个长期方向（如「扩散模型」）
 └─ 白板 Board   一个研究主题（如「数学基础」）
     └─ 节点 Node    一个你问过的问题（如「什么是 ELBO？」）
         └─ 文档 Doc     一次 AI 导出的回答（.md，支持 .pdf 系统打开）
```

- **节点**：圆角方框包裹问题标题；悬停看简介，单击在右侧面板看 / 编辑全文
- **连线**：有向 = 追问 / 派生，无向 = 相关；可加标签、可自动整理成树
- **阅读窗口**：点击文档在**独立于白板**的窗口打开，完整渲染 Markdown 与 LaTeX 公式（Android 应用 **mdread** 的桌面移植）
- **AI 对话**：悬浮按钮展开，默认以当前白板为上下文，通过工具调用**按需读取**该白板的 Markdown 文件
- **AI 工作区**：在项目首页或白板菜单里打开。通过对话规划跨项目的白板、节点、标签和子流程，确认后整批应用和撤销。[AI 工作区与接口说明](./docs/WORKSPACE_AI.md)

## 功能一览

| 能力 | 说明 |
| --- | --- |
| 白板画布 | DOM 节点层及 SVG 连线层，支持平移、缩放、撤销重做、手动弯折和树状自动布局 |
| 内容与阅读 | Markdown 导入、离线 KaTeX 公式渲染、独立阅读窗（连续 / 单页 / 双页 / 全屏）、PDF 系统打开 |
| AI 助手 | OpenAI 兼容连接、多套模型设置、白板工具调用、节点引用回链、对话历史与凭据保护 |
| 对话导入 | AI 重构 / 忠实逐轮；长 Markdown 分批、进度与取消、临时满载重试、确认后写入 |
| 知识与原件 | 独立知识库、版本与出处、PDF/图文原件保留、项目/全库资料包恢复到新目录 |
| 全局搜索 | 跨全部白板全文检索（Mod + K），命中高亮、点击跳转 |
| 导出 | 白板导出 Markdown / HTML / SVG / PNG |
| 快照与恢复 | 打开白板自动留存、保留最近 20 份、恢复前自动保险 |
| 可访问性 | 平台感知快捷键体系、快捷键帮助（?）、三套主题、尊重 reduced-motion |

> 完整使用说明见 **[docs/USER_GUIDE.md](./docs/USER_GUIDE.md)**（含首次启动引导与快捷键表）。

## Mac 桌面端开发

```bash
# 依赖：Node 24.15+、Rust 1.95+、Tauri 2.x 系统依赖
npm ci
npm run tauri:dev      # 启动桌面应用（开发模式）

# 常用校验
npm run typecheck      # tsc --noEmit
npm test               # vitest run
npm run build          # tsc + vite build
npm run tauri:build    # 打包桌面应用（ad-hoc）
```

## 离线知识格式交换

仓库包含离线产品转换工具 `scripts/knowledge_exchange.py`，在知识文档格式与 Lumen 知识包之间生成独立副本；它不写入应用资料库，也不覆盖既有输出目录。锁定的公开 schema 位于 `contracts/historyandknowledge/`，来源提交和 SHA-256 在该目录的 `SOURCE.json` 中核验。

需要 **Python 3.11+**，并安装锁定的 `PyYAML` 与 `jsonschema`。以下命令将环境与缓存留在本仓库：

```bash
python3 -m venv .local/knowledge-exchange-venv
.local/knowledge-exchange-venv/bin/python -m pip install --cache-dir .local/cache/pip -r scripts/knowledge-exchange-requirements.txt
.local/knowledge-exchange-venv/bin/python -B scripts/knowledge_exchange.py --help
LSQ_EXCHANGE_PYTHON="$PWD/.local/knowledge-exchange-venv/bin/python" LSQ_EXCHANGE_QA="$PWD/.local/knowledge-exchange-tests" npm --prefix android-app run test:knowledge-exchange
```

Windows 将上述虚拟环境解释器路径改为 `.local/knowledge-exchange-venv/Scripts/python.exe`。安装依赖后，转换本身不需要网络、Gateway 或模型服务。跨端测试会实际经过 SQLite、副本导入、编辑和格式导出；它不能替代真实个人资料的备份核对。

## 数据存储

**文件即数据，不用数据库。** 你指定一个根目录，每块白板就是其中一个文件夹：

```
<你指定的目录>/
├── index.json
└── <项目>/
    ├── project.json
    └── <白板>/
        ├── board.json      # 节点、连线、树状结构、视口
        ├── docs/*.md       # 该白板的全部 Markdown 原文
        ├── chats.json      # AI 对话历史
        ├── exports/        # 导出产物
        └── .snapshots/     # 历史快照（最近 20 份）
```

好处：可用 Git 管理、可整体备份迁移、AI 直接读文件夹、软件卸载后数据仍在。

## 文档

| 文档 | 内容 |
| --- | --- |
| **[docs/STATUS.md](./docs/STATUS.md)** | **当前进度的唯一权威**：已定案决策、已完成、下一步、阻塞项、待定问题 |
| **[docs/USER_GUIDE.md](./docs/USER_GUIDE.md)** | 使用手册：首次启动引导、界面速览、快捷键表、AI / 导出 / 快照 / 数据管理 |
| [docs/DESIGN.md](./docs/DESIGN.md) | 设计文档：愿景、概念模型、功能需求（含验收标准）、视觉与动效规范、技术架构、数据模型、非功能需求、测试策略、ADR |
| [docs/PLAN.md](./docs/PLAN.md) | 进度规划：工程规范、M0–M7 里程碑、任务看板、风险登记（**只记计划，不记进度**） |

## 技术栈

| 环节 | 选型 |
| --- | --- |
| 外壳 | **Tauri 2.x**（Rust 后端 + 系统 WebView） |
| 前端 | React 18 + TypeScript + Vite + Zustand |
| 画布 | 自研：SVG 连线层 + DOM 节点层 |
| 渲染 | markdown-it 定制规则 + KaTeX（全部离线内置） |
| 存储 | 文件系统 + JSON（原子写、快照） |
| 测试 | Vitest（44个文件 / 457项测试）+ Rust 单测与合成界面验收 |

平台策略见 [DESIGN.md §11 跨平台与发布策略](./docs/DESIGN.md)。主目标平台 macOS(arm64)，Windows 次之。

## 路线图

| 阶段 | 目标 | 状态 |
| --- | --- | --- |
| M0 | 立项与文档 | ✅ |
| M1 | 骨架与存储层 | ✅ |
| M2 | 白板画布 v1 | ✅ |
| M3 | 连线与结构 | ✅ |
| M4 | 内容与阅读窗口（mdread PC 版） | ✅ |
| M5 | AI 对话 | ✅ |
| M6 | 打磨与增强（主题 / 搜索 / 导出 / 快照 / 快捷键） | ✅ |
| M7 | 发布（打包 / 端到端验收 / CI） | 🚧 进行中 |

详见 [docs/PLAN.md](./docs/PLAN.md)。
