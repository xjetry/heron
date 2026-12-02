# 现有界面能力与状态清单

本文件只记录 Heron 当前界面已有的能力与状态，供 UI/UX 整体重设计时对照。依据是生产代码、测试和线上运行观察（https://heron.o1.pw/ ，2026-12-02，公开页；管理后台未登录，仅依据代码）。不写设计意图，不写计划中的功能。

路径默认相对 `web/src/`。

## 两套构建

| 构建 | 入口 | 挂载路径 | 产物 | 路由 |
|---|---|---|---|---|
| 管理后台（默认） | `web/index.html` → `main.tsx`（`styles.css` + `admin.css`） | `/admin/` | `internal/hub/web/dist` | `App.tsx`，`basename: "/admin"` |
| 公开页（`--mode public`） | `public/index.html` → `public/main.tsx`（`styles.css` + `public/public.css`） | `/` | `internal/hub/web/dist-public` | `public/router.tsx` |

- 两者都内嵌字体并预压缩；CSP 为 `default-src 'self'`，不内联字体。
- 公开页总闸关闭时 hub 直接返回「公开页已关闭」页（`internal/hub/web/web.go`）。
- 第三方主题在沙箱 iframe 中替换 `/`（`internal/hub/web/sandbox.go`、`theme.go`）。

## 用户与主要任务

| 角色 | 访问方式 | 主要任务 | 依据 |
|---|---|---|---|
| 公开访客 | 匿名，`PublicService` GET，`credentials: "omit"`，按 IP 限流 | 看整体在线情况、筛选搜索、查看单节点历史、对比探测 | `public/transport.ts` |
| 管理员（会话） | 单一管理员；密码 + 可选 TOTP / 恢复码，或 Passkey | 管理节点、计费续费、探测、告警、通知、外观主题、备份、更新、安全、token、审计 | `pages/Login.tsx`、`api/auth.ts` |
| API token | `Authorization: Bearer`，权限 + 节点范围 + 可选过期 | 自动化；界面只负责创建管理，自身不用 token | `proto/heron/v1/admin.proto`、`pages/ApiTokens.tsx` |

权限在 `proto/heron/v1/access.proto` 声明（`ACCESS_LOGIN/READ/SESSION/CHANGE`）。路由本身无守卫；任一请求返回 `Unauthenticated` 时由 `main.tsx` 的 QueryCache/MutationCache 跳转 `/login`。只有一个管理员，没有角色。

## 界面清单

### 公开页

| ID | 路由 | 用途 | 主要操作 | 依据 |
|---|---|---|---|---|
| pub-layout | 全局 | 站点标题/Logo、「实时 · 每 5 秒」、GitHub、明暗切换、「登录」（配置了 adminPath 时） | 切换主题 | `public/Layout.tsx`、`public/site.ts` |
| pub-overview | `/` | 整体状态 | 搜索（`/`、⌘K）、地区/标签筛选（单选/多选，标签全部/任一）、状态筛选（全部/在线/离线/已出租）、视图切换、分组、着色依据、排序 | `public/Overview.tsx`、`public/FilterRow.tsx`、`public/filters.ts`、`components/Facet.tsx` |
| pub-summary | `/` 顶部 | 「N / M 在线」（M 不含已出租）、「已出租 N」、五态分段条、合计 ↓/↑ 速率、本周期流量 | 无 | `public/StatusSummary.tsx` |
| pub-wall | `/` 状态墙 | 按地区或标签分组的 `<details>`，每组「x / y 在线」；方块显示名称、状态点、CPU/内存条；≥901px 点击方块在右侧 `DetailPanel` 显示详情和 1 小时网络迷你图，窄屏直接跳转 | 着色依据：状态/CPU/内存/磁盘/到期 | `public/StatusWall.tsx`、`public/DetailPanel.tsx` |
| pub-cards | `/` 卡片（默认视图） | 只显示在线和维护中节点；之后是可折叠的「离线与从未上报」「已出租」两张表 | 排序：默认/到期/CPU/流量 | `public/NodeCard.tsx` |
| pub-list | `/` 列表 | `ReadingsTable` 外加「到期」列；<900px 变为卡片式行 | 排序 | `public/NodeList.tsx`、`components/ReadingsTable.tsx` |
| pub-node | `/nodes/:id` | 名称、国家、IPv4/IPv6、状态徽章、标签；系统/架构/CPU/虚拟化；六格当前值（CPU、内存、磁盘、网络、运行时长、剩余天数）；时间范围 1h/6h/24h/7d/30d；13 张历史图表；探测图表 | 切换范围、图例开关系列 | `public/NodePage.tsx`、`components/NowGrid.tsx`、`components/History.tsx`、`components/Chart.tsx` |
| pub-probe | `/probes/:id` | 跨节点探测对比，含晚高峰 | 选择节点 | `public/ProbeCompare.tsx`、`components/ProbeComparison.tsx`、`components/EveningPeak.tsx` |
| pub-404 | `*` | 「页面不存在。返回总览」 | 返回 | `public/Layout.tsx` |

