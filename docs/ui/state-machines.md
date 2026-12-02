# 前端隐式状态机审计

2026-12-02，只读审计 `web/src`。[V] = 读代码确认，[I] = 推断未运行。实现阶段按此处的模型改写，并补齐「缺测试」列出的转换。

## 优先级

| # | 状态机 | 主要缺陷 | 计划模型 |
|---|---|---|---|
| 1 | 公开页快照数据（`api/queryGate.tsx`、`public/Overview.tsx`、`public/Layout.tsx`） | 首次成功后轮询失败只显示原始错误行；页头仍写「实时 · 每 5 秒」；「最近上报」基于冻结的 `now` 看似最新；没有重试入口 [V] | `Feed<T> = loading \| failed \| live \| stale{data, error, since}`，页头与横幅读取同一状态 |
| 2 | 节点页时间范围与图表（`components/History.tsx`、`public/NodePage.tsx`） | 首次加载无加载态 [V]；切换范围时旧数据可能按新窗口对齐 [I]；两个 render 期 state 拼出 `rangeStale` [V]；三路错误合并成一条 [V] | `Chart<T> = idle \| loading \| ready{data, window} \| refreshing{data, window, want} \| failed{error, last?}`，数据与其窗口一起保存 |
| 3 | 公开页筛选（`public/Overview.tsx:17-46`） | 筛选不进 URL，返回后全部丢失 [V]；render 期 `setFilters` 剪枝会永久丢掉暂时消失的标签 [V] | 原始选择存 URL（`useSyncedSearchParams`），`effective` 只用于显示 |
| 4 | 详情面板迷你图（`public/DetailPanel.tsx:41-53`） | 每分钟 key 变化导致迷你图卸载再出现，布局跳动 [V]；历史查询错误被吞 [V] | 用 `useRetained`，错误时显示占位 |
| 5 | 探测对比（`components/ProbeComparison.tsx:77-253`） | 约 10 个 `useState` 组合表达请求状态 [V]；刷新失败后旧图没有「已过期」标记 [V] | `useReducer`：`loading \| none \| ready{hold, refreshing, error?} \| failed` |
| 6 | 后台会话与表单（`main.tsx:171-180`、`pages/Login.tsx`、`pages/Nodes.tsx`） | 401 跳转不清缓存 [I]；登录错误在编辑后仍显示 [V]；节点页多个弹层靠多个可空值并存 [V] | `Overlay = none \| create \| edit{node} \| …` |
| 7 | 主题切换（`components/ThemeToggle.tsx`） | 站点强制深色时「深色 → 跟随」无可见变化 [I] | 现有模型已足够，不改 |

## 缺测试的关键转换

- 总览：有数据后轮询失败（数据保留、出现过期提示、下一次成功清除）；过期时页头文案。
- 筛选：被剪枝的标签恢复；从节点页返回后筛选保留。
- 节点页：范围切换中失败；首次加载的加载 / 错误呈现；请求未返回时切换范围。
- 迷你图：分钟翻转；查询错误。
- 探测对比：持有旧结果时出错的可见状态。

## 对原型的约束

- 「数据过期」是独立状态：横幅写明数据时间，页头的实时指示同步改为失败态，并提供重试。原型 `?state=stale` 按此呈现。
- 筛选状态进入 URL，属于行为而非视觉；原型不模拟，实现时按第 3 项处理。
