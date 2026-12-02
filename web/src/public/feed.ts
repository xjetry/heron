import { useQuery } from "@connectrpc/connect-query";
import { PublicService, type PublicSnapshot } from "../gen/heron/v1/public_pb";
import { POLL_MS } from "../lib/poll";

// 公开快照的四种状态。只有这四种，页面按 kind 分支，不再用 data / error 两个可空值拼出状态：
// - loading：还没有任何数据，也没有失败。
// - failed：还没有任何数据，最近一次请求失败。
// - live：有数据，最近一次请求成功。
// - stale：有数据，但之后的请求失败；数据停在 since，最近一次失败在 failedAt（都是浏览器时钟，毫秒），页面用两者之差
//   说明数据有多旧——两个时刻都来自查询本身，渲染时不读当前时间。
// react-query 在下一次成功时清掉 error，所以 stale 会自己回到 live，不需要页面复位。
export type Feed<T> =
  | { kind: "loading" }
  | { kind: "failed"; error: unknown }
  | { kind: "live"; data: T }
  | { kind: "stale"; data: T; error: unknown; since: number; failedAt: number };

export type FeedSource<T> = { data: T | undefined; error: unknown; dataUpdatedAt: number; errorUpdatedAt: number };

export function feedOf<T>(q: FeedSource<T>): Feed<T> {
  if (q.data === undefined) return q.error != null ? { kind: "failed", error: q.error } : { kind: "loading" };
  return q.error != null ? { kind: "stale", data: q.data, error: q.error, since: q.dataUpdatedAt, failedAt: q.errorUpdatedAt } : { kind: "live", data: q.data };
}

// 总览轮询快照；节点页与顶栏读同一个查询键，共享这一份数据与状态。
export function useSnapshotFeed(): { feed: Feed<PublicSnapshot>; retry: () => void } {
  const q = useQuery(PublicService.method.getSnapshot, {}, { refetchInterval: POLL_MS });
  return { feed: feedOf(q), retry: () => void q.refetch() };
}

// 顶栏的实时指示：只观察快照查询，不发请求（enabled: false）。没有页面在取快照时（404 页）查询从未开始，按 live 显示，
// 不把「没人取」说成「正在连接」。
export type LiveState = "live" | "connecting" | "failing";

export function useLiveState(): LiveState {
  const q = useQuery(PublicService.method.getSnapshot, {}, { enabled: false });
  if (q.error != null) return "failing";
  if (q.data === undefined && q.fetchStatus === "fetching") return "connecting";
  return "live";
}