本地偏好（localStorage）：视图（默认卡片）、墙分组、标签匹配方式、筛选模式、配色方案（`public/prefs.ts`、`lib/scheme.ts`）。着色依据和排序不保存。

### 管理后台（`/admin`）

外壳（`components/Layout.tsx`）：侧边导航分「监控 / 告警 / 系统」三组；顶栏有汉堡菜单（窄屏抽屉）、面包屑「工作台 / X」、QuickSearch、「公开页 ↗」、GitHub、明暗切换、退出；「跳到主要内容」；文档标题前缀为触发中告警数（`lib/attention.ts`）。

| ID | 路由 | 导航名 | 用途 / 主要操作 | 依据 |
|---|---|---|---|---|
| adm-login | `/login` | — | 密码、TOTP、恢复码、Passkey 登录 | `pages/Login.tsx` |
| adm-overview | `/` | 总览 | 「N 个节点 · M 个在线」、添加节点；「需要处理」卡片（离线、15 天内到期、agent 版本落后、触发中告警）深链到筛选后的列表；实时读数表 | `pages/Overview.tsx` |
| adm-nodes | `/nodes` | 节点 | URL 中保存筛选（搜索、地区/标签/无标签、状态、15 天内到期、agent 落后、到期排序）；批量编辑标签/移动；拖拽或键盘排序；行菜单（编辑、详情、上移/下移/置顶/置底、移动到、复制安装命令、换 token、删除二次确认）；标签管理；新建/编辑/凭据/批量标签抽屉 | `pages/Nodes.tsx`、`pages/NodeEditor.tsx`、`pages/BatchNodeTagsEditor.tsx`、`components/Node*Drawer.tsx`、`components/NodeMoveModal.tsx` |
| adm-node | `/nodes/:id` | — | 返回时恢复筛选；安装命令、编辑；IPv4/IPv6/主机名/内核/agent（落后徽章）；`?tab=` 概览（磁盘挂载、范围、图表、探测）/ 流量（每日流量、校正本周期）/ Agent 诊断 / 告警事件 | `pages/NodeDetail.tsx` |
| adm-renewals | `/renewals` | 续费日历 | 月历（hub 时区）、按币种费用概览、当日列表、编辑计费、已续费二次确认 | `pages/Renewals.tsx`、`components/Calendar.tsx` |
| adm-register | `/register` | 批量添加节点 | 开启/关闭接入窗口、安装命令 | `pages/RegisterWindow.tsx`、`components/InstallCommands.tsx` |
| adm-probes | `/probes`、`/probes/:id/compare`、`/probes/:id/certs` | 探测任务 | ICMP/TCP/HTTP/DNS 任务增删改与排序、范围、证书固定；跨节点对比；证书「信任此指纹」 | `pages/ProbeTasks.tsx`、`pages/ProbeCompare.tsx`、`pages/ProbeCerts.tsx` |
| adm-alerts | `/alerts` | 告警规则 | 规则增删改（离线/探测/到期/资源/证书到期/流量）、通知样例预览与发送测试、触发中筛选、按节点静默 | `pages/AlertRules.tsx` |
| adm-events | `/events` | 告警事件 | 事件日志、筛选、投递错误 | `pages/AlertEvents.tsx` |
| adm-silences | `/silences` | 维护静默 | 静默窗口增删改 | `pages/Silences.tsx`、`components/SilenceDrawer.tsx` |
| adm-channels | `/channels` | 通知渠道 | Telegram/Webhook 增删改与测试、登录通知、流量报告 | `pages/Channels.tsx`、`pages/TrafficReportSettings.tsx` |
| adm-appearance | `/appearance` | 外观 | 公开页（标题、明暗、强调色、Logo、自定义 CSS、总闸）、国家/地区查询、S3 备份、备份状态、恢复记录、心跳外推 | `pages/Appearance.tsx`、`components/Backup*.tsx`、`pages/HeartbeatSettings.tsx` |
| adm-themes | `/themes` | 主题 | 从 GitHub 安装、上传 ZIP、版本预览/启用/下载/删除、切回内置、下载开发指南 | `pages/Themes.tsx` |
| adm-storage | `/storage` | 存储 | 数据库/WAL/rollup 统计、结构备份 | `pages/Storage.tsx` |
| adm-updates | `/updates` | 在线更新 | hub 更新、按节点更新或取消 agent | `pages/Updates.tsx` |
| adm-security | `/security`、`/security/credentials` | 安全 | 凭据概况、会话列表与吊销；重新验证、TOTP、恢复码、Passkey | `pages/Sessions.tsx`、`pages/Security.tsx` |
| adm-tokens | `/tokens` | API token | token 增删改、下载 SKILL.md、复制油猴脚本、最近操作 | `pages/ApiTokens.tsx`、`components/UserscriptButton.tsx` |
| adm-operations | `/operations` | 操作记录 | 审计日志，按主体/动作筛选（URL） | `pages/Operations.tsx` |

