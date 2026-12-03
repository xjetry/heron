import { AdminService } from "../src/gen/heron/v1/admin_pb";
import { boxOf, expect, login, must, mustField, rpc, test } from "./fixtures";

test('公开页地区胶囊多选与家宽标签交集，标签匹配方式，未知和手机布局', async ({ page, browserName, hub }, testInfo) => {
  const ids: bigint[] = [];
  await page.goto('/admin/login');
  await login(page);
  must(await rpc(page, AdminService.method.updateSettings, { settings: { publicEnabled: true } }));
  const fixtures = [
    ['香港家宽', 'HK', '家宽'], ['日本家宽', 'JP', '家宽'], ['美国家宽', 'US', '家宽'],
    ['香港机房', 'HK', '机房'], ['日本机房', 'JP', '机房'], ['待探测', '', '家宽'],
  ];
  for (const [label, countryPin, tag] of fixtures) {
    const name = `${label}-${browserName}`;
    const id = mustField(await rpc(page, AdminService.method.createNode, { name }), 'node').id;
    ids.push(id);
    hub.deleteNodeAtEnd(id);
    must(await rpc(page, AdminService.method.updateNode, { id, name, public: true, countryPin, tags: [tag], trafficResetDay: 1, offlineGraceS: 0 }));
  }
  await page.goto('/');
  // 新建的节点都还没有上报：卡片画出全部节点，按地区分组，未知最后。
  const cards = page.getByRole('article');
  await expect(cards).toHaveCount(6);
  await expect(page.locator('.region-head')).toHaveCount(4);
  // 地区是常驻的胶囊行：逐个翻转，多选取并集；选了地区后卡片不再分组。
  const regions = page.getByRole('group', { name: '地区', exact: true });
  const region = (name: string) => regions.getByRole('button', { name: new RegExp(`^${name} `) });
  expect(await regions.getByRole('button').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')))).toEqual(['全部地区 6', '香港 2', '日本 2', '美国 1', '未知 1']);
  await region('香港').click();
  await region('日本').click();
  await expect(region('香港')).toHaveAttribute('aria-pressed', 'true');
  await expect(region('日本')).toHaveAttribute('aria-pressed', 'true');
  await expect(cards).toHaveCount(4);
  await expect(page.locator('.region-head')).toHaveCount(0);
  // 标签是工具栏上的入口，点开后面板平铺带计数的选项；Esc 收起面板并把焦点还给入口。
  const tagFacet = page.getByRole('button', { name: /^标签 / });
  const tags = page.getByRole('group', { name: '标签' });
  const chip = (name: string) => tags.getByRole('list').getByRole('button', { name: new RegExp(`^${name}( \\d+)?$`) });
  await tagFacet.click();
  await chip('家宽').click();
  await expect(cards).toHaveCount(2);
  expect(await cards.evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')))).toEqual([`香港家宽-${browserName}`, `日本家宽-${browserName}`]);
  // 标签多选默认同时满足：家宽与机房没有节点同时带，滤空；改成满足任一后两类都在。
  await tags.getByRole('group', { name: '选择方式' }).getByRole('button', { name: '多选' }).click();
  await chip('机房').click();
  await expect(cards).toHaveCount(0);
  await expect(page.getByText('没有符合筛选条件的节点。')).toBeVisible();
  await tags.getByRole('group', { name: '匹配方式' }).getByRole('button', { name: '满足任一' }).click();
  await expect(cards).toHaveCount(4);
  await page.setViewportSize({ width: 1440, height: 960 });
  // 面板独占一行，排在工具栏的状态档、视图切换与地区胶囊之后。
  const [panel, statusGroup, regionRow] = [await boxOf(tags), await boxOf(page.getByRole('group', { name: '节点状态' })), await boxOf(regions)];
  expect(panel.y).toBeGreaterThanOrEqual(regionRow.y + regionRow.height);
  expect(panel.x).toBeLessThanOrEqual(statusGroup.x);
  await chip('机房').press('Escape');
  await expect(tags).toHaveCount(0);
  await expect(tagFacet).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath('regions-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 375, height: 812 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
  await page.screenshot({ path: testInfo.outputPath('regions-mobile.png'), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 960 });
  // 选择方式与匹配方式记在浏览器里，刷新沿用；选择本身不记。
  await page.reload();
  await expect(cards).toHaveCount(6);
  await tagFacet.click();
  await expect(tags.getByRole('group', { name: '选择方式' }).getByRole('button', { name: '多选' })).toHaveAttribute('aria-pressed', 'true');
  await expect(tags.getByRole('group', { name: '匹配方式' }).getByRole('button', { name: '满足任一' })).toHaveAttribute('aria-pressed', 'true');
  await chip('全部').press('Escape');
  await region('未知').click();
  await expect(cards).toHaveCount(1);
  expect(await cards.evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')))).toEqual([`待探测-${browserName}`]);
  await region('全部地区').click();
  await expect(cards).toHaveCount(6);
});
