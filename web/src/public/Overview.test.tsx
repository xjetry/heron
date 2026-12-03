import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PublicNodeSchema, PublicService, PublicSnapshotSchema } from "../gen/heron/v1/public_pb";
import { POLL_MS } from "../lib/poll";
import { renderWithService } from "../test/harness";
import { PublicOverview } from "./Overview";
import { PUBLIC_TAG_MATCH_KEY, PUBLIC_VIEW_KEY } from "./prefs";

const snapshot = create(PublicSnapshotSchema, {
  now: 1_000n,
  reportIntervalMs: 4000,
  tags: ["db", "prod", "web"],
  nodes: [
    { id: 1n, name: "web-1", online: true, lastSeenAt: 998n, sortOrder: 0, country: "JP", tags: ["web", "prod"], metrics: { cpuPct: 42 } },
    { id: 2n, name: "db-1", online: false, lastSeenAt: 900n, sortOrder: 1, country: "JP", tags: ["db", "prod"], publicRemark: "联通 4837" },
    { id: 3n, name: "lab-1", online: true, lastSeenAt: 998n, sortOrder: 2, country: "HK", tags: ["DB"] },
    { id: 4n, name: "bare-1", online: false, sortOrder: 3, country: "" },
  ],
});
afterEach(() => { vi.useRealTimers(); localStorage.clear(); });

function render(getSnapshot: () => Promise<typeof snapshot> = async () => snapshot, path = "/") {
  return renderWithService(PublicService, { getSnapshot }, [{ path: "/", Component: PublicOverview }], path);
}
const ready = () => screen.findByRole("group", { name: "节点状态" });
const shown = () => screen.queryAllByRole("article").map((a) => a.getAttribute("aria-label"));
const regionHeads = () => [...document.querySelectorAll(".region-head")].map((h) => h.textContent);
const statusButtons = () => within(screen.getByRole("group", { name: "节点状态" })).getAllByRole("button").map((b) => [b.getAttribute("aria-label"), b.getAttribute("aria-pressed") === "true"]);
const status = (name: string) => within(screen.getByRole("group", { name: "节点状态" })).getByRole("button", { name: new RegExp(`^${name} \\d+$`) });
const regions = () => within(screen.getByRole("group", { name: "地区" })).getAllByRole("button");
const region = (name: string) => within(screen.getByRole("group", { name: "地区" })).getByRole("button", { name: new RegExp(`^${name} `) });

it("加载中画骨架；有数据后是总览带、工具栏与按地区分组的卡片，组内离线排最后", async () => {
  let resolve: ((s: typeof snapshot) => void) | undefined;
  render(() => new Promise((r) => { resolve = r; }));
  expect(screen.getByRole("status")).toHaveTextContent("加载中…");
  expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
  await waitFor(() => expect(resolve).toBeTypeOf("function"));
  await act(async () => resolve?.(snapshot));
  await ready();
  expect(document.querySelector('[data-part="overview"]')).not.toBeNull();
  expect(regionHeads()).toEqual(["JP日本1 / 2 在线1 台离线", "HK香港1 / 1 在线", "未知0 / 1 在线"]);
  expect(shown()).toEqual(["web-1", "db-1", "lab-1", "bare-1"]);
});

it("总览带统计全部节点：状态构成、离线提示与需处理提示；点提示等于选对应的状态档", async () => {
  render();
  await ready();
  const band = document.querySelector('[data-part="overview"]') as HTMLElement;
  expect(within(band).getByRole("img", { name: "在线 2，离线 1，维护中 0，从未上报 1，已出租 0" })).toBeInTheDocument();
  expect(band.querySelector(".headline")).toHaveTextContent("2/ 4 台在线");
  expect(within(band).getByText("共 4 台")).toBeInTheDocument();
  expect(within(band).getByText("db-1")).toBeInTheDocument();
  fireEvent.click(within(band).getByRole("button", { name: "1 台离线，最久 1 分钟" }));
  expect(status("离线")).toHaveAttribute("aria-pressed", "true");
  expect(shown()).toEqual(["db-1"]);
  expect(regionHeads()).toEqual([]);
  fireEvent.click(within(band).getByRole("button", { name: "另有 1 台需处理" }));
  expect(status("需处理")).toHaveAttribute("aria-pressed", "true");
  // 总览带不随筛选变化。
  expect(within(band).getByText("共 4 台")).toBeInTheDocument();
});