安装命令出现在四处：批量添加页、凭据抽屉、节点详情抽屉、行菜单复制。计费没有独立页面，在节点编辑器和续费日历中。

## 领域对象与术语

| 对象 | 用户可见字段 | 操作 | 规则 | 依据 |
|---|---|---|---|---|
| 节点（后台） | 名称、公开、备注、公开备注、标签、国家（来源/IP/固定/查询）、IPv4/IPv6（上报与手填）、维护中、已出租、排序、流量周期（重置日与分钟、配额、模式 SUM/RX/TX/MAX、时区）、离线宽限、最近上报、主机名、OS、内核、架构、CPU 型号 × 核数、虚拟化、agent 版本、ICMP、诊断、执行范围 | 增删改、换 token、排序、移动、批量标签、校正流量 | 已出租节点无安装命令、不能更新；「复制安装命令」只对从未上报节点出现且会换 token；筛选或排序时禁用拖拽排序；删除需二次确认 | `proto/heron/v1/admin.proto`、`pages/NodeEditor.tsx`、`components/RowMenu.tsx` |
| 节点（公开） | 名称、国家、OS/架构/虚拟化/CPU、IPv4/IPv6 是否可用、标签、公开备注、读数、本周期与累计流量、费用、到期、运行时长 | 查看 | 不暴露 IP、主机名、内核、agent 版本 | `proto/heron/v1/public.proto` |
| 计费 | 价格、币种、周期（月至五年）、到期日、自动续费、剩余天数 | 编辑、标记已续费 | — | `components/BillingEditor.tsx`、`lib/billing.ts` |
| 读数 | CPU%、内存、交换、根盘、最满盘%、负载 1/5/15、网络 ↓/↑、磁盘读写、TCP/UDP/进程数、TCP 建连与重传率、steal/iowait/softirq、运行时长 | — | 缺失显示「–」与虚线条，不等于 0 | `components/Bar.tsx`、`components/NowGrid.tsx` |
| 节点状态 | 已出租 → 维护中 → 从未上报 → 在线 / 离线（按此优先级） | — | 用量 <70 中性、70–90 注意、>90 严重；到期 <0 严重、≤15 天注意；已出租恒中性 | `lib/status.ts` |
| 其他 | 标签、探测任务、告警规则、静默、通知渠道、告警事件、API token、操作记录、主题、会话、Passkey、接入窗口、更新任务、设置分组 | 见各页 | — | 各页面文件 |

## 状态矩阵

