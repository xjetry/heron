import { create } from "@bufbuild/protobuf";
import { expect, it } from "vitest";
import { PublicNodeSchema, type PublicNode } from "../gen/heron/v1/public_pb";
import { needsAttention, orderNodes, quotaPct, reasons, spanText } from "./attention";

const NOW = 100_000;
const node = (init: Parameters<typeof create<typeof PublicNodeSchema>>[1]): PublicNode => create(PublicNodeSchema, init);
const up = (init: Parameters<typeof create<typeof PublicNodeSchema>>[1] = {}) => node({ online: true, lastSeenAt: BigInt(NOW - 1), ...init });

it.each([[0, "1 分钟"], [59, "1 分钟"], [3599, "59 分钟"], [3600, "1 小时"], [86399, "23 小时"], [86400 * 3, "3 天"], [-5, "1 分钟"]])("spanText(%d) = %s", (s, want) => {
  expect(spanText(s)).toBe(want);
});

it("原因按 离线 > 用量 > 流量与到期 > 从未上报 排，同档内越严重越前", () => {
  expect(reasons(up({ metrics: { cpuPct: 95, diskMaxUsedPct: 99 }, traffic: { quotaBytes: 10n, quotaUsedPct: 92 }, billing: { daysLeft: 3 } }), NOW).map((r) => [r.level, r.text]))
    .toEqual([["critical", "磁盘 99%"], ["critical", "CPU 95%"], ["attention", "流量已用 92%"], ["attention", "剩 3 天"]]);
  expect(reasons(node({ online: false, lastSeenAt: BigInt(NOW - 7200) }), NOW).map((r) => r.text)).toEqual(["离线 2 小时"]);
  expect(reasons(node({ online: false }), NOW).map((r) => r.text)).toEqual(["从未上报"]);
});

it("离线、维护中与已出租的旧读数不算用量超线；已出租的到期不算", () => {
  expect(reasons(node({ online: false, lastSeenAt: 1n, metrics: { cpuPct: 99 } }), NOW).map((r) => r.text)).toEqual([`离线 ${spanText(NOW - 1)}`]);
  expect(needsAttention(up({ maintenance: true, metrics: { cpuPct: 99 } }), NOW)).toBe(false);
  expect(needsAttention(up({ rented: true, metrics: { cpuPct: 99 }, billing: { daysLeft: -1 } }), NOW)).toBe(false);
  expect(needsAttention(up({ metrics: { cpuPct: 90 } }), NOW)).toBe(false);
});

it("配额百分比只在设了配额时有值", () => {
  expect(quotaPct(up({ traffic: { quotaBytes: 0n, quotaUsedPct: 50 } }))).toBeUndefined();
  expect(quotaPct(up({ traffic: { quotaBytes: 10n } }))).toBe(0);
  expect(quotaPct(up())).toBeUndefined();
});

it("排序：在线需处理（按原因）→ 在线正常 → 维护中 / 从未上报 / 已出租 → 离线（离线短的在前）；同档保持原序，不改输入", () => {
  const list = Object.freeze([
    node({ name: "off-long", online: false, lastSeenAt: 1n }),
    up({ name: "ok-a" }),
    node({ name: "never" }),
    up({ name: "cpu", metrics: { cpuPct: 95 } }),
    node({ name: "off-short", online: false, lastSeenAt: BigInt(NOW - 300) }),
    up({ name: "expiring", billing: { daysLeft: 2 } }),
    up({ name: "ok-b" }),
    up({ name: "rented", rented: true }),
  ]);
  expect(orderNodes(list, NOW).map((n) => n.name)).toEqual(["cpu", "expiring", "ok-a", "ok-b", "never", "rented", "off-short", "off-long"]);
  expect(list[0].name).toBe("off-long");
});
