import { type Page, type Route } from "@playwright/test";
import type { MessageInitShape } from "@bufbuild/protobuf";
import { AdminService } from "../src/gen/heron/v1/admin_pb";
import { PublicService, type PublicNodeSchema } from "../src/gen/heron/v1/public_pb";
import { AddressDetectionState, BillingCycle } from "../src/gen/heron/v1/types_pb";
import { boxOf, expect, fulfillRpc, login, must, rpc, rpcRoute, test } from "./fixtures";
import { POLL_MS } from "../src/lib/poll";

// 公开页只消费 PublicService 的投影字段，不引入管理信息或无来源的统计；下面的禁用词在可见文本里出现即失败。IP 地址不在这里查：公开快照没有地址字段
// （PublicAddressDetection 只有 state，由 hub 的投影与 internal/hub/api 的测试钉住）；「IPv4」「IPv6」地址族标记是允许的。
const FORBIDDEN = ["可用率", "在线率", "SLA", "宕机", "不可达", "主机名", "内核", "agent 版本", "事件", "告警", "刷新"];
const AVAILABLE = { state: AddressDetectionState.AVAILABLE };

// e2e 的 hub 是每次新建的库，公开页总闸默认关闭（关闸时连 SPA 的静态资源都是 404），先登录打开；RPC 再由 route 拦截。
async function setPublicEnabled(page: Page, enabled: boolean) {
  await page.goto("/admin/login");
  await login(page);
  must(await rpc(page, AdminService.method.updateSettings, { settings: { publicEnabled: enabled } }));
}

