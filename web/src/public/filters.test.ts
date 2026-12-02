import { create } from "@bufbuild/protobuf";
import { expect, it } from "vitest";
import { PublicNodeSchema, type PublicNode } from "../gen/heron/v1/public_pb";
import { filterPublicNodes, groupByRegion, matchesSearch, NO_FILTERS, STATUS_FILTERS, statusCounts, summarize, toggleRegion, type PublicFilters } from "./filters";

const node = (init: Parameters<typeof create<typeof PublicNodeSchema>>[1]): PublicNode => create(PublicNodeSchema, init);
const nodes = [
  node({ id: 1n, name: "tokyo-1", country: "JP", online: true, lastSeenAt: 9n, tags: ["prod"], metrics: { cpuPct: 95, memUsed: 8n, memTotal: 10n, netRxBps: 100n, netTxBps: 10n }, traffic: { periodRx: 5n, periodTx: 5n } }),
  node({ id: 2n, name: "tokyo-2", country: "JP", online: false, lastSeenAt: 1n, tags: ["prod", "DB"], publicRemark: "联通 4837", metrics: { cpuPct: 10, netRxBps: 999n }, billing: { expiresOn: "2030-01-01", daysLeft: 12 } }),
  node({ id: 3n, name: "hk-1", country: "HK", online: true, lastSeenAt: 9n, maintenance: true, metrics: { cpuPct: 50, netRxBps: 1n, netTxBps: 1n }, traffic: { periodRx: 1n, periodTx: 0n } }),
  node({ id: 4n, name: "fresh", country: "", online: false }),
  node({ id: 5n, name: "hk-2", country: "HK", online: true, lastSeenAt: 9n, metrics: { cpuPct: 72 }, billing: { expiresOn: "2026-01-01", daysLeft: -3 } }),
];
const NOW = 10;
const names = (list: readonly PublicNode[]) => list.map((n) => n.name);

it.each([
  [nodes[1], "db", true],
  [nodes[1], "4837", true],
  [nodes[1], "TOKYO", true],
  [nodes[1], "t.k", false],
  [nodes[3], "", true],
] as const)("搜索名称、标签、公开备注，按折叠大小写的字面匹配：%o / %s", (n, search, expected) => {
  expect(matchesSearch(n, search)).toBe(expected);
});

it.each<[PublicFilters, string[]]>([
  [NO_FILTERS, ["tokyo-1", "tokyo-2", "hk-1", "fresh", "hk-2"]],
  [{ ...NO_FILTERS, regions: ["JP", ""] }, ["tokyo-1", "tokyo-2", "fresh"]],
  [{ ...NO_FILTERS, tags: ["prod", "db"] }, ["tokyo-2"]],
  [{ ...NO_FILTERS, tags: ["prod", "db"], tagMatch: "any" }, ["tokyo-1", "tokyo-2"]],
  [{ ...NO_FILTERS, status: "attention" }, ["tokyo-1", "tokyo-2", "fresh", "hk-2"]],
  [{ ...NO_FILTERS, search: "hk", status: "attention" }, ["hk-2"]],
  [{ ...NO_FILTERS, status: "offline" }, ["tokyo-2"]],
  [{ ...NO_FILTERS, search: "hk", status: "offline" }, []],
])("筛选取交集，地区取并集、标签默认取交集（可改并集）；需处理含离线、超线、到期与从未上报，离线不含维护中与从未上报：%o", (filters, expected) => {
  expect(names(filterPublicNodes(nodes, filters, NOW))).toEqual(expected);
});

it("已出租的节点即使 online 为真也只归已出租，不算离线，也不因用量算需处理", () => {
  const rented = node({ id: 6n, name: "rented-1", country: "JP", online: true, lastSeenAt: 9n, rented: true, metrics: { cpuPct: 99 } });
  const list = [...nodes, rented];
  const tier = (status: "attention" | "offline" | "rented") => names(filterPublicNodes(list, { ...NO_FILTERS, status }, NOW));
  expect(tier("rented")).toEqual(["rented-1"]);
  expect(tier("offline")).not.toContain("rented-1");
  expect(tier("attention")).not.toContain("rented-1");
  expect(statusCounts(list, NO_FILTERS, NOW)).toEqual({ all: 6, attention: 4, offline: 1, rented: 1 });
});

