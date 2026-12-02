import { create } from "@bufbuild/protobuf";
import { expect, it } from "vitest";
import { PublicSnapshotSchema } from "../gen/heron/v1/public_pb";
import { feedOf } from "./feed";
import { appendSnapshot, EMPTY_HISTORY, HISTORY_SAMPLES, padSeries } from "./rateHistory";

const snap = (now: bigint, rx: bigint) => create(PublicSnapshotSchema, {
  now,
  nodes: [
    { id: 1n, online: true, lastSeenAt: now, metrics: { netRxBps: rx, netTxBps: 1n } },
    { id: 2n, online: true, lastSeenAt: now, metrics: { netRxBps: 10n } },
    // 离线节点的旧速率不进合计，它自己的序列记为无读数。
    { id: 3n, online: false, lastSeenAt: 1n, metrics: { netRxBps: 999n, netTxBps: 999n } },
  ],
});

it("每份快照记一个点：全站合计只加在线节点；同一份快照不重复追加", () => {
  const h1 = appendSnapshot(EMPTY_HISTORY, snap(10n, 5n));
  expect(h1.fleet).toEqual([{ rx: 15, tx: 1 }]);
  expect(h1.nodes.get(2n)).toEqual([{ rx: 10, tx: null }]);
  expect(h1.nodes.get(3n)).toEqual([{ rx: null, tx: null }]);
  expect(appendSnapshot(h1, snap(10n, 7n))).toBe(h1);
  const h2 = appendSnapshot(h1, snap(15n, 7n));
  expect(h2.fleet.map((r) => r.rx)).toEqual([15, 17]);
});

it("最多保留 HISTORY_SAMPLES 个点；节点从快照消失时丢掉它的历史", () => {
  let h = EMPTY_HISTORY;
  for (let i = 0; i < HISTORY_SAMPLES + 5; i++) h = appendSnapshot(h, snap(BigInt(i + 1), BigInt(i)));
  expect(h.fleet).toHaveLength(HISTORY_SAMPLES);
  expect(h.fleet[0].rx).toBe(5 + 10);
  h = appendSnapshot(h, create(PublicSnapshotSchema, { now: 999n, nodes: [] }));
  expect(h.nodes.size).toBe(0);
  expect(h.fleet.at(-1)).toEqual({ rx: null, tx: null });
});

it("序列靠右对齐填满 HISTORY_SAMPLES 格", () => {
  const padded = padSeries([1, 2]);
  expect(padded).toHaveLength(HISTORY_SAMPLES);
  expect(padded.slice(-3)).toEqual([null, 1, 2]);
});

it("快照的四种状态：没有数据时按有无错误分加载中与失败；有数据时按有无错误分实时与过期", () => {
  const err = new Error("x");
  expect(feedOf({ data: undefined, error: null, dataUpdatedAt: 0, errorUpdatedAt: 0 })).toEqual({ kind: "loading" });
  expect(feedOf({ data: undefined, error: err, dataUpdatedAt: 0, errorUpdatedAt: 5 })).toEqual({ kind: "failed", error: err });
  expect(feedOf({ data: 1, error: null, dataUpdatedAt: 3, errorUpdatedAt: 0 })).toEqual({ kind: "live", data: 1 });
  expect(feedOf({ data: 1, error: err, dataUpdatedAt: 3, errorUpdatedAt: 9 })).toEqual({ kind: "stale", data: 1, error: err, since: 3, failedAt: 9 });
});
