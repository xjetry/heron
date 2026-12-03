// @vitest-environment node
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
const root = /:root\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
const token = (name: string): string | undefined => new RegExp(`${name}:\\s*([^;]+);`).exec(root)?.[1].trim();

// 运行时 token 由 styles.css 定义；这张表独立核对设计规范，避免色值漂移。
it.each([
  ["--bg", "light-dark(#f3f3ef, #080b0d)"],
  ["--card", "light-dark(#ffffff, #0f1417)"],
  ["--line", "light-dark(#e6e5df, #1e262b)"],
  ["--fg", "light-dark(#15181a, #e8eced)"],
  ["--accent", "light-dark(#0f6f78, #4cc0c2)"],
  ["--flow-down", "light-dark(#2468d4, #4b8fec)"],
  ["--flow-up", "light-dark(#e0571d, #f07a40)"],
  ["--status-online", "light-dark(#17995a, #3dd08a)"],
  ["--status-attention", "light-dark(#c08400, #f2b33c)"],
  ["--status-offline", "light-dark(#e0464b, #ff5f66)"],
  ["--status-never", "light-dark(#868a90, #5b656c)"],
  ["--status-maintenance", "light-dark(#7c5cd6, #b39bff)"],
  ["--status-rented", "light-dark(#868a90, #5b656c)"],
  ["--ok", "var(--status-online)"],
  ["--bad", "var(--status-offline)"],
  ["--warn", "var(--status-attention)"],
])("%s = %s", (name, value) => {
  expect(token(name)).toBe(value);
});

// vite.config.ts 用同一个正则读内置浅色主色；测试约束构建所依赖的声明格式。
it("--accent 保持 vite.config 能读出的写法", () => {
  expect(/--accent:\s*light-dark\(\s*(#[0-9a-fA-F]{6})\s*,/.exec(css)?.[1]).toBe("#0f6f78");
});

// site.ts 可替换主色；状态色与流量方向色不引用主色，避免站点设置改变状态含义。
it("状态色与流量方向色都是字面量", () => {
  for (const name of ["status-online", "status-attention", "status-offline", "status-never", "status-maintenance", "status-rented", "flow-down", "flow-up"]) {
    expect(token(`--${name}`)).toMatch(/^light-dark\(#[0-9a-f]{6}, #[0-9a-f]{6}\)$/);
  }
});

// 徽章与状态点只经 --status 取色；漏了映射时已出租会落到状态点的从未上报兜底色。
it("已出租徽章与状态点映射到 --status-rented", () => {
  expect(css).toMatch(/\.status-badge\.is-rented, \.status-dot\[data-status="rented"\] \{ --status: var\(--status-rented\); \}/);
});

it("公开总览的状态构成条与状态计数的已出租取 --status-rented", () => {
  const publicCss = readFileSync(new URL("./public/public.css", import.meta.url), "utf8");
  expect(publicCss).toMatch(/\.stack > i\[data-status="rented"\] \{ background: var\(--status-rented\); \}/);
});

it("字体栈以内嵌的 Inter / JetBrains Mono 开头，样式表本身不声明或引用远程字体", () => {
  expect(token("--font-ui")).toMatch(/^"Inter Variable",/);
  expect(token("--font-mono")).toMatch(/^"JetBrains Mono Variable",/);
  expect(css).not.toMatch(/@font-face|@import|fonts\.googleapis/);
  expect(css).toMatch(/\.num\s*\{[^}]*font-family:\s*var\(--font-mono\)[^}]*font-variant-numeric:\s*tabular-nums/);
});