it("状态计数按其余筛选算、不看状态筛选本身；需处理包含离线，各档不求和", () => {
  expect(statusCounts(nodes, NO_FILTERS, NOW)).toEqual({ all: 5, attention: 4, offline: 1, rented: 0 });
  expect(statusCounts(nodes, { ...NO_FILTERS, status: "offline" }, NOW)).toEqual({ all: 5, attention: 4, offline: 1, rented: 0 });
  expect(statusCounts(nodes, { ...NO_FILTERS, search: "hk", status: "attention" }, NOW)).toEqual({ all: 2, attention: 1, offline: 0, rented: 0 });
  expect(statusCounts(nodes, { ...NO_FILTERS, regions: ["JP"] }, NOW)).toEqual({ all: 2, attention: 2, offline: 1, rented: 0 });
});

it("状态档的值、文案与顺序", () => {
  expect(STATUS_FILTERS).toEqual([{ value: "all", label: "全部" }, { value: "attention", label: "需处理" }, { value: "offline", label: "离线" }, { value: "rented", label: "已出租" }]);
});

it("地区胶囊逐个翻转，不修改输入", () => {
  const selected = Object.freeze(["JP"]);
  expect(toggleRegion(selected, "HK")).toEqual(["JP", "HK"]);
  expect(toggleRegion(selected, "JP")).toEqual([]);
  expect(toggleRegion([], "")).toEqual([""]);
  expect(selected).toEqual(["JP"]);
});

it("地区分组按四态算在线数，在线数与总数相同按代码排序", () => {
  expect(groupByRegion(nodes).map((g) => [g.key, g.name, g.online, names(g.nodes)])).toEqual([
    ["HK", "香港", 1, ["hk-1", "hk-2"]],
    ["JP", "日本", 1, ["tokyo-1", "tokyo-2"]],
    ["", "未知", 0, ["fresh"]],
  ]);
});

it("地区按在线数降序优先于总数与代码，未知即使在线更多仍最后", () => {
  const input = [
    node({ country: "DE", online: true, lastSeenAt: 1n }),
    node({ country: "DE", lastSeenAt: 1n }),
    node({ country: "DE", lastSeenAt: 1n }),
    node({ country: "US", online: true, lastSeenAt: 1n }),
    node({ country: "US", online: true, lastSeenAt: 1n }),
    ...Array.from({ length: 4 }, () => node({ online: true, lastSeenAt: 1n })),
  ];
  expect(groupByRegion(input).map((g) => g.key)).toEqual(["US", "DE", ""]);
});

it("同在线数先按总数降序，再按代码", () => {
  const input = [
    node({ country: "DE", online: true, lastSeenAt: 1n }),
    node({ country: "US", online: true, lastSeenAt: 1n }),
    node({ country: "US", lastSeenAt: 1n }),
  ];
  expect(groupByRegion(input).map((g) => g.key)).toEqual(["US", "DE"]);
});

it("只有未知地区时只有一个组", () => {
  expect(groupByRegion([nodes[3]]).map((g) => [g.key, g.name])).toEqual([["", "未知"]]);
});

it("空快照没有地区组", () => {
  expect(groupByRegion([])).toEqual([]);
});

it("汇总五态互斥，速率只累计在线与维护中，已出租不计入实时速率", () => {
  const rented = node({ id: 6n, name: "rented", online: true, lastSeenAt: 9n, rented: true, metrics: { netRxBps: 500n, netTxBps: 50n }, traffic: { periodRx: 7n, periodTx: 0n } });
  expect(summarize([...nodes, rented])).toEqual({ total: 6, counts: { online: 2, maintenance: 1, rented: 1, never: 1, offline: 1 }, rxBps: 101n, txBps: 11n, periodBytes: 18n });
});

it("离线节点本周期流量仍累计，旧速率不计入实时合计", () => {
  expect(summarize([node({ lastSeenAt: 1n, metrics: { netRxBps: 999n, netTxBps: 999n }, traffic: { periodRx: 2n, periodTx: 3n } })]))
    .toEqual({ total: 1, counts: { online: 0, maintenance: 0, rented: 0, never: 0, offline: 1 }, rxBps: 0n, txBps: 0n, periodBytes: 5n });
});

it("空快照汇总全为零", () => {
  expect(summarize([])).toEqual({ total: 0, counts: { online: 0, maintenance: 0, rented: 0, never: 0, offline: 0 }, rxBps: 0n, txBps: 0n, periodBytes: 0n });
});