test("公开总览：总览带、筛选、分地区卡片、列表视图、过期提示、手机布局与数据边界", async ({ page }, testInfo) => {
  await setPublicEnabled(page, true);
  const now = Math.floor(Date.now() / 1000);
  const minute = now - now % 60;
  const nodes: MessageInitShape<typeof PublicNodeSchema>[] = [
    { id: 1n, name: "tokyo-core", country: "JP", online: true, tags: ["机房"], lastSeenAt: BigInt(now - 2), facts: { os: "Debian 13", arch: "amd64", virtualization: "kvm", cpuModel: "EPYC", cpuCores: 4, network: { ipv4: AVAILABLE, ipv6: AVAILABLE } }, metrics: { cpuPct: 72, memUsed: BigInt(3 * 1024 ** 3), memTotal: BigInt(4 * 1024 ** 3), diskUsed: BigInt(8 * 1024 ** 3), diskTotal: BigInt(32 * 1024 ** 3), diskMaxUsedPct: 60, uptimeS: 720000n, load1: 0.3, load5: 0.2, load15: 0.1, netRxBps: BigInt(128 * 1024), netTxBps: BigInt(32 * 1024), tcpConns: 20, udpConns: 2, procs: 120 }, traffic: { totalRx: BigInt(1.5 * 1024 ** 4), totalTx: BigInt(640 * 1024 ** 3), periodRx: BigInt(12 * 1024 ** 3), periodTx: BigInt(8 * 1024 ** 3) }, billing: { price: "12", currency: "USD", billingCycle: BillingCycle.MONTHLY, expiresOn: "2027-10-01", daysLeft: 10 } },
    { id: 2n, name: "tokyo-home", country: "JP", online: false, tags: ["家宽"], lastSeenAt: BigInt(now - 7200), metrics: { cpuPct: 5 } },
    { id: 3n, name: "hk-edge", country: "HK", online: true, tags: ["机房"], lastSeenAt: BigInt(now - 1), maintenance: true, metrics: { cpuPct: 10, memUsed: BigInt(1024 ** 3), memTotal: BigInt(4 * 1024 ** 3) } },
    { id: 4n, name: "香港家宽-超长节点名称用于验证窄屏布局与完整可访问名称", country: "HK", online: true, tags: ["家宽"], lastSeenAt: BigInt(now - 1), facts: { network: { ipv4: AVAILABLE, ipv6: { state: AddressDetectionState.FAILED } } }, metrics: { cpuPct: 95, memUsed: BigInt(Math.floor(3.9 * 1024 ** 3)), memTotal: BigInt(4 * 1024 ** 3) } },
    { id: 5n, name: "等待首次接入", country: "", online: false, tags: [] },
  ];
  await page.route(rpcRoute(PublicService.method.getSite), (route) => fulfillRpc(route, PublicService.method.getSite, () => ({ title: "Heron · 基础设施", theme: "dark", adminPath: "/admin/" })));
  await page.route(rpcRoute(PublicService.method.getSnapshot), (route) => fulfillRpc(route, PublicService.method.getSnapshot, () => ({ now: BigInt(now), nodes, tags: ["家宽", "机房"] })));
  await page.route(rpcRoute(PublicService.method.queryMetrics), (route) => fulfillRpc(route, PublicService.method.queryMetrics, (request) => ({
    level: "1m", stepS: 60, ts: [BigInt(minute - 120), BigInt(minute - 60)],
    series: request.nodeId === 1n ? [{ name: "rx_bytes", unit: "bytes", samples: [{ n: 1, sum: 6000 }, { n: 1, sum: 3000 }] }, { name: "tx_bytes", unit: "bytes", samples: [{ n: 1, sum: 600 }, { n: 1, sum: 300 }] }] : [],
  })));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto("/");

  // 顶栏：标题、实时指示、搜索、明暗切换、GitHub 仓库、登录；没有导航。
  const header = page.locator("header.public-header");
  await expect(header.getByRole("link")).toHaveCount(3);
  await expect(header.getByRole("link").nth(0)).toHaveText("Heron · 基础设施");
  await expect(header.getByRole("link").nth(1)).toHaveAccessibleName("GitHub 仓库");
  await expect(header.getByRole("link").nth(1)).toHaveAttribute("href", "https://github.com/xjetry/heron");
  await expect(header.getByRole("link").nth(2)).toHaveText("登录");
  await expect(header.getByText(`实时 · 每 ${POLL_MS / 1000} 秒`)).toBeVisible();
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await expect(page.locator("footer.site-footer")).toHaveCount(0);

  // 总览带统计全部节点：维护中不算在线；离线提示写最久的离线时长，另计其余需处理的台数。
  const band = page.locator('[data-part="overview"]');
  await expect(band.locator(".headline")).toHaveText("2/ 5 台在线");
  await expect(band.getByRole("img", { name: "在线 2，离线 1，维护中 1，从未上报 1，已出租 0" })).toBeVisible();
  await expect(band.getByRole("button", { name: "1 台离线，最久 2 小时" })).toBeVisible();
  await expect(band.getByText("tokyo-home", { exact: true })).toBeVisible();
  await expect(band.getByRole("button", { name: "另有 3 台需处理" })).toBeVisible();

  // 默认按地区分组：同在线数、同总数时按代码排，未知最后；组内需处理在前，离线最后。
  await expect(page.locator(".region-head")).toHaveText(["HK香港1 / 2 在线", "JP日本1 / 2 在线1 台离线", "未知0 / 1 在线"]);
  const articles = page.getByRole("article");
  await expect(articles).toHaveCount(5);
  expect(await articles.evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")))).toEqual([nodes[3].name, "hk-edge", "tokyo-core", "tokyo-home", "等待首次接入"]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1440);
  await page.screenshot({ path: testInfo.outputPath("cards-dark.png"), fullPage: true });

  // 搜索：/ 与 ⌘K / Ctrl+K 聚焦；输入写进地址，卡片不再分组。
  const searchBox = page.getByRole("searchbox", { name: "搜索节点" });
  await page.keyboard.press("/");
  await expect(searchBox).toBeFocused();
  await page.keyboard.type("tokyo");
  await expect(page).toHaveURL(/\?q=tokyo$/);
  await expect(articles).toHaveCount(2);
  await expect(page.locator(".region-head")).toHaveCount(0);
  await searchBox.fill("");
  await searchBox.blur();
  await page.keyboard.press("ControlOrMeta+k");
  await expect(searchBox).toBeFocused();
  await searchBox.blur();

  // 状态档与地区胶囊：计数跟随其余筛选；点总览带的离线提示等于选离线档。
  const statuses = page.getByRole("group", { name: "节点状态" });
  const status = (name: "全部" | "需处理" | "离线") => statuses.getByRole("button", { name: new RegExp(`^${name} \\d+$`) });
  await expect(statuses.getByRole("button")).toHaveText(["全部5", "需处理4", "离线1"]);
  const regionGroup = page.getByRole("group", { name: "地区", exact: true });
  expect(await regionGroup.getByRole("button").evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")))).toEqual(["全部地区 5", "香港 2", "日本 2，1 离线", "未知 1"]);
  await regionGroup.getByRole("button", { name: /^日本 / }).click();
  await expect(articles).toHaveCount(2);
  await expect(statuses.getByRole("button")).toHaveText(["全部2", "需处理2", "离线1"]);
  await band.getByRole("button", { name: "1 台离线，最久 2 小时" }).click();
  await expect(status("离线")).toHaveAttribute("aria-pressed", "true");
  await expect(articles).toHaveCount(1);
  await expect(articles.first().locator(".node-note")).toHaveText("已离线 2 小时，没有实时数据");
  await status("全部").click();
  await regionGroup.getByRole("button", { name: /^全部地区 / }).click();
  await expect(articles).toHaveCount(5);

  // 卡片：三行用量（CPU 带负载，内存带已用 / 总量，磁盘是最满盘使用率），双栈标记只画可用的族；页脚写费用与到期。
  const card = page.getByRole("article", { name: "tokyo-core" });
  await expect(card.getByRole("img", { name: "CPU 72%，负载 0.30" })).toBeVisible();
  await expect(card.getByRole("img", { name: "内存 75%，3.0 GiB / 4.0 GiB" })).toBeVisible();
  await expect(card.getByRole("img", { name: "磁盘 60%" })).toBeVisible();
  await expect(card.getByText("US$12 / 月")).toBeVisible();
  await expect(card.getByText("剩 10 天")).toHaveAttribute("data-level", "attention");
  await expect(card.getByRole("group", { name: "公网出口" })).toHaveText("IPv4IPv6");
  await expect(card.getByRole("link", { name: "tokyo-core" })).toHaveAttribute("href", "/nodes/1");
  const longCard = page.getByRole("article", { name: nodes[3].name });
  await expect(longCard).toHaveAttribute("data-level", "critical");
  await expect(longCard.getByRole("group", { name: "公网出口" })).toHaveText("IPv4");

  // 浅色：访客切换压过站点的 dark。
  await page.getByRole("button", { name: /^明暗切换：/ }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.screenshot({ path: testInfo.outputPath("cards-light.png"), fullPage: true });

  // 数据边界：页面文字里没有禁止字段。
  const text = await page.evaluate(() => document.body.innerText);
  for (const word of FORBIDDEN) expect(text, word).not.toContain(word);

  // 列表视图：每台一行，三列用量、网络与到期；只有在线节点有读数。
  const views = page.getByRole("group", { name: "视图" });
  await views.getByRole("button", { name: "列表" }).click();
  const list = page.getByRole("table", { name: "节点列表" });
  await expect(list.getByRole("columnheader")).toHaveText(["节点", "CPU", "内存", "磁盘", "网络 · 5 分钟", "到期"]);
  await expect(list.locator("tbody tr")).toHaveCount(5);
  const coreRow = list.locator("tbody tr").filter({ has: page.getByRole("link", { name: "tokyo-core", exact: true }) });
  await expect(coreRow.locator(".mbar > span[data-label]")).toHaveText(["72%", "75%", "60%"]);
  await expect(coreRow.locator(".c-exp")).toHaveText("剩 10 天");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1440);
  await page.screenshot({ path: testInfo.outputPath("list-light.png"), fullPage: true });
  const listText = await page.evaluate(() => document.body.innerText);
  for (const word of FORBIDDEN) expect(listText, word).not.toContain(word);
  // 视图记在浏览器里，刷新沿用列表。
  await page.reload();
  await expect(list.locator("tbody tr")).toHaveCount(5);

  // 请求失败时数据照常显示，上方说明数据停在多久以前，实时指示改为正在重试；恢复后说明消失。
  const failing = (route: Route) => route.fulfill({ status: 503, body: "" });
  await page.route(rpcRoute(PublicService.method.getSnapshot), failing);
  await expect(page.locator('[data-part="stale-banner"]')).toContainText("暂时无法更新", { timeout: 4 * POLL_MS });
  await expect(header.getByText("更新失败 · 正在重试")).toBeVisible();
  await expect(list.locator("tbody tr")).toHaveCount(5);
  await page.unroute(rpcRoute(PublicService.method.getSnapshot), failing);
  await expect(page.locator('[data-part="stale-banner"]')).toHaveCount(0, { timeout: 4 * POLL_MS });
  await views.getByRole("button", { name: "卡片" }).click();

  // 手机：没有横向溢出；列表每台折成三格，网络列不显示；点卡片任意处进节点页。
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.screenshot({ path: testInfo.outputPath("cards-mobile.png"), fullPage: true });
  await views.getByRole("button", { name: "列表" }).click();
  await expect(coreRow.locator(".c-net")).toBeHidden();
  const [nameCell, cpuCell] = [await boxOf(coreRow.locator(".c-name")), await boxOf(coreRow.locator("td").nth(1))];
  expect(cpuCell.y).toBeGreaterThan(nameCell.y);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.screenshot({ path: testInfo.outputPath("list-mobile.png"), fullPage: true });
  await views.getByRole("button", { name: "卡片" }).click();
  // 点用量行的位置：命中的是名称链接扩出来的点击区（盖在读数之上）。
  await longCard.scrollIntoViewIfNeeded();
  const gauges = await boxOf(longCard.locator(".node-meters"));
  await page.mouse.click(gauges.x + gauges.width / 2, gauges.y + gauges.height / 2);
  await expect(page).toHaveURL(/\/nodes\/4$/);
});

test("公开页关闭时分享链接得到说明页而不是 404", async ({ page, hub }) => {
  // 总闸是整个 hub 共用的设置，后续 spec 共用同一个 hub：关闸只在本用例内有效，收尾时恢复（fixtures.ts）。
  hub.atEnd("恢复公开页总闸", async () => must(await hub.rpc(AdminService.method.updateSettings, { settings: { publicEnabled: true } })));
  await setPublicEnabled(page, false);
  const response = await page.goto("/nodes/7");
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { name: "公开页已关闭" })).toBeVisible();
  await expect(page.getByRole("link", { name: "管理员登录" })).toHaveAttribute("href", "/admin/");
});