| 状态 | 处理 | 依据 |
|---|---|---|
| 加载 | 「加载中…」文字，直到必需请求有数据 | `api/queryGate.tsx` |
| 错误（无数据） | `role="alert"` 横幅，去重 | `api/queryGate.tsx` |
| 错误（已有数据） | 保留内容并加横幅；键变化的请求保留上次数据 | `api/queryGate.tsx`、`api/useRetained.ts` |
| 空 | 公开：「没有公开的节点。」「没有符合筛选条件的节点。」；后台：`EmptyState`「还没有节点。」「没有匹配的节点。」 | `public/Overview.tsx`、`components/EmptyState.tsx` |
| 不存在 | 「节点 X 不存在或未公开。」「节点 X 不存在。」「任务编号无效。」 | `public/NodePage.tsx`、`pages/NodeDetail.tsx` |
| 离线/从未上报/维护/出租 | 状态徽章、状态点、`data-status`、方块注释「离线 · 2 天前」 | `components/StatusBadge.tsx`、`public/StatusWall.tsx` |
| 禁用 | `disabled`（不透明度 .5）、保存时 `fieldset disabled`、忙碌中的模态框不可关闭 | `styles.css`、`components/Modal.tsx` |
| 进行中 | `role="status"` 文案（「正在保存并确认排序…」等）、更新任务状态 | `pages/Nodes.tsx`、`pages/Updates.tsx` |
| 未登录 | 跳转 `/login`；登录限流提示「登录繁忙，请稍后再试。」 | `main.tsx`、`pages/Login.tsx` |
| 公开页关闭 | hub 返回「公开页已关闭」 | `internal/hub/web/web.go` |
| 轮询卡住 | 存活横幅 | `web/e2e/query-liveness` |

## 系统接口

- 传输：后台 Connect JSON POST 同源（`api/transport.ts`）；公开 JSON GET 不带凭据（`public/transport.ts`）；每个方法有客户端超时（`api/deadline.ts`）。
- 重试：只重试 Unavailable/DeadlineExceeded/Aborted/Unknown，最多两次（`retry.ts`）；轮询请求在窗口重新聚焦时刷新。
- 轮询（`lib/poll.ts`）：GetSnapshot 5 秒（公开总览、节点页、后台总览、节点、详情、更新）；ListNodes / GetTraffic / 对比快照 10 秒；ListAlertRules 10 秒（全局）；接入窗口、静默 10 秒；备份/心跳状态 5 秒；GetUpdates 3 秒；GetSite 只取一次；详情面板迷你图 staleTime 60 秒。
- 公开页 RPC：GetSite、GetSnapshot、QueryMetrics、QueryProbes、ListProbeComparisonNodes、QueryProbeComparison。
- 后台 RPC 按页分组见「界面清单」中的依据文件；写操作失败以 `role="alert"` 就地显示，「已保存，但回读失败：…」区分写成功读失败；剪贴板不可用时退回模态框或抽屉展示。

## 交互与无障碍

- 键盘：`/`（焦点不在可编辑元素时）和 ⌘K/Ctrl+K 聚焦公开页搜索或打开后台 QuickSearch（`lib/useSearchShortcut.ts`，带 `aria-keyshortcuts`）；QuickSearch 为 listbox，↑/↓/Enter，最多 8 条。
- 菜单与选择：RowMenu 挂到 body，Esc/↑/↓/Home/End，关闭后焦点回到触发器；Select 为自绘 listbox；排序手柄支持方向键与 Home/End。
- 对话框：原生 `<dialog>.showModal()`（`components/Modal.tsx`、`components/dialog.ts`），居中模态与右侧抽屉两种；未使用 Popover API。
- ARIA：`aria-pressed` 切换按钮、节点详情 tablist、`aria-sort`、带计数的 `role="group"`、分段条 `role="img"` 带文字、`aria-live` 进度、跳到主要内容、`.sr-only`、`:focus-visible` 强调色描边。
- 触控：`(pointer: coarse)` 下复制按钮 44px；`(hover: hover)` 包住悬停样式；拖拽排序有键盘和菜单替代。
- 减弱动效：`prefers-reduced-motion` 关闭折叠箭头过渡和后台外壳动画（`styles.css`、`admin.css`）。
- 主题：跟随系统 → 浅色 → 深色三态循环，公开页与后台分别存储（`heron-public-scheme`、`heron-admin-scheme`），写入 `html[data-theme]`；公开页访客选择优先于站点设置。
- 语言：全部文案为硬编码简体中文，`lang="zh-CN"`，无 i18n 库；保留英文术语 agent、token、Passkey、TOTP。

## 样式与动效

| 文件 | 规模 | 范围 |
|---|---|---|
| `styles.css` | 485 行 / ~44 KB | 共享 token、控件、表格、ReadingsTable 移动端 |
| `admin.css` | 458 行 / ~43 KB | 后台外壳、抽屉、节点表、设置 |
| `public/public.css` | 152 行 / ~13 KB | 公开页头部、汇总、墙、卡片、详情面板 |

