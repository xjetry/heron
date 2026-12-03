import { create } from "@bufbuild/protobuf";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { expect, it } from "vitest";
import { PublicNodeSchema } from "../gen/heron/v1/public_pb";
import { BillingCycle } from "../gen/heron/v1/types_pb";
import { NodeCard } from "./NodeCard";
import type { Rates } from "./rateHistory";

const NOW = 1_000_000;
type Init = Parameters<typeof create<typeof PublicNodeSchema>>[1];

function card(init: Init, opts: { grouped?: boolean; rates?: Rates[] } = {}) {
  const node = create(PublicNodeSchema, { id: 1n, name: "香港家宽", ...init });
  render(<MemoryRouter><NodeCard node={node} now={NOW} rates={opts.rates} grouped={opts.grouped ?? false} /></MemoryRouter>);
  return screen.getByRole("article", { name: node.name });
}

const online: Init = {
  online: true, lastSeenAt: BigInt(NOW - 2), country: "HK", publicRemark: "联通 4837",
  facts: { os: "Debian 13", arch: "amd64", virtualization: "kvm", cpuCores: 2 },
  metrics: { cpuPct: 0, memUsed: 0n, memTotal: 1024n ** 3n, diskMaxUsedPct: 90, uptimeS: 90000n, netRxBps: 0n, netTxBps: 1024n },
  traffic: { periodRx: 1024n ** 3n, periodTx: 1024n ** 3n, quotaUsedBytes: 2n * 1024n ** 3n, quotaBytes: 4n * 1024n ** 3n, quotaUsedPct: 50 },
  billing: { price: "12.50", currency: "USD", billingCycle: BillingCycle.MONTHLY, expiresOn: "2026-10-01", daysLeft: 4 },
};

it("在线卡片：名称链接到节点页；地区码、状态、运行时长、系统行与备注；三行用量、网络速率；页脚是配额、到期与费用", () => {
  const el = card(online);
  const c = within(el);
  expect(el).toHaveAttribute("data-part", "node-card");
  expect(el).toHaveAttribute("data-status", "online");
  expect(c.getByRole("link", { name: "香港家宽" })).toHaveAttribute("href", "/nodes/1");
  expect(c.getByTitle("国家 / 地区 HK")).toBeInTheDocument();
  expect(c.getByText("已运行 1 天")).toBeInTheDocument();
  expect(c.getByText("Debian 13 · kvm · amd64 · 2 核")).toBeInTheDocument();
  expect(el.querySelector(".node-state")).toHaveTextContent("在线");
  expect(c.getByText("联通 4837")).toBeInTheDocument();
  expect(c.getAllByRole("img").map((g) => g.getAttribute("aria-label")).filter((l) => l?.match(/^(CPU|内存|磁盘) /))).toEqual(["CPU 0.0%", "内存 0.0%，0 B / 1.0 GiB", "磁盘 90%"]);
  // 90% 是关注档（>90 才是严重），用量条与读数同档上色。
  expect(c.getByText("90%")).toHaveAttribute("data-level", "attention");
  expect(el.querySelector(".node-net-head")).toHaveTextContent("下行 0B/s上行 1.0KiB/s5 分钟");
  expect(c.getByText("2.0 GiB / 4.0 GiB")).toBeInTheDocument();
  expect(c.getByText("剩 4 天").closest("[data-level]")).toHaveAttribute("data-level", "attention");
  expect(c.getByText("US$12.50 / 月")).toBeInTheDocument();
  // 剩 4 天是关注档，卡片整体按第一条原因上色。
  expect(el).toHaveAttribute("data-level", "attention");
});

it("按地区分组时不再重复地区码", () => {
  expect(within(card(online, { grouped: true })).queryByTitle("国家 / 地区 HK")).toBeNull();
});

it("速率图只画收到的样本：没有样本时没有折线，有两个以上样本时画一段", () => {
  expect(card(online).querySelectorAll(".chart-down")).toHaveLength(0);
});

it("有样本时画下行与上行两条折线", () => {
  const el = card(online, { rates: [{ rx: 1, tx: 1 }, { rx: 2, tx: 1 }, { rx: null, tx: null }, { rx: 3, tx: 1 }] });
  expect(el.querySelectorAll(".chart-down")).toHaveLength(1);
  expect(el.querySelectorAll(".chart-up")).toHaveLength(1);
});

it("CPU 行附负载，内存行附已用 / 总量", () => {
  const el = card({ ...online, metrics: { ...online.metrics, load1: 0.5, memUsed: 512n * 1024n ** 2n } });
  expect(within(el).getAllByRole("img").map((g) => g.getAttribute("aria-label")).filter((l) => l?.match(/^(CPU|内存) /))).toEqual(["CPU 0.0%，负载 0.50", "内存 50%，512 MiB / 1.0 GiB"]);
});

it.each([
  [{ online: false, lastSeenAt: BigInt(NOW - 7200) }, "离线", "已离线 2 小时，没有实时数据", "critical"],
  [{ online: false }, "从未上报", "安装后尚未上报", "attention"],
  [{ online: true, lastSeenAt: BigInt(NOW - 1), maintenance: true }, "维护中", "维护中", undefined],
  [{ online: true, lastSeenAt: BigInt(NOW - 1), rented: true }, "已出租", "已出租", undefined],
] as const)("非在线节点不画读数（%o）：标题行写状态，读数上方写说明，用量行写破折号", (init, state, note, level) => {
  const el = card({ ...init, metrics: { cpuPct: 99 } });
  expect(el.querySelector(".node-state")).toHaveTextContent(state);
  expect(el.querySelector(".node-note")).toHaveTextContent(note);
  expect(within(el).getByRole("img", { name: /^CPU / })).toHaveAccessibleName("CPU 无读数");
  expect(el.querySelector(".node-net")).toBeNull();
  if (level) expect(el).toHaveAttribute("data-level", level);
  else expect(el).not.toHaveAttribute("data-level");
});

it("没有配额时页脚写本周期实际收发量；没有到期日写无到期日；没有价格不写费用", () => {
  const el = card({ online: true, lastSeenAt: BigInt(NOW - 1), traffic: { periodRx: 1024n, periodTx: 1024n } });
  const foot = el.querySelector(".node-card-foot") as HTMLElement;
  expect(foot).toHaveTextContent("2.0 KiB本周期");
  expect(foot).toHaveTextContent("无到期日");
  expect(foot.querySelector('[title="费用"]')).toBeNull();
});

it("配额用满上严重档，已出租的到期不上色", () => {
  const el = card({ online: true, lastSeenAt: BigInt(NOW - 1), rented: true, traffic: { quotaUsedBytes: 4n, quotaBytes: 4n, quotaUsedPct: 100 }, billing: { expiresOn: "2026-01-01", daysLeft: -3 } });
  expect(within(el).getByText("4 B / 4 B")).toHaveAttribute("data-level", "critical");
  expect(within(el).getByText("已过期 3 天").closest("[data-level]")).toBeNull();
});