it("总览带的地区栏：点一个地区只看这个地区，再点取消；总览带本身不随筛选变化", async () => {
  render();
  await ready();
  const rows = within(screen.getByRole("group", { name: "按地区筛选" })).getAllByRole("button");
  expect(rows.map((b) => b.querySelector(".region-name")?.textContent)).toEqual(["日本", "香港", "未知"]);
  expect(rows[0]).toHaveTextContent("1 / 2 在线1 离线");
  fireEvent.click(rows[0]);
  expect(rows[0]).toHaveAttribute("aria-pressed", "true");
  expect(shown()).toEqual(["web-1", "db-1"]);
  expect(region("日本")).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(rows[0]);
  expect(rows[0]).toHaveAttribute("aria-pressed", "false");
  expect(shown()).toEqual(["web-1", "db-1", "lab-1", "bare-1"]);
});

it("状态档带计数；需处理包含离线与从未上报，按在线需处理 → 其他 → 离线排", async () => {
  render();
  await ready();
  expect(statusButtons()).toEqual([["全部 4", true], ["需处理 2", false], ["离线 1", false]]);
  fireEvent.click(status("需处理"));
  expect(shown()).toEqual(["bare-1", "db-1"]);
  fireEvent.click(status("全部"));
  expect(shown()).toEqual(["web-1", "db-1", "lab-1", "bare-1"]);
});

it("地区胶囊：全部地区加每个地区的台数与离线数，逐个翻转取并集；全部地区清空选择", async () => {
  render();
  await ready();
  expect(regions().map((b) => b.getAttribute("aria-label"))).toEqual(["全部地区 4", "日本 2，1 离线", "香港 1", "未知 1"]);
  fireEvent.click(region("香港"));
  expect(shown()).toEqual(["lab-1"]);
  fireEvent.click(region("未知"));
  expect(shown()).toEqual(["lab-1", "bare-1"]);
  expect(region("香港")).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(region("香港"));
  expect(shown()).toEqual(["bare-1"]);
  fireEvent.click(region("全部地区"));
  expect(region("全部地区")).toHaveAttribute("aria-pressed", "true");
  expect(regionHeads()).toHaveLength(3);
  // 选了离线时胶囊不再重复离线数。
  fireEvent.click(status("离线"));
  expect(regions().map((b) => b.getAttribute("aria-label"))).toEqual(["全部地区 1", "日本 1"]);
});

it("搜索词取自地址的 ?q=，匹配名称、标签与公开备注；滤空时可一键清除筛选", async () => {
  render(undefined, "/?q=db");
  await ready();
  expect(shown()).toEqual(["lab-1", "db-1"]);
  fireEvent.click(region("香港"));
  fireEvent.click(status("离线"));
  expect(shown()).toEqual([]);
  expect(screen.getByText("没有符合筛选条件的节点。")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "清除筛选" }));
  expect(shown()).toEqual(["web-1", "db-1", "lab-1", "bare-1"]);
  cleanup();
  render(undefined, "/?q=4837");
  await ready();
  expect(shown()).toEqual(["db-1"]);
});

const tagTrigger = () => screen.getByRole("button", { name: /^标签 / });
const tagPanel = () => within(screen.getByRole("group", { name: "标签" }));
const pickTag = (name: string) => fireEvent.click(within(tagPanel().getByRole("list")).getByRole("button", { name: new RegExp(`^${name}( \\d+)?$`) }));

it("标签入口：按折叠比较命中；多选可切换满足任一 / 同时满足并记到 localStorage", async () => {
  render();
  await ready();
  fireEvent.click(tagTrigger());
  pickTag("db");
  expect(shown()).toEqual(["lab-1", "db-1"]);
  fireEvent.click(within(tagPanel().getByRole("group", { name: "选择方式" })).getByRole("button", { name: "多选" }));
  pickTag("web");
  expect(shown()).toEqual([]);
  fireEvent.click(within(tagPanel().getByRole("group", { name: "匹配方式" })).getByRole("button", { name: "满足任一" }));
  expect(shown()).toEqual(["web-1", "lab-1", "db-1"]);
  expect(localStorage.getItem(PUBLIC_TAG_MATCH_KEY)).toBe("any");
});

it("没有任何标签时不出标签入口", async () => {
  render(async () => ({ ...snapshot, tags: [], nodes: snapshot.nodes.map((n) => ({ ...n, tags: [] })) }));
  await ready();
  expect(screen.queryByRole("button", { name: /^标签 / })).toBeNull();
});

it("被选中的标签从快照消失后从选择集里移除，不留下看不见的过滤", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  let current = snapshot;
  render(async () => current);
  await ready();
  fireEvent.click(tagTrigger());
  pickTag("web");
  expect(shown()).toEqual(["web-1"]);
  current = { ...snapshot, tags: ["db", "prod"], nodes: snapshot.nodes.map((n) => ({ ...n, tags: n.tags.filter((t) => t !== "web") })) };
  await act(async () => vi.advanceTimersByTimeAsync(POLL_MS + 100));
  await waitFor(() => expect(shown()).toEqual(["web-1", "db-1", "lab-1", "bare-1"]));
  expect(tagTrigger()).toHaveAccessibleName("标签 全部");
});