- Token 在 `styles.css :root`，用 `light-dark()`：`--bg --card --card-raised --card-hover --fg --muted --faint --line --line-strong --accent --on-accent`；状态色 `--status-online #10b981`、`-attention #f59e0b`、`-offline #f43f5e`、`-never #6b7280`、`-maintenance #a78bfa`、`-rented #94a3b8`；`--radius-control 6px`、`--radius-card 10px`、`--control-h 36px`、`--shadow-float`；基础字号 14px / 1.45，标题 24/16/14、字重 600。`styles.test.ts`、`adminStyles.test.ts` 检查后台不重定义 token。
- 字体：Inter Variable、JetBrains Mono Variable（同源，`fonts.ts`）；中文回退系统字体；`.num` 用等宽表格数字。
- 断点：公开页 900/901、640；后台 1200、900、640、560；共享 760、480。<900px 时 ReadingsTable 行变卡片。
- 动效：后台 `admin-enter`（.25s 淡入上移）、箭头旋转 .15s、一处 `left .12s`；公开页无过渡。
- 站点覆盖：`applySite` 设置 `--accent`、`data-theme`、标题，并在所有内置 CSS 之后追加 `<style data-site-css>`（`public/site.ts`）；`public/importScan.test.ts` 保证没有懒加载 CSS 打乱顺序。

## 运行观察（公开页，2026-12-02）

- 数据规模：167 个节点（153 在线、13 离线、1 已出租），整体以日本、新加坡、美国节点为主，名称常见形如「v.ps tyo-gen2 flash」「家人 tyo-xtom 预购L」的中英混排。
- 1027px 宽：筛选行折成两行；切换视图时「本周期 4.2 TiB」在汇总行与下一行之间移动。
- 卡片视图：每张卡片约 15 项信息；页面高约 21,000px（卡片）/ 8,000px（列表）。
- 列表视图：在 1027px 下「网络」列被容器右缘截断，无横向滚动提示。
- 状态墙：左侧方块网格 + 右侧详情面板，方块内名称以省略号截断。
- 节点页：13 张全宽图表纵向排列，页高约 3,900px；纵轴刻度非整数（如内存 763/572/381/191 MiB）；磁盘图纵轴范围贴合数据（1.332–1.336 GiB），把数 MiB 的变化显示为陡升。
- 390px 宽：无横向溢出；列表视图为卡片式行，名称截断并显示「···」。
- 暗色：完整可用。视图选择在刷新后保持。

## 内容权威

- 领域术语：节点、在线、离线、维护中、从未上报、已出租、本周期、累计流量、配额、到期、续费、探测、晚高峰、告警、静默、通知渠道、接入窗口、agent、token、主题、公开页。
- 需保持兼容的字符串：Vitest（144 个测试文件）和 Playwright（`web/e2e` 16 个 spec）按中文标签和角色查询元素，上文引用的状态、空态、错误文案均被测试固定。
- 已批准的宣传文案：无。

## 对重设计的硬约束

- 公开页路由 `/`、`/nodes/:id`、`/probes/:id` 与第三方主题 SDK 的 `navigate` 白名单一致，属于对外接口（`docs/theme-guide.md`、`assets/heron-theme-skill.md`）。
- 站点可配置项（标题、明暗、强调色、Logo、自定义 CSS、时区）是现有用户的配置；管理员的自定义 CSS 针对内置公开页的类名，改类名会破坏已有站点的样式。
- 主题 SDK 数据契约为 `PublicSite`、`PublicSnapshot`/`PublicNode`，与内置公开页共用。

## 未知项

1. 线上管理后台未登录查看，后台视觉与布局只从代码推断。
2. 现有站点的自定义 CSS 实际依赖了哪些类名，无法从仓库得知。
3. 探测任务、告警规则各类型、Webhook 模板、更新任务状态、存储统计等大表单的细节只粗略浏览。
4. 「安全」导航对应 `Sessions` 页，`Security` 组件标题为「账户安全」；「外观」页里包含备份、心跳、地区查询，「通知渠道」里包含登录通知、流量报告。这样归类的原因没有文档说明。
5. 油猴脚本（`assets/heron-quick-node.user.js`）在第三方站点注入的界面未盘点。
6. 公开页 `/probes/:id` 未在线上实测。
