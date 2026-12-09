import { type Page } from "@playwright/test";
import { AdminService } from "../src/gen/heron/v1/admin_pb";
import { expect, login, must, mustField, rpc, test } from "./fixtures";

async function openEditor(page: Page, label: string) {
  await page.getByRole("button", { name: `更多操作 ${label}`, exact: true }).click();
  await page.getByRole("menuitem", { name: `编辑 ${label}`, exact: true }).click();
  return page.getByRole("dialog");
}

// 一台机器除了探测到的出口还有几条入口。管理员在编辑器里逐条录入地址与备注：列表按录入顺序显示族、地址与备注，
// 搜索能按备注命中，详情页的诊断里同样列出；公开页不出现任何一条；hub 拒绝的地址在抽屉里报错、不保存；逐条移除后清空。
test("附加地址：录入、列表与详情显示、搜索、公开页不出现、清空", async ({ page, hub, browserName }) => {
  await page.goto("/admin/login");
  await login(page);
  must(await rpc(page, AdminService.method.updateSettings, { settings: { publicEnabled: true } }));
  const name = `relay-${browserName}`;
  const id = mustField(await rpc(page, AdminService.method.createNode, { name }), "node").id;
  hub.deleteNodeAtEnd(id);
  const label = `${name}（#${id}）`;
  must(await rpc(page, AdminService.method.updateNode, { id, name, public: true, trafficResetDay: 1, offlineGraceS: 0 }));

  await page.goto("/admin/nodes");
  const row = page.getByRole("row").filter({ has: page.getByRole("link", { name: label, exact: true }) });
  await expect(row.getByRole("list", { name: "附加地址" })).toHaveCount(0);
  let dialog = await openEditor(page, label);
  const entries = [["203.0.113.7", "电信入口"], ["203.0.113.8", "火山入口"], ["2001:DB8:0:0:0:0:0:7", "联通 v6"], ["2001:db8::8", ""]];
  for (const [index, [address, note]] of entries.entries()) {
    await dialog.getByRole("button", { name: `添加附加地址 ${label}`, exact: true }).click();
    await dialog.getByLabel(`附加地址 ${index + 1} ${label}`, { exact: true }).fill(address);
    await dialog.getByLabel(`附加地址 ${index + 1} 备注 ${label}`, { exact: true }).fill(note);
  }
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  // hub 存规范形：大写与未压缩的 IPv6 回显成压缩的小写形式。
  await expect(row.getByRole("list", { name: "附加地址" }).getByRole("listitem")).toHaveText(
    [/^IPv4203\.0\.113\.7.*电信入口$/, /^IPv4203\.0\.113\.8.*火山入口$/, /^IPv62001:db8::7.*联通 v6$/, /^IPv62001:db8::8/]);

  // 备注参与搜索；搜不到的词把这一行筛掉。
  const search = page.getByRole("searchbox", { name: "搜索节点", exact: true });
  await search.fill("火山");
  await expect(row).toHaveCount(1);
  await search.fill(`${name}-absent`);
  await expect(row).toHaveCount(0);
  await search.fill("");

  const publicPage = await page.context().newPage();
  await publicPage.goto("/");
  await expect(publicPage.getByRole("article", { name, exact: true })).toBeVisible();
  for (const text of ["203.0.113.7", "2001:db8::7", "电信入口"]) await expect(publicPage.getByText(text)).toHaveCount(0);
  await publicPage.close();

  // hub 拒绝的地址：抽屉留着并报错，列表里的条目不变。
  dialog = await openEditor(page, label);
  await dialog.getByLabel(`附加地址 1 ${label}`, { exact: true }).fill("relay.example");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("extra_addresses[0].address");
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  await expect(row.getByRole("list", { name: "附加地址" }).getByRole("listitem")).toHaveCount(4);

  await row.getByRole("link", { name: label, exact: true }).click();
  await page.getByRole("tab", { name: "Agent 诊断", exact: true }).click();
  await expect(page.getByRole("list", { name: "附加地址" }).getByRole("listitem")).toHaveCount(4);

  await page.goto("/admin/nodes");
  dialog = await openEditor(page, label);
  for (let i = 0; i < entries.length; i++) await dialog.getByRole("button", { name: `移除附加地址 1 ${label}`, exact: true }).click();
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row.getByRole("list", { name: "附加地址" })).toHaveCount(0);
  expect(must(await rpc(page, AdminService.method.listNodes, {})).nodes.find((n) => n.id === id)?.extraAddresses).toEqual([]);
});