it("已出租这一档只在有已出租节点时出现；节点都不再出租时这一档消失、筛选退回全部", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const leased = create(PublicNodeSchema, { id: 5n, name: "leased-1", online: true, lastSeenAt: 998n, sortOrder: 4, country: "JP", rented: true });
  let current: typeof snapshot = { ...snapshot, nodes: [...snapshot.nodes, leased] };
  render(async () => current);
  await ready();
  expect(statusButtons()).toEqual([["全部 5", true], ["需处理 2", false], ["离线 1", false], ["已出租 1", false]]);
  fireEvent.click(status("已出租"));
  expect(shown()).toEqual(["leased-1"]);
  current = snapshot;
  await act(async () => vi.advanceTimersByTimeAsync(POLL_MS + 100));
  await waitFor(() => expect(statusButtons()).toEqual([["全部 4", true], ["需处理 2", false], ["离线 1", false]]));
});

it("视图切换：默认卡片，列表是一张表；选择记到 localStorage，下次打开沿用", async () => {
  render();
  await ready();
  const views = within(screen.getByRole("group", { name: "视图" }));
  expect(views.getByRole("button", { name: "卡片" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(views.getByRole("button", { name: "列表" }));
  const table = screen.getByRole("table", { name: "节点列表" });
  expect(within(table).getAllByRole("link").map((a) => a.textContent)).toEqual(["web-1", "lab-1", "bare-1", "db-1"]);
  expect(within(table).getByText("离线 1 分钟")).toBeInTheDocument();
  expect(localStorage.getItem(PUBLIC_VIEW_KEY)).toBe("list");
  cleanup();
  render();
  await ready();
  expect(screen.getByRole("table", { name: "节点列表" })).toBeInTheDocument();
});

it("首次加载失败时说明并可重试；重试成功后显示总览", async () => {
  let calls = 0;
  render(async () => { calls++; if (calls === 1) throw new ConnectError("unavailable", Code.Unavailable); return snapshot; });
  expect(await screen.findByRole("alert")).toHaveTextContent("无法读取节点状态。");
  fireEvent.click(screen.getByRole("button", { name: "重试" }));
  await ready();
  expect(shown()).toHaveLength(4);
});

it("有数据后请求失败：数据照常显示，上方说明数据停在多久以前；下一次成功后说明消失", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  let fail = false;
  render(async () => { if (fail) throw new ConnectError("unavailable", Code.Unavailable); return snapshot; });
  await ready();
  fail = true;
  await act(async () => vi.advanceTimersByTimeAsync(POLL_MS + 100));
  const banner = await screen.findByText(/暂时无法更新/);
  expect(banner.closest('[data-part="stale-banner"]')).toHaveTextContent("暂时无法更新，显示的是 1 分钟前 的数据。正在重试。");
  expect(shown()).toHaveLength(4);
  fail = false;
  await act(async () => vi.advanceTimersByTimeAsync(POLL_MS + 100));
  await waitFor(() => expect(screen.queryByText(/暂时无法更新/)).toBeNull());
});

it("没有公开节点时说明，不画总览带与工具栏", async () => {
  render(async () => ({ ...snapshot, nodes: [], tags: [] }));
  expect(await screen.findByText("没有公开的节点。")).toBeInTheDocument();
  expect(screen.queryByRole("group", { name: "节点状态" })).toBeNull();
  expect(document.querySelector('[data-part="overview"]')).toBeNull();
});

it("按 POLL_MS 轮询快照", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const getSnapshot = vi.fn(async () => snapshot);
  render(getSnapshot);
  await ready();
  const before = getSnapshot.mock.calls.length;
  await act(async () => vi.advanceTimersByTimeAsync(POLL_MS + 100));
  await waitFor(() => expect(getSnapshot.mock.calls.length).toBeGreaterThan(before));
});

it("没有公开节点时请求失败，空状态上方同样说明数据不是最新的", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  let fail = false;
  render(async () => { if (fail) throw new ConnectError("unavailable", Code.Unavailable); return { ...snapshot, nodes: [], tags: [] }; });
  await screen.findByText("没有公开的节点。");
  fail = true;
  await act(async () => vi.advanceTimersByTimeAsync(POLL_MS + 100));
  expect(await screen.findByText(/暂时无法更新/)).toBeInTheDocument();
  expect(screen.getByText("没有公开的节点。")).toBeInTheDocument();
});
