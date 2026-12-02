import type { PublicNode } from "../gen/heron/v1/public_pb";
import { matchesRegion, regionName } from "../lib/facets";
import { literalPattern } from "../lib/fold";
import { nodeStatus, STATUS_ORDER, type NodeStatus } from "../lib/status";
import { matchesTags, type TagMatch } from "../lib/tags";
import { needsAttention } from "./attention";

// 节点状态筛选：全部、需处理（attention.ts 的 needsAttention：离线、用量或流量超线、临近到期、从未上报）、离线
// （nodeStatus 的离线，不含从未上报与维护中）、已出租。需处理包含离线，所以各档不互斥，计数也不求和。
export type StatusFilter = "all" | "attention" | "offline" | "rented";
export const STATUS_FILTERS: readonly { value: StatusFilter; label: string }[] = [
  { value: "all", label: "全部" }, { value: "attention", label: "需处理" }, { value: "offline", label: "离线" }, { value: "rented", label: "已出租" },
];

function matchesStatus(node: PublicNode, status: StatusFilter, now: number): boolean {
  switch (status) {
    case "attention": return needsAttention(node, now);
    case "offline": return nodeStatus(node) === "offline";
    case "rented": return nodeStatus(node) === "rented";
    default: return true;
  }
}

// 搜索词在地址里的参数名，与顶栏交给总览的搜索词（PublicLayout 持有）。
export const SEARCH_PARAM = "q";
export type PublicSearch = { search: string; setSearch: (search: string) => void };

// tagMatch 只在选了至少两个标签时影响结果；默认交集，与管理端的标签过滤同一口径。
export type PublicFilters = { search: string; regions: readonly string[]; tags: readonly string[]; tagMatch: TagMatch; status: StatusFilter };
export const NO_FILTERS: PublicFilters = { search: "", regions: [], tags: [], tagMatch: "all", status: "all" };

// 名称、标签与公开备注共用 lib/fold 的折叠字面匹配，不把访客输入当成正则表达式。
export function matchesSearch(node: PublicNode, search: string): boolean {
  if (search === "") return true;
  const pattern = literalPattern(search, false);
  return pattern.test(node.name) || node.tags.some((tag) => pattern.test(tag)) || pattern.test(node.publicRemark);
}

// 地区取并集（matchesRegion），标签按 tagMatch 取交集或并集，再与搜索及节点状态取交集。两种空选择与状态「全部」都匹配一切，
// 由各自的谓词显式处理。
export function filterPublicNodes(nodes: readonly PublicNode[], f: PublicFilters, now: number): PublicNode[] {
  return nodes.filter((n) =>
    matchesSearch(n, f.search)
    && matchesRegion(n.country, f.regions)
    && matchesTags(n.tags, f.tags, f.tagMatch)
    && matchesStatus(n, f.status, now));
}

// 各档计数按其余筛选（搜索、地区、标签）算，不看状态筛选本身：切换状态时数字不变，访客能先看到每一档有多少台再选。
export function statusCounts(nodes: readonly PublicNode[], f: PublicFilters, now: number): Record<StatusFilter, number> {
  const scope = filterPublicNodes(nodes, { ...f, status: "all" }, now);
  const counts = Object.fromEntries(STATUS_FILTERS.map(({ value }) => [value, 0])) as Record<StatusFilter, number>;
  for (const n of scope) for (const { value } of STATUS_FILTERS) if (matchesStatus(n, value, now)) counts[value]++;
  return counts;
}

// 地区选择：地区胶囊逐个翻转，全部为空集。只有一个地区维度，多选取并集（lib/facets 的 matchesRegion）。
export function toggleRegion(selected: readonly string[], code: string): string[] {
  return selected.includes(code) ? selected.filter((c) => c !== code) : [...selected, code];
}

// online 与 rented 是组内按五态数出的在线数与已出租数；组头写「在线 / 未出租的总数」，已出租另计，
// 租出去的机器不会有上报，不能让它看起来像离线。
export type RegionGroup = { key: string; name: string; nodes: PublicNode[]; online: number; rented: number };

const countOnline = (nodes: readonly PublicNode[]) => nodes.filter((n) => nodeStatus(n) === "online").length;
const countRented = (nodes: readonly PublicNode[]) => nodes.filter((n) => nodeStatus(n) === "rented").length;

// 兜底组（未知地区）固定最后；其余按五态在线数降序、总数降序，再按各自的 tiebreak。
function ordered(groups: RegionGroup[], fallbackKey: string, tiebreak: (a: RegionGroup, b: RegionGroup) => number): RegionGroup[] {
  return groups.sort((a, b) => {
    if ((a.key === fallbackKey) !== (b.key === fallbackKey)) return a.key === fallbackKey ? 1 : -1;
    return b.online - a.online || b.nodes.length - a.nodes.length || tiebreak(a, b);
  });
}

// 组键是国家代码，未知地区为空串；同在线数、同总数时按代码排。
export function groupByRegion(nodes: readonly PublicNode[]): RegionGroup[] {
  const groups = new Map<string, RegionGroup>();
  for (const n of nodes) {
    const g = groups.get(n.country) ?? { key: n.country, name: regionName(n.country), nodes: [], online: 0, rented: 0 };
    g.nodes.push(n);
    groups.set(n.country, g);
  }
  for (const g of groups.values()) {
    g.online = countOnline(g.nodes);
    g.rented = countRented(g.nodes);
  }
  return ordered([...groups.values()], "", (a, b) => a.key.localeCompare(b.key));
}

export type Summary = { total: number; counts: Record<NodeStatus, number>; rxBps: bigint; txBps: bigint; periodBytes: bigint };

// 五态互斥，计数之和等于总数。实时速率只含在线与维护中：离线的最后读数是旧值，已出租不参与合计；
// 本周期流量是 hub 累计值，离线与已出租节点也保留其贡献。
export function summarize(nodes: readonly PublicNode[]): Summary {
  const counts = Object.fromEntries(STATUS_ORDER.map((s) => [s, 0])) as Record<NodeStatus, number>;
  let rxBps = 0n, txBps = 0n, periodBytes = 0n;
  for (const n of nodes) {
    const status = nodeStatus(n);
    counts[status]++;
    if (status === "online" || status === "maintenance") {
      rxBps += n.metrics?.netRxBps ?? 0n;
      txBps += n.metrics?.netTxBps ?? 0n;
    }
    // 全站合计是实际收发的字节数，不是各节点配额口径的分子：只收、只发、取大者的分子相加没有物理含义。
    if (n.traffic) periodBytes += n.traffic.periodRx + n.traffic.periodTx;
  }
  return { total: nodes.length, counts, rxBps, txBps, periodBytes };
}
