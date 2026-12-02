import { useState } from "react";
import type { PublicNode, PublicSnapshot } from "../gen/heron/v1/public_pb";
import { POLL_MS } from "../lib/poll";
import { nodeStatus } from "../lib/status";

// 公开快照只带当前读数，没有历史。总览的网络图（全站与每张卡片）用的是本页打开以来按轮询收到的速率，
// 最多 HISTORY_SAMPLES 个点：页面刚打开时图从右侧开始，逐渐填满。按节点逐个调 QueryMetrics 取历史会让一次轮询变成
// 上百个请求，公开端的限流挡不住，所以不这么做。
export const HISTORY_SAMPLES = 60;
export const HISTORY_WINDOW_S = (HISTORY_SAMPLES * POLL_MS) / 1000;

// null 是这一轮没有读数（离线、从未上报、已出租），图在这里断开，不画成 0。
export type Rates = { rx: number | null; tx: number | null };
export type RateHistory = { at: bigint | undefined; fleet: Rates[]; nodes: ReadonlyMap<bigint, Rates[]> };

export const EMPTY_HISTORY: RateHistory = { at: undefined, fleet: [], nodes: new Map() };

// 只有在线节点的读数是实时的：离线节点保留的是最后一次读数，已出租与维护中的速率也不进全站合计（与 summarize 同一口径
// 的在线部分）。
function nodeRates(n: PublicNode): Rates {
  if (nodeStatus(n) !== "online" || !n.metrics) return { rx: null, tx: null };
  const rx = n.metrics.netRxBps, tx = n.metrics.netTxBps;
  return { rx: rx === undefined ? null : Number(rx), tx: tx === undefined ? null : Number(tx) };
}

const push = <T,>(list: readonly T[], item: T): T[] => [...list, item].slice(-HISTORY_SAMPLES);

// 同一份快照（now 相同）只记一次：重渲染与 StrictMode 的双调用不会重复追加。节点从快照里消失时丢掉它的历史。
export function appendSnapshot(h: RateHistory, snap: PublicSnapshot): RateHistory {
  if (h.at === snap.now) return h;
  let rx = 0, tx = 0, any = false;
  const nodes = new Map<bigint, Rates[]>();
  for (const n of snap.nodes) {
    const r = nodeRates(n);
    if (r.rx !== null) { rx += r.rx; any = true; }
    if (r.tx !== null) { tx += r.tx; any = true; }
    nodes.set(n.id, push(h.nodes.get(n.id) ?? [], r));
  }
  return { at: snap.now, fleet: push(h.fleet, any ? { rx, tx } : { rx: null, tx: null }), nodes };
}

// 渲染期按快照推进（React 的「由 props 派生 state」写法）：新快照到达的那一次渲染就带上新点。
export function useRateHistory(snap: PublicSnapshot | undefined): RateHistory {
  const [history, setHistory] = useState(EMPTY_HISTORY);
  if (snap && history.at !== snap.now) {
    const next = appendSnapshot(history, snap);
    setHistory(next);
    return next;
  }
  return history;
}

// 图的横轴固定为 HISTORY_SAMPLES 格，样本靠右对齐，左侧未收集的部分是空（null）。
export function padSeries(values: readonly (number | null)[]): (number | null)[] {
  return [...Array<null>(Math.max(0, HISTORY_SAMPLES - values.length)).fill(null), ...values];
}
