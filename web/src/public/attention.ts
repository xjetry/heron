import { usage } from "../components/Bar";
import type { PublicNode } from "../gen/heron/v1/public_pb";
import { remainingText } from "../lib/billing";
import { expiryLevel, nodeStatus } from "../lib/status";

// 一台节点为什么需要处理。level 决定颜色；rank 决定原因之间的先后（离线 > 用量 > 流量与到期 > 从未上报），
// key 在同一 rank 内排序（越小越靠前）。
export type Reason = { level: "critical" | "attention"; rank: number; key: number; text: string };

// 「离线 2 天」「离线 3 分钟」：只给整数一个单位，与「N 天前」的 ago 同一取整方式。
export function spanText(seconds: number): string {
  const s = Math.max(0, seconds);
  if (s < 3600) return `${Math.max(1, Math.floor(s / 60))} 分钟`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小时`;
  return `${Math.floor(s / 86400)} 天`;
}

export function offlineFor(n: PublicNode, now: number): number {
  return n.lastSeenAt === undefined ? 0 : Math.max(0, now - Number(n.lastSeenAt));
}

// 只有在线节点的读数参与用量判断：离线节点的读数是旧值，已出租与维护中不按故障处理。
export function reasons(n: PublicNode, now: number): Reason[] {
  const status = nodeStatus(n);
  const out: Reason[] = [];
  if (status === "offline") out.push({ level: "critical", rank: 0, key: -offlineFor(n, now), text: `离线 ${spanText(offlineFor(n, now))}` });
  if (status === "online") {
    const m = n.metrics;
    const mem = usage(m?.memUsed, m?.memTotal);
    for (const [label, v] of [["CPU", m?.cpuPct], ["内存", mem?.pct], ["磁盘", m?.diskMaxUsedPct]] as const) {
      if (v !== undefined && v > 90) out.push({ level: "critical", rank: 1, key: -v, text: `${label} ${Math.round(v)}%` });
    }
    const q = quotaPct(n);
    if (q !== undefined && q >= 90) out.push({ level: q >= 100 ? "critical" : "attention", rank: 2, key: -q, text: `流量已用 ${Math.round(q)}%` });
  }
  const days = n.billing?.daysLeft;
  const expiry = expiryLevel(days, n.rented);
  if (expiry !== "neutral" && days !== undefined) out.push({ level: expiry === "critical" ? "critical" : "attention", rank: 2, key: days, text: remainingText(days) });
  if (status === "never") out.push({ level: "attention", rank: 3, key: 0, text: "从未上报" });
  return out.sort((a, b) => a.rank - b.rank || a.key - b.key);
}

export function needsAttention(n: PublicNode, now: number): boolean {
  return reasons(n, now).length > 0;
}

// 配额用量：只有设了配额才有百分比；hub 下发的 quotaUsedPct 与卡片、列表显示的是同一个数。
export function quotaPct(n: PublicNode): number | undefined {
  const t = n.traffic;
  return t && t.quotaBytes > 0n ? t.quotaUsedPct ?? 0 : undefined;
}

// 组内顺序：在线且需处理 → 在线正常 → 维护中 / 从未上报 / 已出租 → 离线（离线时间短的在前）。
// 离线放最后是用户的决定：离线机器的读数都是旧的，排在前面会把仍在运行、需要处理的机器挤到下面。
function tier(n: PublicNode, now: number): number {
  const status = nodeStatus(n);
  if (status === "offline") return 3;
  if (status !== "online") return 2;
  return needsAttention(n, now) ? 0 : 1;
}

export function orderNodes(nodes: readonly PublicNode[], now: number): PublicNode[] {
  return nodes
    .map((n, i) => ({ n, i, t: tier(n, now), r: reasons(n, now)[0] }))
    .sort((a, b) => a.t - b.t
      || (a.t === 0 ? a.r.rank - b.r.rank || a.r.key - b.r.key : 0)
      || (a.t === 3 ? offlineFor(a.n, now) - offlineFor(b.n, now) : 0)
      || a.i - b.i)
    .map(({ n }) => n);
}
